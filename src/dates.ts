/** Days are text such as "2026-02-28", months "2026-02". Without a time there are no time zones to go wrong. */
export type Day = string;
export type Month = string;

const pad = (n: number, to = 2) => String(n).padStart(to, "0");

export function isDay(x: unknown): x is Day {
  if (typeof x !== "string" || !/^(19|20|21)\d\d-\d\d-\d\d$/.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m);
}
export const isMonth = (x: unknown): x is Month => typeof x === "string" && isDay(`${x}-01`);

export const lastDay = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const monthOf = (day: Day): Month => day.slice(0, 7);
export const today = (now = new Date()): Day => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** A day in a month, or the last one if the month is shorter: day 31 in February is the 28th or 29th. */
export function dayIn(month: Month, day: number): Day {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad(Math.min(day, lastDay(y, m)))}`;
}

const utc = (day: Day) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
export const addDays = (day: Day, n: number): Day => new Date(utc(day) + n * 86_400_000).toISOString().slice(0, 10);
/** From a to b; negative if b is earlier. */
export const daysBetween = (a: Day, b: Day): number => Math.round((utc(b) - utc(a)) / 86_400_000);

export function addMonths(month: Month, n: number): Month {
  const [y, m] = month.split("-").map(Number);
  const all = y * 12 + (m - 1) + n;
  return `${Math.floor(all / 12)}-${pad((((all % 12) + 12) % 12) + 1)}`;
}
export const monthsBetween = (a: Month, b: Month): number => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
/** The same day n months later, or the last one of a shorter month. */
export const sameDayLater = (day: Day, n: number, wanted = +day.slice(8, 10)): Day => dayIn(addMonths(monthOf(day), n), wanted);
/** All months from a to b, both included. */
export const monthsFrom = (a: Month, b: Month): Month[] => Array.from({ length: Math.max(0, monthsBetween(a, b) + 1) }, (_, i) => addMonths(a, i));

export function formatDay(day: Day, locale: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }): string {
  const run = (l: string) => new Intl.DateTimeFormat(l, { ...options, timeZone: "UTC" }).format(utc(day));
  try {
    return run(locale);
  } catch {
    return run("en");
  }
}
export const formatMonth = (month: Month, locale: string, options: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" }): string => formatDay(`${month}-01`, locale, options);
