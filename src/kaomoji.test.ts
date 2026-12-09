import { describe, expect, it } from "vitest";
import {
  buildMetricLayout,
  clampCpuUsage,
  formatCpuTemp,
  formatMemoryUsage,
  nextMetricTarget,
  resolveKaomojiForMetrics,
  resolveKaomojiState,
  type SystemMetrics,
} from "./kaomoji";

const SAMPLE_METRICS: SystemMetrics = {
  cpuUsage: 10,
  cpuTemp: 78,
  memoryUsage: 65,
  memoryUsedGb: 10.4,
  memoryTotalGb: 16.0,
};

describe("clampCpuUsage", () => {
  it("clamps out-of-range and non-finite numbers safely", () => {
    expect(clampCpuUsage(-5)).toBe(0);
    expect(clampCpuUsage(123)).toBe(100);
    expect(clampCpuUsage(Number.NaN)).toBe(0);
    expect(clampCpuUsage(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampCpuUsage(42.5)).toBe(42.5);
  });
});

describe("resolveKaomojiState", () => {
  it("maps all 5 CPU tiers to distinct moods and kaomoji", () => {
    expect(resolveKaomojiState(5).mood).toBe("chill");
    expect(resolveKaomojiState(19.9).mood).toBe("chill");
    expect(resolveKaomojiState(20).mood).toBe("happy");
    expect(resolveKaomojiState(44.9).mood).toBe("happy");
    expect(resolveKaomojiState(45).mood).toBe("busy");
    expect(resolveKaomojiState(69.9).mood).toBe("busy");
    expect(resolveKaomojiState(70).mood).toBe("heavy");
    expect(resolveKaomojiState(89.9).mood).toBe("heavy");
    expect(resolveKaomojiState(90).mood).toBe("critical");
    expect(resolveKaomojiState(100).mood).toBe("critical");
  });

  it("alternates kaomoji frame on every 4th tick", () => {
    const base = resolveKaomojiState(12.4, 0);
    const blink = resolveKaomojiState(12.4, 3);

    expect(base.kaomoji).toBe("( ˘ω˘ )");
    expect(blink.kaomoji).toBe("( ｡-ω-)");
  });
});

describe("resolveKaomojiForMetrics", () => {
  it("evaluates mood based on selected target (cpu, temp, memory)", () => {
    expect(resolveKaomojiForMetrics(SAMPLE_METRICS, "cpu").mood).toBe("chill");
    expect(resolveKaomojiForMetrics(SAMPLE_METRICS, "temp").mood).toBe("heavy");
    expect(resolveKaomojiForMetrics(SAMPLE_METRICS, "memory").mood).toBe("busy");
  });

  it("falls back to CPU mood when temp target is selected without sensor", () => {
    const noTemp: SystemMetrics = { ...SAMPLE_METRICS, cpuUsage: 50, cpuTemp: null };
    const state = resolveKaomojiForMetrics(noTemp, "temp");
    expect(state.mood).toBe("busy");
    expect(state.target).toBe("temp");
  });

  it("cycles targets in order", () => {
    expect(nextMetricTarget("cpu")).toBe("temp");
    expect(nextMetricTarget("temp")).toBe("memory");
    expect(nextMetricTarget("memory")).toBe("cpu");
  });
});

describe("formatCpuTemp & formatMemoryUsage", () => {
  it("formats valid temperatures and falls back to placeholder when missing", () => {
    expect(formatCpuTemp(42.16)).toBe("42.2°C");
    expect(formatCpuTemp(null)).toBe("--°C");
    expect(formatCpuTemp(undefined)).toBe("--°C");
    expect(formatCpuTemp(Number.NaN)).toBe("--°C");
  });

  it("formats clamped memory percentages", () => {
    expect(formatMemoryUsage(58.6)).toBe("59%");
    expect(formatMemoryUsage(-3)).toBe("0%");
    expect(formatMemoryUsage(140)).toBe("100%");
  });
});

describe("buildMetricLayout", () => {
  it("swaps the selected metric into the primary slot and moves others to secondary", () => {
    const cpuLayout = buildMetricLayout(SAMPLE_METRICS, "cpu");
    expect(cpuLayout.primary.target).toBe("cpu");
    expect(cpuLayout.secondary.map((s) => s.target)).toEqual(["temp", "memory"]);

    const tempLayout = buildMetricLayout(SAMPLE_METRICS, "temp");
    expect(tempLayout.primary.target).toBe("temp");
    expect(tempLayout.primary.value).toBe("78.0°C");
    expect(tempLayout.secondary.map((s) => s.target)).toEqual(["cpu", "memory"]);

    const memLayout = buildMetricLayout(SAMPLE_METRICS, "memory");
    expect(memLayout.primary.target).toBe("memory");
    expect(memLayout.primary.value).toBe("65%");
    expect(memLayout.secondary.map((s) => s.target)).toEqual(["cpu", "temp"]);
  });
});
