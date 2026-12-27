import { Book, Rule } from "./book";
import { addDays, Day, sameDayLater } from "./dates";
import { Change, Json } from "./records";
import type { Store } from "./store";

type Schedule = Pick<Rule, "every" | "step" | "start" | "end" | "since">;

/** The n-th day. Counted from the start each time, so that the 31st doesn't become the 28th for good after February. */
function nth({ every, step, start }: Schedule, n: number): Day {
  if (every === "day") return addDays(start, n * step);
  if (every === "week") return addDays(start, n * step * 7);
  return sameDayLater(start, n * step * (every === "year" ? 12 : 1));
}

/** The days it falls on, up to and including `until`. */
export function daysOf(rule: Schedule, until: Day, max = 5000): Day[] {
  const days: Day[] = [];
  for (let n = 0; n < 40_000 && days.length < max; n++) {
    const day = nth(rule, n);
    if (day > until || (rule.end && day > rule.end)) break;
    if (day >= rule.since) days.push(day);
  }
  return days;
}

/** The next day after `now`, if there is one. */
export function nextDay(rule: Schedule, now: Day): Day | null {
  for (let n = 0; n < 40_000; n++) {
    const day = nth(rule, n);
    if (rule.end && day > rule.end) return null;
    if (day > now && day >= rule.since) return day;
  }
  return null;
}

/** The same on every device, so two devices that both add this month's rent add the same thing. */
export const occurrence = (rule: string, day: Day): string => `tx:r-${rule.slice(5)}-${day.replaceAll("-", "")}`;

/** Adds what is due by now and isn't there yet. One that was deleted isn't added again. Returns what is new. */
export function addDue(store: Store, now: Day): Change[] {
  const made: Parameters<Store["make"]>[0][number][] = [];
  for (const rule of store.book.rules.values()) {
    for (const date of daysOf(rule, now)) {
      const id = occurrence(rule.id, date);
      if (store.records.all.has(id)) continue;
      const { sum, category, payee, note, tags, version } = rule;
      made.push({ id, set: { sum: sum as unknown as Json, date, category, payee, note, tags, rule: rule.id }, from: version });
    }
  }
  return made.length ? store.make(made) : [];
}

/** What is still to come in the next days. */
export function planned(book: Book, now: Day, days: number): { rule: Rule; day: Day }[] {
  return [...book.rules.values()]
    .flatMap((rule) => daysOf({ ...rule, since: rule.since > now ? rule.since : addDays(now, 1) }, addDays(now, days)).map((day) => ({ rule, day })))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}
