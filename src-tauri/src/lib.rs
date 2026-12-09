use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;
use sysinfo::{Components, CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};
use tauri::{
    menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, Position, State, WebviewWindow, WindowEvent, Wry,
};

const TRAY_ID: &str = "main-tray";
const POLL_INTERVAL: Duration = Duration::from_millis(1200);
const BYTES_PER_GIB: f64 = 1024.0 * 1024.0 * 1024.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MetricTarget {
    #[default]
    Cpu,
    Temp,
    Memory,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemMetrics {
    pub cpu_usage: f32,
    pub cpu_temp: Option<f32>,
    pub memory_usage: f32,
    pub memory_used_gb: f32,
    pub memory_total_gb: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MetricsSnapshot {
    metrics: SystemMetrics,
    always_on_top: bool,
    metric_target: MetricTarget,
}

struct TargetMenuItems {
    cpu: CheckMenuItem<Wry>,
    temp: CheckMenuItem<Wry>,
    memory: CheckMenuItem<Wry>,
}

struct AppState {
    latest_metrics: Arc<Mutex<SystemMetrics>>,
    metric_target: Arc<Mutex<MetricTarget>>,
    always_on_top: Arc<AtomicBool>,
    pin_menu_item: CheckMenuItem<Wry>,
    target_menu_items: TargetMenuItems,
}

fn kaomoji_for_value(value: f32, thresholds: [f32; 4]) -> &'static str {
    let v = if value.is_finite() { value } else { 0.0 };
    if v < thresholds[0] {
        "( ˘ω˘ )"
    } else if v < thresholds[1] {
        "(・ω・)ﾉ"
    } else if v < thresholds[2] {
        "(｀・ω・´)"
    } else if v < thresholds[3] {
        "( ;´･ω･`)"
    } else {
        "(×_×;)"
    }
}

fn tray_kaomoji_for_metrics(metrics: &SystemMetrics, target: MetricTarget) -> &'static str {
    match target {
        MetricTarget::Cpu => kaomoji_for_value(metrics.cpu_usage.clamp(0.0, 100.0), [20.0, 45.0, 70.0, 90.0]),
        MetricTarget::Memory => kaomoji_for_value(metrics.memory_usage.clamp(0.0, 100.0), [40.0, 60.0, 75.0, 90.0]),
        MetricTarget::Temp => match metrics.cpu_temp {
            Some(temp) if temp.is_finite() => kaomoji_for_value(temp, [45.0, 60.0, 75.0, 85.0]),
            _ => kaomoji_for_value(metrics.cpu_usage.clamp(0.0, 100.0), [20.0, 45.0, 70.0, 90.0]),
        },
    }
}

fn format_tray_tooltip(metrics: &SystemMetrics, target: MetricTarget) -> String {
    let kaomoji = tray_kaomoji_for_metrics(metrics, target);
    match metrics.cpu_temp {
        Some(temp) => format!(
            "{kaomoji} CPU {:.0}% | {:.1}°C | MEM {:.0}%",
            metrics.cpu_usage, temp, metrics.memory_usage
        ),
        None => format!(
            "{kaomoji} CPU {:.0}% | MEM {:.0}%",
            metrics.cpu_usage, metrics.memory_usage
        ),
    }
}

fn update_tray_tooltip(app: &AppHandle, metrics: &SystemMetrics, target: MetricTarget) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = format_tray_tooltip(metrics, target);
        let _ = tray.set_tooltip(Some(&tooltip));
    }
}

fn set_always_on_top_state(app: &AppHandle, state: &AppState, next: bool) -> bool {
    state.always_on_top.store(next, Ordering::Relaxed);
    let _ = state.pin_menu_item.set_checked(next);

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(next);
    }

    let _ = app.emit("always-on-top-changed", next);
    next
}

fn set_metric_target_state(app: &AppHandle, state: &AppState, target: MetricTarget) {
    if let Ok(mut guard) = state.metric_target.lock() {
        *guard = target;
    }

    let _ = state.target_menu_items.cpu.set_checked(target == MetricTarget::Cpu);
    let _ = state.target_menu_items.temp.set_checked(target == MetricTarget::Temp);
    let _ = state.target_menu_items.memory.set_checked(target == MetricTarget::Memory);

    if let Ok(guard) = state.latest_metrics.lock() {
        update_tray_tooltip(app, &guard, target);
    }

    let _ = app.emit("metric-target-changed", target);
}

