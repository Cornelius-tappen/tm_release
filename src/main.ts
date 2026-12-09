import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LogicalSize, getCurrentWindow } from "@tauri-apps/api/window";
import {
  buildMetricLayout,
  nextMetricTarget,
  resolveKaomojiForMetrics,
  type MetricTarget,
  type MoodId,
  type SystemMetrics,
} from "./kaomoji";
import {
  MOOD_STAGES,
  clampImageSize,
  clampOpacity,
  computeWidgetSize,
  loadSettings,
  readImageAsDataUrl,
  resolveActiveTarget,
  resolveCustomImageFrame,
  saveSettings,
  type AppSettings,
  type PresetMode,
  type TransitionSpeed,
} from "./settings";

interface MetricsSnapshot {
  metrics: SystemMetrics;
  alwaysOnTop: boolean;
  metricTarget: MetricTarget;
}

const STORAGE_KEY = "cpu-kaomoji:metric-target";

const MOOD_CLASSES: readonly MoodId[] = [
  "chill",
  "happy",
  "busy",
  "heavy",
  "critical",
];

const widgetEl = document.getElementById("widget") as HTMLElement;
const moodBadgeEl = document.getElementById("mood-badge") as HTMLButtonElement;
const kaomojiEl = document.getElementById("kaomoji") as HTMLElement;
const customIllustrationEl = document.getElementById("custom-illustration") as HTMLImageElement;
const primaryBtn = document.getElementById("primary-btn") as HTMLButtonElement;
const primaryLabelEl = document.getElementById("primary-label") as HTMLElement;
const primaryValueEl = document.getElementById("primary-value") as HTMLElement;
const meterTrackEl = document.getElementById("meter-track") as HTMLElement;
const meterFillEl = document.getElementById("meter-fill") as HTMLElement;
const subBtn0 = document.getElementById("sub-btn-0") as HTMLButtonElement;
const subLabel0El = document.getElementById("sub-label-0") as HTMLElement;
const subValue0El = document.getElementById("sub-value-0") as HTMLElement;
const subBtn1 = document.getElementById("sub-btn-1") as HTMLButtonElement;
const subLabel1El = document.getElementById("sub-label-1") as HTMLElement;
const subValue1El = document.getElementById("sub-value-1") as HTMLElement;
const subStatsEl = document.querySelector(".sub-stats") as HTMLElement;
const settingsBtn = document.getElementById("settings-btn") as HTMLButtonElement;
const pinBtn = document.getElementById("pin-btn") as HTMLButtonElement;
const hideBtn = document.getElementById("hide-btn") as HTMLButtonElement;

const settingsPanelEl = document.getElementById("settings-panel") as HTMLElement;
const settingsBackBtn = document.getElementById("settings-back-btn") as HTMLButtonElement;
const settingsMaximizeBtn = document.getElementById("settings-maximize-btn") as HTMLButtonElement;
const settingsCloseBtn = document.getElementById("settings-close-btn") as HTMLButtonElement;
const opacitySliderEl = document.getElementById("opacity-slider") as HTMLInputElement;
const opacityValueEl = document.getElementById("opacity-value") as HTMLElement;
const visCpuEl = document.getElementById("vis-cpu") as HTMLInputElement;
const visTempEl = document.getElementById("vis-temp") as HTMLInputElement;
const visMemoryEl = document.getElementById("vis-memory") as HTMLInputElement;
const visMeterEl = document.getElementById("vis-meter") as HTMLInputElement;
const customImagesEditorEl = document.getElementById("custom-images-editor") as HTMLElement;
const imageSizeSliderEl = document.getElementById("image-size-slider") as HTMLInputElement;
const imageSizeValueEl = document.getElementById("image-size-value") as HTMLElement;
const stageSlotsEl = document.getElementById("stage-slots") as HTMLElement;
const presetBtns = document.querySelectorAll<HTMLButtonElement>("[data-preset]");

const SETTINGS_SIZE = new LogicalSize(420, 560);

