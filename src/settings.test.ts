import { beforeEach, describe, expect, it } from "vitest";
import {
  clampImageSize,
  clampOpacity,
  computeWidgetSize,
  createDefaultSettings,
  loadSettings,
  resolveActiveTarget,
  resolveCustomImageFrame,
  saveSettings,
} from "./settings";

describe("settings storage", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => store.clear(),
      },
      configurable: true,
    });
  });

  it("returns default settings when storage is empty", () => {
    const settings = loadSettings();
    expect(settings).toEqual(createDefaultSettings());
  });

  it("persists and restores speed, visibility, presetMode, and multi-frame customImages", () => {
    const settings = createDefaultSettings();
    settings.transitionSpeed = "fast";
    settings.opacity = 45;
    settings.customImageSize = 64;
    settings.visibility.temp = false;
    settings.presetMode = "custom";
    settings.customImages.chill = ["data:image/png;base64,AAA", "data:image/png;base64,AAB"];
    settings.customImages.critical = ["data:image/png;base64,BBB"];
    settings.customSpeeds.chill = "slow";
    settings.customSpeeds.critical = "fast";

    expect(saveSettings(settings)).toBe(true);
    const loaded = loadSettings();
    expect(loaded).toEqual(settings);
  });

  it("migrates legacy single-string customImages into arrays", () => {
    localStorage.setItem(
      "cpu-kaomoji:settings:v1",
      JSON.stringify({
        customImages: {
          chill: "data:image/png;base64,LEGACY",
          happy: null,
        },
      }),
    );
    const loaded = loadSettings();
    expect(loaded.customImages.chill).toEqual(["data:image/png;base64,LEGACY"]);
    expect(loaded.customImages.happy).toEqual([]);
  });

  it("falls back to defaults when stored JSON is corrupted", () => {
    localStorage.setItem("cpu-kaomoji:settings:v1", "{invalid-json");
    expect(loadSettings()).toEqual(createDefaultSettings());
  });
});

describe("resolveCustomImageFrame", () => {
  it("returns null for empty array", () => {
    expect(resolveCustomImageFrame([], 0)).toBeNull();
  });

  it("cycles through multiple image frames by tick", () => {
    const frames = ["img1", "img2", "img3"];
    expect(resolveCustomImageFrame(frames, 0)).toBe("img1");
    expect(resolveCustomImageFrame(frames, 1)).toBe("img2");
    expect(resolveCustomImageFrame(frames, 2)).toBe("img3");
    expect(resolveCustomImageFrame(frames, 3)).toBe("img1");
  });
});

describe("clampOpacity", () => {
  it("clamps values into [15, 100] and falls back to 78 for invalid inputs", () => {
    expect(clampOpacity(5)).toBe(15);
    expect(clampOpacity(150)).toBe(100);
    expect(clampOpacity(62.6)).toBe(63);
    expect(clampOpacity(undefined)).toBe(78);
    expect(clampOpacity(Number.NaN)).toBe(78);
  });
});

describe("resolveActiveTarget", () => {
  it("keeps preferred target when it is visible", () => {
    expect(
      resolveActiveTarget("temp", { cpu: true, temp: true, memory: true, meter: true }),
    ).toBe("temp");
  });

  it("switches to the visible prominent metric when preferred target is hidden", () => {
    expect(
      resolveActiveTarget("cpu", { cpu: false, temp: true, memory: false, meter: true }),
    ).toBe("temp");
    expect(
      resolveActiveTarget("cpu", { cpu: false, temp: false, memory: true, meter: true }),
    ).toBe("memory");
  });
});

describe("clampImageSize and computeWidgetSize", () => {
  it("clamps image size into [24, 128] and falls back to 32", () => {
    expect(clampImageSize(10)).toBe(24);
    expect(clampImageSize(200)).toBe(128);
    expect(clampImageSize(64.4)).toBe(64);
    expect(clampImageSize(undefined)).toBe(32);
  });

  it("expands widget window dimensions when custom image size exceeds 32px", () => {
    expect(computeWidgetSize({ presetMode: "kaomoji", customImageSize: 96 })).toEqual({
      width: 256,
      height: 116,
    });
    expect(computeWidgetSize({ presetMode: "custom", customImageSize: 32 })).toEqual({
      width: 256,
      height: 116,
    });
    expect(computeWidgetSize({ presetMode: "custom", customImageSize: 64 })).toEqual({
      width: 288,
      height: 148,
    });
  });
});