fn toggle_window_visibility(window: &WebviewWindow) {
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn position_widget_bottom_right(window: &WebviewWindow) {
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let monitor_pos = monitor.position();
        let monitor_size = monitor.size();
        let widget_w = (256.0 * scale) as i32;
        let widget_h = (116.0 * scale) as i32;
        let margin_x = (24.0 * scale) as i32;
        let margin_y = (68.0 * scale) as i32;

        let x = monitor_pos.x + monitor_size.width as i32 - widget_w - margin_x;
        let y = monitor_pos.y + monitor_size.height as i32 - widget_h - margin_y;
        let _ = window.set_position(Position::Physical(PhysicalPosition { x, y }));
    }
}

#[tauri::command]
fn get_cpu_snapshot(state: State<'_, AppState>) -> MetricsSnapshot {
    let metrics = state
        .latest_metrics
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();
    let metric_target = state
        .metric_target
        .lock()
        .map(|guard| *guard)
        .unwrap_or_default();
    let always_on_top = state.always_on_top.load(Ordering::Relaxed);
    MetricsSnapshot {
        metrics,
        always_on_top,
        metric_target,
    }
}

#[tauri::command]
fn set_metric_target(app: AppHandle, state: State<'_, AppState>, target: MetricTarget) {
    set_metric_target_state(&app, &state, target);
}

#[tauri::command]
fn toggle_always_on_top(app: AppHandle, state: State<'_, AppState>) -> bool {
    let next = !state.always_on_top.load(Ordering::Relaxed);
    set_always_on_top_state(&app, &state, next)
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

fn read_component_temp(components: &mut Components) -> Option<f32> {
    components.refresh(false);
    let mut best: Option<f32> = None;

    for component in components.list() {
        let Some(temp) = component.temperature() else {
            continue;
        };
        if !temp.is_finite() || !(0.0..=150.0).contains(&temp) {
            continue;
        }
        let label = component.label().to_ascii_lowercase();
        if label.contains("cpu") || label.contains("package") || label.contains("tctl") {
            return Some(temp);
        }
        best = Some(best.map_or(temp, |prev| prev.max(temp)));
    }

    best
}

#[cfg(target_os = "windows")]
mod windows_temp {
    use windows::core::{w, PCWSTR, VARIANT};
    use windows::Win32::Foundation::{SysAllocString, SysFreeString};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoInitializeSecurity, CoSetProxyBlanket,
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL,
        RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE,
    };
    use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
    use windows::Win32::System::Variant::{VariantClear, VT_BSTR, VT_I4, VT_UI4};
    use windows::Win32::System::Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY,
        WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_INFINITE,
    };

    pub struct WindowsThermalReader {
        services: Option<IWbemServices>,
    }

    impl WindowsThermalReader {
        pub fn new() -> Self {
            Self {
                services: Self::connect(),
            }
        }

        fn connect() -> Option<IWbemServices> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let _ = CoInitializeSecurity(
                    None,
                    -1,
                    None,
                    None,
                    RPC_C_AUTHN_LEVEL_DEFAULT,
                    RPC_C_IMP_LEVEL_IMPERSONATE,
                    None,
                    EOAC_NONE,
                    None,
                );

                let locator: IWbemLocator =
                    CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
                let ns = SysAllocString(w!("root\\CIMV2"));
                let services = locator
                    .ConnectServer(
                        &ns,
                        &Default::default(),
                        &Default::default(),
                        &Default::default(),
                        0,
                        &Default::default(),
                        None,
                    )
                    .ok();
                SysFreeString(&ns);

                let services = services?;
                CoSetProxyBlanket(
                    &services,
                    RPC_C_AUTHN_WINNT,
                    RPC_C_AUTHZ_NONE,
                    None,
                    RPC_C_AUTHN_LEVEL_CALL,
                    RPC_C_IMP_LEVEL_IMPERSONATE,
                    None,
                    EOAC_NONE,
                )
                .ok()?;

                Some(services)
            }
        }

        pub fn read_celsius(&mut self) -> Option<f32> {
            if self.services.is_none() {
                self.services = Self::connect();
            }
            let services = self.services.as_ref()?;

            unsafe {
                let wql = SysAllocString(w!("WQL"));
                let query = SysAllocString(w!(
                    "SELECT HighPrecisionTemperature, Temperature FROM Win32_PerfFormattedData_Counters_ThermalZoneInformation"
                ));
                let enumerator = services
                    .ExecQuery(
                        &wql,
                        &query,
                        WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                        None,
                    )
                    .ok();
                SysFreeString(&wql);
                SysFreeString(&query);

                let enumerator = match enumerator {
                    Some(e) => e,
                    None => {
                        self.services = None;
                        return None;
                    }
                };

                let mut best: Option<f32> = None;
                loop {
                    let mut objs = [None; 1];
                    let mut returned = 0;
                    let _ = enumerator.Next(WBEM_INFINITE, &mut objs, &mut returned);
                    if returned == 0 {
                        break;
                    }
                    let Some(obj) = objs[0].as_ref() else {
                        continue;
                    };

                    let celsius = Self::extract_celsius(obj, w!("HighPrecisionTemperature"), 10.0)
                        .or_else(|| Self::extract_celsius(obj, w!("Temperature"), 1.0));

                    if let Some(c) = celsius {
                        if (0.0..=150.0).contains(&c) {
                            best = Some(best.map_or(c, |prev| prev.max(c)));
                        }
                    }
                }

                best
            }
        }

        unsafe fn extract_celsius(
            obj: &IWbemClassObject,
            prop: PCWSTR,
            divisor: f32,
        ) -> Option<f32> {
            let mut variant = VARIANT::default();
            obj.Get(prop, 0, &mut variant, None, None).ok()?;
            let raw_val = Self::variant_to_f32(&variant);
            let _ = VariantClear(&mut variant);
            let kelvin = raw_val? / divisor;
            if kelvin > 200.0 {
                Some(kelvin - 273.15)
            } else {
                None
            }
        }

        unsafe fn variant_to_f32(variant: &VARIANT) -> Option<f32> {
            let raw = variant.as_raw().Anonymous.Anonymous;
            if raw.vt == VT_UI4.0 {
                Some(raw.Anonymous.ulVal as f32)
            } else if raw.vt == VT_I4.0 {
                Some(raw.Anonymous.lVal as f32)
            } else if raw.vt == VT_BSTR.0 {
                let s = variant.to_string();
                s.trim().parse::<f32>().ok()
            } else {
                None
            }
        }
    }
}

