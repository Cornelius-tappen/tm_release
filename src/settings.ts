import type { MetricTarget, MoodId } from "./kaomoji";

export type TransitionSpeed = "fast" | "normal" | "slow";
export type PresetMode = "kaomoji" | "custom";

export interface VisibilitySettings {
  cpu: boolean;
  temp: boolean;
  memory: boolean;
  meter: boolean;
}

export type CustomImages = Record<MoodId, string[]>;
export type CustomSpeeds = Record<MoodId, TransitionSpeed>;

export interface AppSettings {
  transitionSpeed: TransitionSpeed;
  opacity: number;
  visibility: VisibilitySettings;
  presetMode: PresetMode;
  customImageSize: number;
  customImages: CustomImages;
  customSpeeds: CustomSpeeds;
}

export const DEFAULT_OPACITY = 78;
export const MIN_OPACITY = 15;
export const MAX_OPACITY = 100;

export const DEFAULT_IMAGE_SIZE = 32;
export const MIN_IMAGE_SIZE = 24;
export const MAX_IMAGE_SIZE = 128;

export const BASE_WIDGET_WIDTH = 256;
export const BASE_WIDGET_HEIGHT = 116;

export const MOOD_STAGES: readonly { mood: MoodId; label: string; rangeHint: string }[] = [
  { mood: "chill", label: "1. のんびり", rangeHint: "低負荷" },
  { mood: "happy", label: "2. ごきげん", rangeHint: "やや低" },
  { mood: "busy", label: "3. がんばり中", rangeHint: "中負荷" },
  { mood: "heavy", label: "4. あわわ…", rangeHint: "高負荷" },
  { mood: "critical", label: "5. あついよ〜！", rangeHint: "最大負荷" },
];

const SETTINGS_STORAGE_KEY = "cpu-kaomoji:settings:v1";

export function clampOpacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_OPACITY;
  }
  return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)));
}

export function clampImageSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_IMAGE_SIZE;
  }
  return Math.min(MAX_IMAGE_SIZE, Math.max(MIN_IMAGE_SIZE, Math.round(value)));
}

/** Compute widget window dimensions, expanding when custom image size exceeds base size. */
export function computeWidgetSize(settings: Pick<AppSettings, "presetMode" | "customImageSize">): {
  width: number;
  height: number;
} {
  if (settings.presetMode !== "custom") {
    return { width: BASE_WIDGET_WIDTH, height: BASE_WIDGET_HEIGHT };
  }
  const size = clampImageSize(settings.customImageSize);
  const extra = Math.max(0, size - DEFAULT_IMAGE_SIZE);
  return {
    width: BASE_WIDGET_WIDTH + extra,
    height: BASE_WIDGET_HEIGHT + extra,
  };
}

export function createDefaultSettings(): AppSettings {
  return {
    transitionSpeed: "normal",
    opacity: DEFAULT_OPACITY,
    visibility: {
      cpu: true,
      temp: true,
      memory: true,
      meter: true,
    },
    presetMode: "kaomoji",
    customImageSize: DEFAULT_IMAGE_SIZE,
    customImages: {
      chill: [],
      happy: [],
      busy: [],
      heavy: [],
      critical: [],
    },
    customSpeeds: {
      chill: "normal",
      happy: "normal",
      busy: "normal",
      heavy: "normal",
      critical: "normal",
    },
  };
}

function isTransitionSpeed(value: unknown): value is TransitionSpeed {
  return value === "fast" || value === "normal" || value === "slow";
}

function normalizeSpeed(value: unknown, fallback: TransitionSpeed): TransitionSpeed {
  return isTransitionSpeed(value) ? value : fallback;
}

/** Resolve which metric target drives the kaomoji/illustration based on visible items. */
export function resolveActiveTarget(
  preferredTarget: MetricTarget,
  visibility: VisibilitySettings,
): MetricTarget {
  if (visibility[preferredTarget]) {
    return preferredTarget;
  }
  const candidates: readonly MetricTarget[] = ["cpu", "temp", "memory"];
  for (const candidate of candidates) {
    if (visibility[candidate]) {
      return candidate;
    }
  }
  return preferredTarget;
}

function normalizeImageList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string" && item.length > 0);
  }
  if (typeof raw === "string" && raw.length > 0) {
    return [raw];
  }
  return [];
}

/** Pick the active image frame for the current tick, or null when no custom images are set. */
export function resolveCustomImageFrame(images: readonly string[], tick: number): string | null {
  if (images.length === 0) return null;
  const index = Math.abs(Math.floor(tick)) % images.length;
  return images[index] ?? null;
}

export function loadSettings(): AppSettings {
  const defaults = createDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

    const speed = normalizeSpeed(parsed.transitionSpeed, defaults.transitionSpeed);

    const presetMode =
      parsed.presetMode === "kaomoji" || parsed.presetMode === "custom"
        ? parsed.presetMode
        : defaults.presetMode;

    const vis = parsed.visibility ?? ({} as Partial<VisibilitySettings>);
    const imgs = (parsed.customImages ?? {}) as Record<string, unknown>;
    const speeds = (parsed.customSpeeds ?? {}) as Record<string, unknown>;

    return {
      transitionSpeed: speed,
      opacity: clampOpacity(parsed.opacity),
      visibility: {
        cpu: typeof vis.cpu === "boolean" ? vis.cpu : defaults.visibility.cpu,
        temp: typeof vis.temp === "boolean" ? vis.temp : defaults.visibility.temp,
        memory: typeof vis.memory === "boolean" ? vis.memory : defaults.visibility.memory,
        meter: typeof vis.meter === "boolean" ? vis.meter : defaults.visibility.meter,
      },
      presetMode,
      customImageSize: clampImageSize(parsed.customImageSize),
      customImages: {
        chill: normalizeImageList(imgs.chill),
        happy: normalizeImageList(imgs.happy),
        busy: normalizeImageList(imgs.busy),
        heavy: normalizeImageList(imgs.heavy),
        critical: normalizeImageList(imgs.critical),
      },
      customSpeeds: {
        chill: normalizeSpeed(speeds.chill, speed),
        happy: normalizeSpeed(speeds.happy, speed),
        busy: normalizeSpeed(speeds.busy, speed),
        heavy: normalizeSpeed(speeds.heavy, speed),
        critical: normalizeSpeed(speeds.critical, speed),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): boolean {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** Resize an uploaded image file to fit within maxSize x maxSize and return a data URL. */
export function readImageAsDataUrl(file: File, maxSize = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("画像データの形式が不正です"));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("画像のデコードに失敗しました"));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(result);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/png"));
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}
