import { daySeparatorLabel, daySeparatorSpokenLabel, listTimeLabel, timeLabel } from "@mobile/features/whatsapp/presentation/chat-dates";

const words = { today: "Hoy", yesterday: "Ayer" };
// Wednesday 2026-12-23 15:00 in the phone's time zone.
const now = new Date(2026, 11, 23, 15, 0);
const at = (year: number, month: number, day: number, hour = 12, minute = 52) => new Date(year, month - 1, day, hour, minute);

test("list times read 12:52, Ayer, the weekday, 10 dic and 10 dic 2025", () => {
  expect(listTimeLabel(at(2026, 12, 23), now, "es", words)).toBe("12:52");
  expect(listTimeLabel(at(2026, 12, 22, 23, 59), now, "es", words)).toBe("Ayer");
  expect(listTimeLabel(at(2026, 12, 19), now, "es", words)).toBe("Sábado");
  expect(listTimeLabel(at(2026, 12, 10), now, "es", words)).toBe("10 dic");
  expect(listTimeLabel(at(2025, 12, 10), now, "es", words)).toBe("10 dic 2025");
});

test("a message from 7 days ago shows the day and month, not a weekday", () => {
  expect(listTimeLabel(at(2026, 12, 16), now, "es", words)).toBe("16 dic");
});

test("day separators read Hoy, Ayer, 14 dic and 14 dic 2025 and expand for the screen reader", () => {
  expect(daySeparatorLabel(at(2026, 12, 23), now, "es", words)).toBe("Hoy");
  expect(daySeparatorLabel(at(2026, 12, 22), now, "es", words)).toBe("Ayer");
  expect(daySeparatorLabel(at(2026, 12, 14), now, "es", words)).toBe("14 dic");
  expect(daySeparatorLabel(at(2025, 12, 14), now, "es", words)).toBe("14 dic 2025");
  expect(daySeparatorSpokenLabel(at(2026, 12, 23), now, "es", words)).toBe("Hoy");
  expect(daySeparatorSpokenLabel(at(2026, 12, 14), now, "es", words)).toBe("14 de diciembre");
  expect(daySeparatorSpokenLabel(at(2025, 12, 14), now, "es", words)).toBe("14 de diciembre de 2025");
});

test("times read in 24 hours with two digits", () => {
  expect(timeLabel(at(2026, 12, 23, 9, 5), "es")).toBe("09:05");
  expect(timeLabel(at(2026, 12, 23, 18, 4), "es")).toBe("18:04");
});