fn spawn_system_monitor(
    app: AppHandle,
    latest_metrics: Arc<Mutex<SystemMetrics>>,
    metric_target: Arc<Mutex<MetricTarget>>,
) {
    std::thread::spawn(move || {
        let mut sys = System::new_with_specifics(
            RefreshKind::nothing()
                .with_cpu(CpuRefreshKind::everything())
                .with_memory(MemoryRefreshKind::everything()),
        );
        let mut components = Components::new_with_refreshed_list();
        #[cfg(target_os = "windows")]
        let mut win_thermal = windows_temp::WindowsThermalReader::new();

        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);

        loop {
            sys.refresh_cpu_usage();
            sys.refresh_memory();

            let cpu_usage = sys.global_cpu_usage().clamp(0.0, 100.0);
            let total_mem = sys.total_memory() as f64;
            let used_mem = sys.used_memory() as f64;
            let memory_usage = if total_mem > 0.0 {
                ((used_mem / total_mem) * 100.0).clamp(0.0, 100.0) as f32
            } else {
                0.0
            };

            let mut cpu_temp = read_component_temp(&mut components);
            #[cfg(target_os = "windows")]
            if cpu_temp.is_none() {
                cpu_temp = win_thermal.read_celsius();
            }

            let metrics = SystemMetrics {
                cpu_usage,
                cpu_temp,
                memory_usage,
                memory_used_gb: (used_mem / BYTES_PER_GIB) as f32,
                memory_total_gb: (total_mem / BYTES_PER_GIB) as f32,
            };

            if let Ok(mut guard) = latest_metrics.lock() {
                *guard = metrics.clone();
            }

            let target = metric_target
                .lock()
                .map(|guard| *guard)
                .unwrap_or_default();

            let _ = app.emit("system-metrics", &metrics);
            update_tray_tooltip(&app, &metrics, target);

            std::thread::sleep(POLL_INTERVAL);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_cpu_snapshot,
            set_metric_target,
            toggle_always_on_top,
            hide_to_tray
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            let latest_metrics = Arc::new(Mutex::new(SystemMetrics::default()));
            let metric_target = Arc::new(Mutex::new(MetricTarget::default()));
            let always_on_top = Arc::new(AtomicBool::new(true));

            let toggle_item =
                MenuItem::with_id(app, "toggle_visibility", "表示 / 非表示", true, None::<&str>)?;
            let pin_item = CheckMenuItemBuilder::with_id("toggle_pin", "常に手前に表示")
                .checked(true)
                .build(app)?;

            let target_cpu = CheckMenuItemBuilder::with_id("target_cpu", "CPU使用率")
                .checked(true)
                .build(app)?;
            let target_temp = CheckMenuItemBuilder::with_id("target_temp", "CPU温度")
                .checked(false)
                .build(app)?;
            let target_memory = CheckMenuItemBuilder::with_id("target_memory", "メモリ使用率")
                .checked(false)
                .build(app)?;

            let target_submenu = SubmenuBuilder::new(app, "顔文字の連動先")
                .item(&target_cpu)
                .item(&target_temp)
                .item(&target_memory)
                .build()?;

            let quit_item = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;

            let menu = MenuBuilder::new(app)
                .item(&toggle_item)
                .item(&pin_item)
                .item(&target_submenu)
                .separator()
                .item(&quit_item)
                .build()?;

            app.manage(AppState {
                latest_metrics: Arc::clone(&latest_metrics),
                metric_target: Arc::clone(&metric_target),
                always_on_top: Arc::clone(&always_on_top),
                pin_menu_item: pin_item.clone(),
                target_menu_items: TargetMenuItems {
                    cpu: target_cpu,
                    temp: target_temp,
                    memory: target_memory,
                },
            });

            let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
                .tooltip("( ˘ω˘ ) CPU 0% | MEM 0%")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            toggle_window_visibility(&window);
                        }
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "toggle_visibility" => {
                        if let Some(window) = app.get_webview_window("main") {
                            toggle_window_visibility(&window);
                        }
                    }
                    "toggle_pin" => {
                        let state = app.state::<AppState>();
                        let next = state.pin_menu_item.is_checked().unwrap_or(true);
                        set_always_on_top_state(app, &state, next);
                    }
                    "target_cpu" => {
                        let state = app.state::<AppState>();
                        set_metric_target_state(app, &state, MetricTarget::Cpu);
                    }
                    "target_temp" => {
                        let state = app.state::<AppState>();
                        set_metric_target_state(app, &state, MetricTarget::Temp);
                    }
                    "target_memory" => {
                        let state = app.state::<AppState>();
                        set_metric_target_state(app, &state, MetricTarget::Memory);
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                position_widget_bottom_right(&window);
            }

            spawn_system_monitor(app.handle().clone(), latest_metrics, metric_target);

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{format_tray_tooltip, tray_kaomoji_for_metrics, MetricTarget, SystemMetrics};

    #[test]
    fn maps_kaomoji_by_selected_metric_target() {
        let metrics = SystemMetrics {
            cpu_usage: 10.0,
            cpu_temp: Some(78.0),
            memory_usage: 65.0,
            memory_used_gb: 10.4,
            memory_total_gb: 16.0,
        };

        assert_eq!(tray_kaomoji_for_metrics(&metrics, MetricTarget::Cpu), "( ˘ω˘ )");
        assert_eq!(tray_kaomoji_for_metrics(&metrics, MetricTarget::Temp), "( ;´･ω･`)");
        assert_eq!(tray_kaomoji_for_metrics(&metrics, MetricTarget::Memory), "(｀・ω・´)");
    }

    #[test]
    fn formats_tray_tooltip_with_and_without_temp() {
        let with_temp = SystemMetrics {
            cpu_usage: 24.3,
            cpu_temp: Some(43.2),
            memory_usage: 61.8,
            memory_used_gb: 9.8,
            memory_total_gb: 16.0,
        };
        assert_eq!(
            format_tray_tooltip(&with_temp, MetricTarget::Cpu),
            "(・ω・)ﾉ CPU 24% | 43.2°C | MEM 62%"
        );

        let without_temp = SystemMetrics {
            cpu_temp: None,
            ..with_temp
        };
        assert_eq!(
            format_tray_tooltip(&without_temp, MetricTarget::Temp),
            "(・ω・)ﾉ CPU 24% | MEM 62%"
        );
    }
}
