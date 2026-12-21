import { describe, expect, it } from "vitest";
import {
  analyzeMarkdownLayout,
  analyzeTextFit,
  compareMarkdownWidths,
  measureLineWidth,
  measureTextMetrics,
  smartMarkdownWidth,
  wrapTextLines,
} from "./text-metrics.ts";

describe("text-metrics", () => {
  it("distinguishes narrow vs wide glyphs and Arabic text", () => {
    expect(measureLineWidth("WWWW", 20, "hand")).toBeGreaterThan(
      measureLineWidth("iiii", 20, "hand"),
    );
    const ar = measureTextMetrics("مرحبا بالعالم", 20, "hand");
    expect(ar.arabic).toBe(true);
    expect(ar.width).toBeGreaterThan(80);
    expect(ar.height).toBeGreaterThan(measureTextMetrics("Hello", 20, "hand").height);
  });

  it("wraps long text and reports cramped/overflow labels with recommendations", () => {
    const lines = wrapTextLines("One two three four five six seven", 20, 120, "hand");
    expect(lines.length).toBeGreaterThan(2);

    const report = analyzeTextFit("نظام إدارة الصلاحيات والمجلدات بالكامل", 120, 50, {
      fontSize: 20,
      isLabel: true,
    });
    expect(report.overflow || report.cramped).toBe(true);
    expect(report.recommended_width).toBeGreaterThan(120);
    expect(report.reason).toBeTruthy();
  });

  it("detects cramped Markdown tables and tall-narrow blocks", () => {
    const table = [
      "| Service Name | Responsibility Description | Database Engine |",
      "| --- | --- | --- |",
      "| Auth Gateway | Validates OIDC tokens and syncs groups | PostgreSQL 17 |",
      "| Realtime Relay | Broadcasts deltas and block locks | Valkey |",
    ].join("\n");
    const narrow = analyzeMarkdownLayout(table, 280, 20);
    expect(narrow.tables).toBe(1);
    expect(narrow.cramped).toBe(true);
    expect(narrow.recommended_width).toBeGreaterThan(280);

    const cmp = compareMarkdownWidths(table, [320, 640, 960]);
    expect(cmp.options).toHaveLength(3);
    expect(smartMarkdownWidth(table)).toBeGreaterThanOrEqual(560);
  });
});
