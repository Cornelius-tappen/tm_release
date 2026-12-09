export type MoodId = "chill" | "happy" | "busy" | "heavy" | "critical";
export type MetricTarget = "cpu" | "temp" | "memory";

export interface SystemMetrics {
  cpuUsage: number;
  cpuTemp: number | null;
  memoryUsage: number;
  memoryUsedGb: number;
  memoryTotalGb: number;
}

export interface KaomojiState {
  mood: MoodId;
  label: string;
  kaomoji: string;
  target: MetricTarget;
  targetLabel: string;
  meterPercent: number;
}

interface MoodDefinition {
  mood: MoodId;
  label: string;
  frames: readonly [string, string];
}

const MOOD_DEFINITIONS: readonly MoodDefinition[] = [
  { mood: "chill", label: "のんびり", frames: ["( ˘ω˘ )", "( ｡-ω-)"] },
  { mood: "happy", label: "ごきげん", frames: ["(・ω・)ﾉ", "( ´ ▽ ` )"] },
  { mood: "busy", label: "がんばり中", frames: ["(｀・ω・´)", "(ง •̀_•́)ง"] },
  { mood: "heavy", label: "あわわ…", frames: ["( ;´･ω･`)", "(；´Д｀)"] },
  { mood: "critical", label: "あついよ〜！", frames: ["(×_×;)", "(ヽ´ω`)"] },
];

const THRESHOLDS: Record<MetricTarget, readonly [number, number, number, number]> = {
  cpu: [20, 45, 70, 90],
  temp: [45, 60, 75, 85],
  memory: [40, 60, 75, 90],
};

const TARGET_LABELS: Record<MetricTarget, string> = {
  cpu: "CPU",
  temp: "TEMP",
  memory: "MEM",
};

/** Clamp a raw percentage into [0, 100], handling NaN/Infinity safely. */
export function clampCpuUsage(usage: number): number {
  if (!Number.isFinite(usage)) {
    return 0;
  }
  return Math.min(100, Math.max(0, usage));
}

function tierIndexForValue(value: number, thresholds: readonly [number, number, number, number]): number {
  for (let i = 0; i < thresholds.length; i++) {
    if (value < thresholds[i]) {
      return i;
    }
  }
  return MOOD_DEFINITIONS.length - 1;
}

/** Map system metrics, selected target, and tick to a 5-stage kaomoji state. */
export function resolveKaomojiForMetrics(
  metrics: SystemMetrics,
  target: MetricTarget,
  tick = 0,
): KaomojiState {
  let effectiveTarget = target;
  let value = clampCpuUsage(metrics.cpuUsage);
  let meterPercent = value;

  if (target === "memory") {
    value = clampCpuUsage(metrics.memoryUsage);
    meterPercent = value;
  } else if (target === "temp") {
    if (metrics.cpuTemp !== null && Number.isFinite(metrics.cpuTemp)) {
      value = metrics.cpuTemp;
      meterPercent = clampCpuUsage(((metrics.cpuTemp - 20) / 80) * 100);
    } else {
      effectiveTarget = "cpu";
    }
  }

  const tier = tierIndexForValue(value, THRESHOLDS[effectiveTarget]);
  const definition = MOOD_DEFINITIONS[tier];
  const frameIndex = Math.abs(tick) % 4 === 3 ? 1 : 0;

  return {
    mood: definition.mood,
    label: definition.label,
    kaomoji: definition.frames[frameIndex],
    target,
    targetLabel: TARGET_LABELS[target],
    meterPercent,
  };
}

/** Convenience helper for CPU-only kaomoji resolution. */
export function resolveKaomojiState(usage: number, tick = 0): KaomojiState {
  return resolveKaomojiForMetrics(
    {
      cpuUsage: usage,
      cpuTemp: null,
      memoryUsage: 0,
      memoryUsedGb: 0,
      memoryTotalGb: 0,
    },
    "cpu",
    tick,
  );
}

/** Format CPU temperature in Celsius, or a placeholder when unavailable. */
export function formatCpuTemp(temp: number | null | undefined): string {
  if (temp === null || temp === undefined || !Number.isFinite(temp)) {
    return "--°C";
  }
  return `${temp.toFixed(1)}°C`;
}

/** Format memory usage percentage. */
export function formatMemoryUsage(usage: number): string {
  return `${Math.round(clampCpuUsage(usage))}%`;
}

/** Cycle through metric targets in order: cpu -> temp -> memory -> cpu. */
export function nextMetricTarget(current: MetricTarget): MetricTarget {
  if (current === "cpu") return "temp";
  if (current === "temp") return "memory";
  return "cpu";
}

export interface MetricSlot {
  target: MetricTarget;
  label: string;
  value: string;
  title: string;
}

export interface MetricLayout {
  primary: MetricSlot;
  secondary: [MetricSlot, MetricSlot];
}

/** Place the selected metric in the primary slot and the remaining two in secondary slots. */
export function buildMetricLayout(
  metrics: SystemMetrics,
  target: MetricTarget,
): MetricLayout {
  const slots: Record<MetricTarget, MetricSlot> = {
    cpu: {
      target: "cpu",
      label: "CPU",
      value: `${Math.round(clampCpuUsage(metrics.cpuUsage))}%`,
      title: "CPU使用率に連動",
    },
    temp: {
      target: "temp",
      label: "TEMP",
      value: formatCpuTemp(metrics.cpuTemp),
      title: "CPU温度に連動",
    },
    memory: {
      target: "memory",
      label: "MEM",
      value: formatMemoryUsage(metrics.memoryUsage),
      title: `メモリ使用率に連動 (${metrics.memoryUsedGb.toFixed(1)} / ${metrics.memoryTotalGb.toFixed(1)} GB)`,
    },
  };

  if (target === "temp") {
    return { primary: slots.temp, secondary: [slots.cpu, slots.memory] };
  }
  if (target === "memory") {
    return { primary: slots.memory, secondary: [slots.cpu, slots.temp] };
  }
  return { primary: slots.cpu, secondary: [slots.temp, slots.memory] };
}
