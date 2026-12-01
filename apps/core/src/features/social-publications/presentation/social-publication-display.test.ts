import { createInstance } from "i18next";
import { describe, expect, test } from "vitest";
import resources from "@core/app/locales";
import {
  formatDuration, formatFormat, formatMetrics, formatShownProducts, formatStart, rowAccessibleName,
} from "@core/src/features/social-publications/presentation/social-publication-display";

const i18n = createInstance();
void i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
const t = i18n.t.bind(i18n);
const today = "2026-12-01";

describe("social publication display", () => {
  test("labels a start of today as Hoy, 20:00, yesterday as Ayer, 20:00 and an older one as 28 nov, 20:00", () => {
    expect(formatStart("2026-12-01", "20:00", today, t)).toBe("Hoy, 20:00");
    expect(formatStart("2026-11-30", "20:00", today, t)).toBe("Ayer, 20:00");
    expect(formatStart("2026-11-28", "20:00", today, t)).toBe("28 nov, 20:00");
  });

  test("calls yesterday across a month and a year boundary", () => {
    expect(formatStart("2026-02-28", "08:05", "2026-03-01", t)).toBe("Ayer, 08:05");
    expect(formatStart("2025-12-31", "23:59", "2026-01-01", t)).toBe("Ayer, 23:59");
  });

  test("adds the year to a start of another year", () => {
    expect(formatStart("2025-11-28", "20:00", today, t)).toBe("28 nov 2025, 20:00");
  });

  test("formats 120 minutes as 2 h, 90 as 1 h 30 min and 45 as 45 min", () => {
    expect(formatDuration(120, "live", t)).toBe("2 h");
    expect(formatDuration(90, "live", t)).toBe("1 h 30 min");
    expect(formatDuration(45, "live", t)).toBe("45 min");
    expect(formatDuration(1440, "live", t)).toBe("24 h");
  });

  test("shows Duración sin registrar for a live without duration and nothing for a photo", () => {
    expect(formatDuration(null, "live", t)).toBe("Duración sin registrar");
    expect(formatDuration(null, "photo", t)).toBe("");
    expect(formatDuration(null, "story", t)).toBe("");
  });

  test("shows 1 vista, 0 guardados and 1 200 vistas, and Sin métricas when none was entered", () => {
    expect(formatMetrics({ viewCount: 1, saveCount: null, shareCount: null }, t)).toBe("1 vista");
    expect(formatMetrics({ viewCount: null, saveCount: 0, shareCount: null }, t)).toBe("0 guardados");
    expect(formatMetrics({ viewCount: 1200, saveCount: 0, shareCount: null }, t)).toBe("1 200 vistas · 0 guardados");
    expect(formatMetrics({ viewCount: 1200, saveCount: 1, shareCount: 0 }, t)).toBe("1 200 vistas · 1 guardado · 0 compartidos");
    expect(formatMetrics({ viewCount: 1_250_000, saveCount: null, shareCount: null }, t)).toBe("1 250 000 vistas");
    expect(formatMetrics({ viewCount: null, saveCount: null, shareCount: null }, t)).toBe("Sin métricas");
  });

  test("shows two product names and +3 más", () => {
    expect(formatShownProducts({ count: 5, firstNames: ["Casaca Denver", "Polo básico"] }, t)).toBe("Casaca Denver, Polo básico +3 más");
    expect(formatShownProducts({ count: 2, firstNames: ["Casaca Denver", "Polo básico"] }, t)).toBe("Casaca Denver, Polo básico");
    expect(formatShownProducts({ count: 1, firstNames: ["Casaca Denver"] }, t)).toBe("Casaca Denver");
    expect(formatShownProducts({ count: 0, firstNames: [] }, t)).toBe("");
  });

  test("names the network and format, with Estado and Historia by network", () => {
    expect(formatFormat("tiktok", "live", t)).toBe("TikTok · Live");
    expect(formatFormat("whatsapp", "story", t)).toBe("WhatsApp · Estado");
    expect(formatFormat("instagram", "story", t)).toBe("Instagram · Historia");
  });

  test("names the row link TikTok, Live, ayer 20:00", () => {
    expect(rowAccessibleName({ channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00" }, today, t)).toBe("TikTok, Live, ayer 20:00");
    expect(rowAccessibleName({ channel: "whatsapp", contentType: "story", startedOn: "2026-12-01", startedTime: "09:00" }, today, t)).toBe("WhatsApp, Estado, hoy 09:00");
    expect(rowAccessibleName({ channel: "facebook", contentType: "photo", startedOn: "2026-11-28", startedTime: "20:00" }, today, t)).toBe("Facebook, Foto, 28 nov 20:00");
  });

  test("reads in Portuguese", async () => {
    const pt = createInstance();
    await pt.init({ lng: "pt", resources, interpolation: { escapeValue: false } });
    expect(formatStart("2026-11-30", "20:00", today, pt.t.bind(pt))).toBe("Ontem, 20:00");
    expect(formatMetrics({ viewCount: 1200, saveCount: null, shareCount: null }, pt.t.bind(pt))).toBe("1 200 visualizações");
  });
});
