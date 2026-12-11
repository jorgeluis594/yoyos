// The Android picker (Compose DatePicker) delivers the chosen day as midnight UTC; the dispatch day is a Peru calendar day.
import { calendarDay, initialPickerDate, pickerDate } from "@mobile/features/orders/presentation/calendar-day";

describe("calendarDay under America/Lima", () => {
  it("runs the suite in Lima time", () => {
    expect(new Date("2026-10-12T12:00:00Z").getTimezoneOffset()).toBe(300);
  });

  it("keeps the chosen day when the picker delivers midnight UTC", () => {
    expect(calendarDay(new Date("2026-10-12T00:00:00.000Z"))).toBe("2026-10-12");
    expect(calendarDay(new Date("2026-10-15T00:00:00.000Z"))).toBe("2026-10-15");
  });

  it("keeps the chosen day when the picker delivers local midnight in Lima", () => {
    expect(calendarDay(new Date("2026-10-12T05:00:00.000Z"))).toBe("2026-10-12");
  });

  it("keeps the chosen day for a late evening in Lima, which is already the next day in UTC", () => {
    expect(calendarDay(new Date("2026-10-13T03:30:00.000Z"))).toBe("2026-10-12");
  });

  it("keeps the chosen day across month and year edges", () => {
    expect(calendarDay(new Date("2026-11-01T00:00:00.000Z"))).toBe("2026-11-01");
    expect(calendarDay(new Date("2027-01-01T00:00:00.000Z"))).toBe("2027-01-01");
    expect(calendarDay(new Date("2027-01-01T05:00:00.000Z"))).toBe("2027-01-01");
  });
});

describe("pickerDate under America/Lima", () => {
  it("hands the picker a moment that reads as the stored day in UTC and in Lima", () => {
    const date = pickerDate("2026-10-12");
    expect(date.toISOString().slice(0, 10)).toBe("2026-10-12");
    expect(calendarDay(date)).toBe("2026-10-12");
  });

  it("round-trips every stored day", () => {
    for (const day of ["2026-10-12", "2026-10-31", "2026-12-31", "2027-01-01", "2028-02-29"]) {
      expect(calendarDay(pickerDate(day))).toBe(day);
    }
  });
});

describe("initialPickerDate under America/Lima", () => {
  it("opens on the stored day when there is one", () => {
    expect(initialPickerDate("2026-10-12", new Date("2026-12-12T01:00:00.000Z")).toISOString().slice(0, 10)).toBe("2026-10-12");
  });

  it("opens on today in Lima after 19:00, when it is already tomorrow in UTC", () => {
    const eveningInLima = new Date("2026-12-12T01:00:00.000Z");
    expect(initialPickerDate("", eveningInLima).toISOString().slice(0, 10)).toBe("2026-12-11");
  });
});
