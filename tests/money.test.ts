import { describe, expect, it } from "vitest";
import { addDays, addMonths, dayIn, daysBetween, isDay, sameDayLater } from "../src/dates";
import { convert, money, moneyParts, moneyShort, parseAmount, percentUp, plainAmount, split } from "../src/money";

const read = (text: string, currency = "TRY", locale = "en") => {
  const r = parseAmount(text, currency, locale);
  return "value" in r ? r.value : r.problem;
};

describe("reading amounts", () => {
  it.each([
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["1234.56", 123456],
    ["1234,56", 123456],
    ["1 234,56", 123456],
    ["1\u00a0234,56", 123456],
    ["1'234.56", 123456],
    ["1.234.567,8", 123456780],
    ["1,234,567", 123456700],
    ["12,5", 1250],
    ["12.5", 1250],
    ["0,5", 50],
    [",5", 50],
    ["12.", 1200],
    ["7", 700],
    ["₺1.250", 125000],
    ["1.250 TL", 125000],
    ["45,90 TRY", 4590],
    ["12,50+3", 1550],
    ["100-0,01", 9999],
    ["-20", -2000],
    ["−20", -2000],
  ])("%s", (text, value) => expect(read(text)).toBe(value));

  it("takes three digits after a single sign as thousands", () => {
    expect(read("1.234")).toBe(123400);
    expect(read("1,234")).toBe(123400);
    expect(read("1,234", "TRY", "tr")).toBe(123400);
    expect(read("12.500", "TRY", "en")).toBe(1250000);
  });
  it("lets the language decide where both are possible", () => {
    expect(read("1.234", "KWD", "en")).toBe(1234);
    expect(read("1,234", "KWD", "en")).toBe(1234000);
    expect(read("1,234", "KWD", "tr")).toBe(1234);
    expect(read("1.234", "KWD", "tr")).toBe(1234000);
  });
  it("knows that 0,500 and 1234,560 can't be thousands", () => {
    expect(read("0,500")).toBe(50);
    expect(read("1234,560")).toBe(123456);
  });
  it("refuses instead of guessing", () => {
    expect(read("")).toBe("empty");
    expect(read("12,345,6")).toBe("unclear");
    expect(read("1.23.456")).toBe("unclear");
    expect(read("1.234,56,7")).toBe("unclear");
    expect(read("0,123")).toBe("decimals");
    expect(read("1.2345")).toBe("decimals");
    expect(read("12.5", "JPY")).toBe("decimals");
    expect(read("abc")).toBe("unclear");
    expect(read("1e5")).toBe("unclear");
    expect(read("5+")).toBe("unclear");
    expect(read(".")).toBe("unclear");
    expect(read("999999999999999999")).toBe("large");
  });
  it("reads back everything that it writes", () => {
    for (const currency of ["TRY", "JPY", "KWD"]) for (const v of [1, 5, 99, 100, 123456, 98765432100, -250]) for (const sign of [".", ","] as const) {
      const locale = sign === "," ? "tr" : "en";
      expect(read(plainAmount(v, currency, sign), currency, locale)).toBe(v);
      expect(read(money(v, currency, locale), currency, locale)).toBe(v);
    }
  });
});

describe("amounts", () => {
  it("shows them in the language's way", () => {
    expect(money(123456, "TRY", "tr")).toBe("₺1.234,56");
    expect(money(-123456, "EUR", "en")).toBe("−€1,234.56");
    expect(money(1500, "JPY", "en")).toBe("¥1,500");
    expect(money(123456, "EUR", "de")).toBe("1.234,56\u00a0€");
    expect(money(-20, "TRY", "en", { round: true })).toBe("₺0");
    expect(moneyParts(123450, "TRY", "tr")).toMatchObject({ whole: "1.234", fraction: ",50", symbol: "₺", symbolFirst: true });
    expect(moneyShort(1250000, "TRY", "en")).toBe("₺12.5K");
  });
  it("converts without fractions getting lost", () => {
    expect(convert(10000, "USD", "TRY", "34.55")).toBe(345500);
    expect(convert(1, "USD", "TRY", "34.555")).toBe(35);
    expect(convert(-1, "USD", "TRY", "34.5")).toBe(-35);
    expect(convert(1000, "JPY", "TRY", "0.2275")).toBe(22750);
    expect(convert(1000, "KWD", "TRY", "112")).toBe(11200);
    expect(convert(9_999_999_999_999, "TRY", "USD", "0.028943211")).toBe(289432110000);
  });
  it("splits so that the parts add up", () => {
    expect(split(10000, 3)).toEqual([3334, 3333, 3333]);
    for (const [v, n] of [[1, 12], [99999, 7], [-10000, 3], [123457, 48]]) expect(split(v, n).reduce((a, b) => a + b)).toBe(v);
  });
  it("rounds minimum payments up", () => {
    expect(percentUp(10001, 2000)).toBe(2001);
    expect(percentUp(10000, 2000)).toBe(2000);
  });
});

describe("days", () => {
  it("handles short months and leap years", () => {
    expect(dayIn("2026-02", 31)).toBe("2026-02-28");
    expect(dayIn("2028-02", 30)).toBe("2028-02-29");
    expect(sameDayLater("2026-01-31", 1)).toBe("2026-02-28");
    expect(sameDayLater("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-11", 14)).toBe("2028-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2); // the clocks change in between
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-2-3")).toBe(false);
  });
});