let tick = 0;
let settings: AppSettings = loadSettings();
let currentTarget: MetricTarget = loadSavedTarget();
let wasAlwaysOnTopBeforeSettings = false;
let latestMetrics: SystemMetrics = {
  cpuUsage: 0,
  cpuTemp: null,
  memoryUsage: 0,
  memoryUsedGb: 0,
  memoryTotalGb: 0,
};
let secondaryTargets: [MetricTarget, MetricTarget] = ["temp", "memory"];

function isMetricTarget(value: string | null): value is MetricTarget {
  return value === "cpu" || value === "temp" || value === "memory";
}

function loadSavedTarget(): MetricTarget {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isMetricTarget(saved) ? saved : "cpu";
  } catch {
    return "cpu";
  }
}

function saveTarget(target: MetricTarget): void {
  try {
    localStorage.setItem(STORAGE_KEY, target);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function effectiveTickForSpeed(speed: TransitionSpeed): number {
  if (speed === "fast") return tick * 4;
  if (speed === "slow") return Math.floor(tick / 2);
  return tick;
}

function applySpeedClass(speed: TransitionSpeed): void {
  widgetEl.classList.remove("speed-fast", "speed-normal", "speed-slow");
  widgetEl.classList.add(`speed-${speed}`);
}

function applyOpacitySetting(): void {
  const opacity = clampOpacity(settings.opacity);
  const alpha = (opacity / 100).toFixed(2);
  widgetEl.style.setProperty("--bg", `rgba(20, 24, 34, ${alpha})`);
}

function applyCustomImageSize(): void {
  const size = clampImageSize(settings.customImageSize);
  customIllustrationEl.style.width = `${size}px`;
  customIllustrationEl.style.height = `${size}px`;
}

async function applyWidgetWindowSize(): Promise<void> {
  if (!settingsPanelEl.classList.contains("hidden")) return;
  try {
    const { width, height } = computeWidgetSize(settings);
    await getCurrentWindow().setSize(new LogicalSize(width, height));
  } catch {
    // Ignore window resize errors in browser preview.
  }
}

function applyVisibilitySettings(layout: ReturnType<typeof buildMetricLayout>): void {
  const { visibility } = settings;
  const allSlots = [layout.primary, layout.secondary[0], layout.secondary[1]];
  const visibleSlots = allSlots.filter((slot) => visibility[slot.target]);

  meterTrackEl.classList.toggle("hidden", !visibility.meter);
  widgetEl.classList.toggle("is-single-metric", visibleSlots.length === 1);
  widgetEl.classList.toggle("is-no-metrics", visibleSlots.length === 0);

  if (visibleSlots.length === 0) {
    primaryBtn.classList.add("hidden");
    subStatsEl.classList.add("hidden");
    return;
  }

  const mainSlot = visibleSlots[0];
  primaryBtn.classList.remove("hidden");
  primaryLabelEl.textContent = mainSlot.label;
  primaryValueEl.textContent = mainSlot.value;
  primaryBtn.title = `${mainSlot.title}（クリックで切り替え）`;

  if (visibleSlots.length === 1) {
    subStatsEl.classList.add("hidden");
    return;
  }

  subStatsEl.classList.remove("hidden");
  const sub0 = visibleSlots[1];
  secondaryTargets = [sub0.target, visibleSlots[2]?.target ?? sub0.target];
  subBtn0.classList.remove("hidden");
  subLabel0El.textContent = sub0.label;
  subValue0El.textContent = sub0.value;
  subBtn0.title = sub0.title;

  if (visibleSlots.length === 2) {
    subBtn1.classList.add("hidden");
  } else {
    const sub1 = visibleSlots[2];
    subBtn1.classList.remove("hidden");
    subLabel1El.textContent = sub1.label;
    subValue1El.textContent = sub1.value;
    subBtn1.title = sub1.title;
  }
}

function renderMetrics(metrics: SystemMetrics): void {
  latestMetrics = metrics;
  tick++;
  const activeTarget = resolveActiveTarget(currentTarget, settings.visibility);
  const baseState = resolveKaomojiForMetrics(metrics, activeTarget, 0);
  const activeSpeed =
    settings.presetMode === "custom"
      ? settings.customSpeeds[baseState.mood]
      : "normal";
  const currentTick = effectiveTickForSpeed(activeSpeed);
  const state = resolveKaomojiForMetrics(metrics, activeTarget, currentTick);
  const layout = buildMetricLayout(metrics, activeTarget);

  applySpeedClass(activeSpeed);
  applyOpacitySetting();
  applyCustomImageSize();

  for (const mood of MOOD_CLASSES) {
    widgetEl.classList.toggle(`mood-${mood}`, mood === state.mood);
  }

  moodBadgeEl.textContent = `${state.targetLabel} · ${state.label}`;

  const customSrc =
    settings.presetMode === "custom"
      ? resolveCustomImageFrame(settings.customImages[state.mood], currentTick)
      : null;
  if (customSrc) {
    kaomojiEl.classList.add("hidden");
    customIllustrationEl.classList.remove("hidden");
    if (customIllustrationEl.src !== customSrc) {
      customIllustrationEl.src = customSrc;
    }
  } else {
    customIllustrationEl.classList.add("hidden");
    kaomojiEl.classList.remove("hidden");
    kaomojiEl.textContent = state.kaomoji;
  }

  meterFillEl.style.width = `${state.meterPercent.toFixed(1)}%`;

  primaryLabelEl.textContent = layout.primary.label;
  primaryValueEl.textContent = layout.primary.value;
  primaryBtn.title = `${layout.primary.title}（クリックで切り替え）`;

  const [sub0, sub1] = layout.secondary;
  secondaryTargets = [sub0.target, sub1.target];

  subLabel0El.textContent = sub0.label;
  subValue0El.textContent = sub0.value;
  subBtn0.title = sub0.title;

  subLabel1El.textContent = sub1.label;
  subValue1El.textContent = sub1.value;
  subBtn1.title = sub1.title;

  applyVisibilitySettings(layout);
}

function renderAlwaysOnTop(isPinned: boolean): void {
  pinBtn.classList.toggle("is-active", isPinned);
  pinBtn.title = isPinned
    ? "常に手前に表示: ON（クリックで解除）"
    : "常に手前に表示: OFF（クリックで有効化）";
}

async function selectTarget(target: MetricTarget, syncBackend = true): Promise<void> {
  currentTarget = target;
  saveTarget(target);
  renderMetrics(latestMetrics);

  if (syncBackend) {
    await invoke("set_metric_target", { target });
  }
}

function updateAndSaveSettings(updater: (draft: AppSettings) => void): void {
  updater(settings);
  saveSettings(settings);
  renderSettingsUI();
  renderMetrics(latestMetrics);
}

function renderStageSlots(): void {
  stageSlotsEl.innerHTML = "";
  for (const stage of MOOD_STAGES) {
    const images = settings.customImages[stage.mood];
    const slot = document.createElement("div");
    slot.className = "stage-slot-multi";

    const header = document.createElement("div");
    header.className = "stage-slot-header";

    const text = document.createElement("div");
    text.className = "stage-text";
    const name = document.createElement("span");
    name.className = "stage-name";
    name.textContent = `${stage.label} (${images.length}枚)`;
    const hint = document.createElement("span");
    hint.className = "stage-hint";
    hint.textContent = `${stage.rangeHint} · 複数選択で差分ループ`;
    text.append(name, hint);

    const actions = document.createElement("div");
    actions.className = "stage-actions";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.multiple = true;
    fileInput.className = "hidden";
    fileInput.addEventListener("change", async () => {
      const files = Array.from(fileInput.files ?? []);
      if (files.length === 0) return;
      try {
        const dataUrls = await Promise.all(files.map((file) => readImageAsDataUrl(file)));
        updateAndSaveSettings((s) => {
          s.customImages[stage.mood] = [...s.customImages[stage.mood], ...dataUrls];
        });
      } catch {
        // Ignore invalid image files.
      } finally {
        fileInput.value = "";
      }
    });

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "mini-btn";
    addBtn.textContent = "＋追加";
    addBtn.addEventListener("click", () => fileInput.click());

    actions.append(fileInput, addBtn);

    if (images.length > 0) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "mini-btn danger";
      clearBtn.textContent = "全削除";
      clearBtn.addEventListener("click", () => {
        updateAndSaveSettings((s) => {
          s.customImages[stage.mood] = [];
        });
      });
      actions.appendChild(clearBtn);
    }

    header.append(text, actions);
    slot.appendChild(header);

    const speedRow = document.createElement("div");
    speedRow.className = "stage-speed-row";
    const speedLabel = document.createElement("span");
    speedLabel.className = "stage-speed-label";
    speedLabel.textContent = "切り替わり速度";

    const speedControl = document.createElement("div");
    speedControl.className = "stage-speed-control";
    const speedOptions: readonly { value: TransitionSpeed; label: string }[] = [
      { value: "fast", label: "はやい" },
      { value: "normal", label: "ふつう" },
      { value: "slow", label: "ゆっくり" },
    ];
    for (const opt of speedOptions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn";
      btn.textContent = opt.label;
      btn.classList.toggle("is-active", settings.customSpeeds[stage.mood] === opt.value);
      btn.addEventListener("click", () => {
        updateAndSaveSettings((s) => {
          s.customSpeeds[stage.mood] = opt.value;
        });
      });
      speedControl.appendChild(btn);
    }
    speedRow.append(speedLabel, speedControl);
    slot.appendChild(speedRow);

    if (images.length > 0) {
      const thumbs = document.createElement("div");
      thumbs.className = "stage-thumbs";
      images.forEach((imgSrc, index) => {
        const item = document.createElement("div");
        item.className = "stage-thumb-item";

        const img = document.createElement("img");
        img.src = imgSrc;
        img.alt = `${stage.label} 差分${index + 1}`;

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "stage-thumb-remove";
        removeBtn.textContent = "×";
        removeBtn.title = "この画像を削除";
        removeBtn.addEventListener("click", () => {
          updateAndSaveSettings((s) => {
            s.customImages[stage.mood] = s.customImages[stage.mood].filter((_, i) => i !== index);
          });
        });

        item.append(img, removeBtn);
        thumbs.appendChild(item);
      });
      slot.appendChild(thumbs);
    }

    stageSlotsEl.appendChild(slot);
  }
}

function renderSettingsUI(): void {
  for (const btn of presetBtns) {
    btn.classList.toggle("is-active", btn.dataset.preset === settings.presetMode);
  }

  opacitySliderEl.value = String(settings.opacity);
  opacityValueEl.textContent = `${settings.opacity}%`;
  imageSizeSliderEl.value = String(settings.customImageSize);
  imageSizeValueEl.textContent = `${settings.customImageSize}px`;

  visCpuEl.checked = settings.visibility.cpu;
  visTempEl.checked = settings.visibility.temp;
  visMemoryEl.checked = settings.visibility.memory;
  visMeterEl.checked = settings.visibility.meter;

  customImagesEditorEl.classList.toggle("hidden", settings.presetMode !== "custom");
  if (settings.presetMode === "custom") {
    renderStageSlots();
  }
}

async function syncMaximizeButton(): Promise<void> {
  try {
    const maximized = await getCurrentWindow().isMaximized();
    settingsMaximizeBtn.textContent = maximized ? "❐" : "□";
    settingsMaximizeBtn.title = maximized ? "元のサイズに戻す" : "ウィンドウを最大化";
  } catch {
    // Ignore in browser preview.
  }
}

async function openSettings(): Promise<void> {
  renderSettingsUI();
  widgetEl.classList.add("hidden");
  settingsPanelEl.classList.remove("hidden");
  try {
    const win = getCurrentWindow();
    wasAlwaysOnTopBeforeSettings = pinBtn.classList.contains("is-active");
    if (wasAlwaysOnTopBeforeSettings) {
      await win.setAlwaysOnTop(false);
    }
    await win.setSkipTaskbar(false);
    await win.setResizable(true);
    await win.setSize(SETTINGS_SIZE);
    await syncMaximizeButton();
  } catch {
    // Ignore window resize errors in browser preview.
  }
}

async function toggleMaximizeSettings(): Promise<void> {
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    await syncMaximizeButton();
  } catch {
    // Ignore in browser preview.
  }
}

