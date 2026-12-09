import { beforeEach, describe, expect, it } from "vitest";
import { createDefaultSettings, loadSettings, saveSettings } from "./settings";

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

  it("persists and restores speed, visibility, presetMode, and 5-stage customImages", () => {
    const settings = createDefaultSettings();
    settings.transitionSpeed = "fast";
    settings.visibility.temp = false;
    settings.presetMode = "custom";
    settings.customImages.chill = "data:image/png;base64,AAA";
    settings.customImages.critical = "data:image/png;base64,BBB";

    expect(saveSettings(settings)).toBe(true);
    const loaded = loadSettings();
    expect(loaded).toEqual(settings);
  });

  it("falls back to defaults when stored JSON is corrupted", () => {
    localStorage.setItem("cpu-kaomoji:settings:v1", "{invalid-json");
    expect(loadSettings()).toEqual(createDefaultSettings());
  });
});
