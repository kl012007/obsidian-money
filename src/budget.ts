import { Book, Totals, Tx } from "./book";
import { addMonths, Month, monthOf, monthsFrom } from "./dates";
import { Minor, split } from "./money";

/** What a transaction adds to spending or income, and in which month. Transfers and corrections are neither. */
export function counts(book: Book, tx: Tx): { month: Month; value: Minor; currency: string; kind: "in" | "out" }[] {
  const { type, amount, currency, parts } = tx.sum;
  if (type === "transfer" || type === "adjust") return [];
  const month = monthOf(tx.date);
  const kind = type === "income" ? "in" : "out";
  if (parts && book.spread) return split(amount, parts).map((value, i) => ({ month: addMonths(month, i), value, currency, kind }));
  return [{ month, value: type === "refund" ? -amount : amount, currency, kind }];
}

/** Income and spending of some months, by category, in the main currency. */
export interface Sums {
  in: Map<string, Minor>;
  out: Map<string, Minor>;
  income: Minor;
  spending: Minor;
  /** Not in any of the above, because there is no rate for the currency. */
  apart: { in: Totals["apart"]; out: Totals["apart"] };
  txs: Tx[];
}

export function sumsOf(book: Book, from: Month, to: Month): Sums {
  const by = { in: new Map<string, { value: Minor; currency: string }[]>(), out: new Map<string, { value: Minor; currency: string }[]>() };
  const txs: Tx[] = [];
  for (const tx of book.txs) {
    let hit = false;
    for (const c of counts(book, tx)) {
      if (c.month < from || c.month > to) continue;
      hit = true;
      if (!by[c.kind].has(tx.category)) by[c.kind].set(tx.category, []);
      by[c.kind].get(tx.category)!.push(c);
    }
    if (hit) txs.push(tx);
  }
  const result: Sums = { in: new Map(), out: new Map(), income: 0, spending: 0, apart: { in: new Map(), out: new Map() }, txs };
  for (const kind of ["in", "out"] as const) {
    for (const [category, items] of by[kind]) {
      const { value, apart } = book.total(items);
      result[kind].set(category, value);
      result[kind === "in" ? "income" : "spending"] += value;
      for (const [c, v] of apart) result.apart[kind].set(c, (result.apart[kind].get(c) ?? 0) + v);
    }
  }
  return result;
}

/** A budget holds from the month it was set in until the next one. In the main currency; null if there is none. */
export function budgetOf(book: Book, category: string, month: Month): Minor | null {
  let best: Month | null = null;
  const all = book.budgets.get(category);
  for (const start of all?.keys() ?? []) if (start <= month && (!best || start > best)) best = start;
  const hit = best ? all!.get(best)! : null;
  return hit && hit.amount !== null ? book.inMain(hit.amount, hit.currency) : null;
}

export interface BudgetLine {
  category: string;
  /** What was planned, without what was carried over. */
  amount: Minor;
  /** Left over, or overspent, in the months before. */
  carried: Minor;
  spent: Minor;
  left: Minor;
}

/** Budgets of one month and how they are doing. */
export function budgetLines(book: Book, month: Month): BudgetLine[] {
  const lines: BudgetLine[] = [];
  let history: Map<string, Map<Month, Minor>> | null = null;
  const now = sumsOf(book, month, month);
  for (const category of book.budgets.keys()) {
    const amount = budgetOf(book, category, month);
    const known = book.categories.get(category);
    if (amount === null || !known) continue;
    const spent = (known.kind === "income" ? now.in : now.out).get(category) ?? 0;
    let carried = 0;
    if (known.carry && known.kind === "expense") {
      history ??= monthly(book);
      for (const m of monthsFrom([...book.budgets.get(category)!.keys()].sort()[0], addMonths(month, -1))) {
        const planned = budgetOf(book, category, m);
        carried = planned === null ? 0 : carried + planned - (history.get(category)?.get(m) ?? 0);
      }
    }
    lines.push({ category, amount, carried, spent, left: amount + carried - spent });
  }
  return lines;
}

/** Spending by category and month. */
function monthly(book: Book): Map<string, Map<Month, Minor>> {
  const all = new Map<string, Map<Month, Minor>>();
  for (const tx of book.txs) {
    for (const c of counts(book, tx)) {
      const value = c.kind === "out" ? book.inMain(c.value, c.currency) : null;
      if (value === null) continue;
      if (!all.has(tx.category)) all.set(tx.category, new Map());
      const months = all.get(tx.category)!;
      months.set(c.month, (months.get(c.month) ?? 0) + value);
    }
  }
  return all;
}

/** Income and spending for each month, for the trend. */
export function trend(book: Book, from: Month, to: Month): { month: Month; income: Minor; spending: Minor }[] {
  const months = new Map(monthsFrom(from, to).map((month) => [month, { month, income: 0, spending: 0 }]));
  for (const tx of book.txs) {
    for (const c of counts(book, tx)) {
      const slot = months.get(c.month);
      const value = slot ? book.inMain(c.value, c.currency) : null;
      if (slot && value !== null) slot[c.kind === "in" ? "income" : "spending"] += value;
    }
  }
  return [...months.values()];
}