async function closeSettings(): Promise<void> {
  settingsPanelEl.classList.add("hidden");
  widgetEl.classList.remove("hidden");
  try {
    const win = getCurrentWindow();
    if (await win.isMaximized()) {
      await win.unmaximize();
    }
    await win.setResizable(false);
    await win.setSkipTaskbar(true);
    const { width, height } = computeWidgetSize(settings);
    await win.setSize(new LogicalSize(width, height));
    if (wasAlwaysOnTopBeforeSettings) {
      await win.setAlwaysOnTop(true);
    }
    settingsMaximizeBtn.textContent = "□";
  } catch {
    // Ignore window resize errors in browser preview.
  }
}

async function init(): Promise<void> {
  settingsBtn.addEventListener("click", () => void openSettings());
  settingsBackBtn.addEventListener("click", () => void closeSettings());
  settingsCloseBtn.addEventListener("click", () => void closeSettings());
  settingsMaximizeBtn.addEventListener("click", () => void toggleMaximizeSettings());

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !settingsPanelEl.classList.contains("hidden")) {
      void closeSettings();
    }
  });

  for (const btn of presetBtns) {
    btn.addEventListener("click", () => {
      const preset = btn.dataset.preset as PresetMode | undefined;
      if (preset) {
        updateAndSaveSettings((s) => {
          s.presetMode = preset;
        });
      }
    });
  }

  opacitySliderEl.addEventListener("input", () => {
    updateAndSaveSettings((s) => {
      s.opacity = clampOpacity(Number(opacitySliderEl.value));
    });
  });

  imageSizeSliderEl.addEventListener("input", () => {
    updateAndSaveSettings((s) => {
      s.customImageSize = clampImageSize(Number(imageSizeSliderEl.value));
    });
  });

  visCpuEl.addEventListener("change", () => {
    updateAndSaveSettings((s) => {
      s.visibility.cpu = visCpuEl.checked;
    });
  });
  visTempEl.addEventListener("change", () => {
    updateAndSaveSettings((s) => {
      s.visibility.temp = visTempEl.checked;
    });
  });
  visMemoryEl.addEventListener("change", () => {
    updateAndSaveSettings((s) => {
      s.visibility.memory = visMemoryEl.checked;
    });
  });
  visMeterEl.addEventListener("change", () => {
    updateAndSaveSettings((s) => {
      s.visibility.meter = visMeterEl.checked;
    });
  });
  moodBadgeEl.addEventListener("click", () => {
    void selectTarget(nextMetricTarget(currentTarget));
  });
  primaryBtn.addEventListener("click", () => {
    void selectTarget(nextMetricTarget(currentTarget));
  });
  subBtn0.addEventListener("click", () => void selectTarget(secondaryTargets[0]));
  subBtn1.addEventListener("click", () => void selectTarget(secondaryTargets[1]));

  pinBtn.addEventListener("click", async () => {
    const nextState = await invoke<boolean>("toggle_always_on_top");
    renderAlwaysOnTop(nextState);
  });

  hideBtn.addEventListener("click", async () => {
    await invoke("hide_to_tray");
  });

  await listen<SystemMetrics>("system-metrics", (event) => {
    renderMetrics(event.payload);
  });

  await listen<boolean>("always-on-top-changed", (event) => {
    renderAlwaysOnTop(event.payload);
  });

  await listen<MetricTarget>("metric-target-changed", (event) => {
    if (isMetricTarget(event.payload) && event.payload !== currentTarget) {
      void selectTarget(event.payload, false);
    }
  });

  const initial = await invoke<MetricsSnapshot>("get_cpu_snapshot");
  renderAlwaysOnTop(initial.alwaysOnTop);

  if (currentTarget !== initial.metricTarget) {
    await invoke("set_metric_target", { target: currentTarget });
  }
  await applyWidgetWindowSize();
  renderMetrics(initial.metrics);
}

void init();
