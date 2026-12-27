import { Account, Book, Tx } from "./book";
import { addDays, addMonths, Day, dayIn, Month, monthOf, monthsFrom } from "./dates";
import { Minor, percentUp, split } from "./money";

/** Something on a statement. An instalment purchase is on several, with a part of its price on each. */
export interface Item {
  /** Null for the debt that the card started with. */
  tx: Tx | null;
  date: Day;
  value: Minor;
  part?: number;
  parts?: number;
}

/**
 * none: nothing to pay. due: not paid yet. partly: some paid, still time. paid: all paid.
 * carried: at least the minimum was paid, and the rest moved on. overdue: less than the minimum was paid in time.
 */
export type State = "none" | "due" | "partly" | "paid" | "carried" | "overdue";

export interface Statement {
  /** The month it closes in. */
  month: Month;
  /** First and last day whose purchases are in it. */
  from: Day;
  to: Day;
  close: Day;
  due: Day;
  /** Purchases, fees and instalments of this period, less refunds. */
  spent: Minor;
  /** Everything owed when it closed. Below zero if too much was paid. */
  amount: Minor;
  minimum: Minor;
  /** Paid since it closed, until the next one did. */
  paid: Minor;
  /** What is still to pay. Never below zero. */
  left: Minor;
  state: State;
  items: Item[];
}

export interface CardStatus {
  account: Account;
  /** Everything owed, instalments to come included. Below zero if the bank owes you. */
  debt: Minor;
  limit: Minor;
  available: Minor;
  /** Of the limit, from 0. Can be above 1. */
  used: number;
  /** The last one that closed, if there was one. */
  last: Statement | null;
  /** The period that is still running. */
  open: Statement;
  /** What the running period will be, if nothing else is bought or paid. */
  expected: Minor;
  /** Instalments after the running period, by the month they are billed in. */
  later: Map<Month, Item[]>;
  laterTotal: Minor;
  /** Older ones, newest first. The first is `last`. */
  history: Statement[];
  payments: { tx: Tx; value: Minor }[];
}

type Terms = Pick<Account, "statementDay" | "due" | "cutoff">;

/** The month of the statement that a purchase on this day is in. */
export function statementOf(terms: Terms, day: Day): Month {
  const month = monthOf(day);
  const close = dayIn(month, terms.statementDay);
  return day < close || (day === close && terms.cutoff === "this") ? month : addMonths(month, 1);
}

/** The first day after the statement that has this number, or so many days later. */
export function dueDay(terms: Terms, close: Day): Day {
  if ("after" in terms.due) return addDays(close, terms.due.after);
  const same = dayIn(monthOf(close), terms.due.day);
  return same > close ? same : dayIn(addMonths(monthOf(close), 1), terms.due.day);
}

const lastDayIn = (terms: Terms, month: Month): Day => {
  const close = dayIn(month, terms.statementDay);
  return terms.cutoff === "this" ? close : addDays(close, -1);
};

export function readCard(book: Book, account: Account, now: Day): CardStatus {
  const items = new Map<Month, Item[]>();
  const paid = new Map<Month, Minor>();
  const payments: CardStatus["payments"] = [];
  const add = (month: Month, item: Item) => {
    if (!items.has(month)) items.set(month, []);
    items.get(month)!.push(item);
  };
  const { opening } = account;
  if (opening.amount && opening.date <= now) add(statementOf(account, opening.date), { tx: null, date: opening.date, value: -opening.amount });

  for (const tx of book.of(account.id)) {
    if (tx.date > now) continue;
    const effect = book.effect(tx, account.id);
    if (effect === null) continue;
    const month = statementOf(account, tx.date);
    if (tx.sum.to && book.purse(tx.sum.to) === account.id && tx.sum.account !== account.id) {
      payments.push({ tx, value: effect });
      paid.set(month, (paid.get(month) ?? 0) + effect);
    } else if (tx.sum.parts) {
      split(-effect, tx.sum.parts).forEach((value, i) => add(addMonths(month, i), { tx, date: tx.date, value, part: i + 1, parts: tx.sum.parts }));
    } else add(month, { tx, date: tx.date, value: -effect });
  }

  const running = statementOf(account, now);
  const known = [...items.keys(), ...paid.keys(), running].sort();
  const all: Statement[] = [];
  let owed = 0;
  for (const month of monthsFrom(known[0], running)) {
    const list = (items.get(month) ?? []).sort((a, b) => (a.date < b.date ? 1 : -1));
    const spent = list.reduce((sum, x) => sum + x.value, 0);
    owed += spent - (paid.get(month) ?? 0);
    const close = dayIn(month, account.statementDay);
    const s: Statement = {
      month,
      from: addDays(lastDayIn(account, addMonths(month, -1)), 1),
      to: lastDayIn(account, month),
      close,
      due: dueDay(account, close),
      spent,
      amount: owed,
      minimum: owed > 0 ? percentUp(owed, account.minimum) : 0,
      paid: paid.get(addMonths(month, 1)) ?? 0,
      left: 0,
      state: "none",
      items: list,
    };
    s.left = Math.max(0, owed - s.paid);
    s.state = stateOf(s, now);
    all.push(s);
  }

  const open = all.pop()!;
  const last = all.at(-1) ?? null;
  const later = new Map([...items].filter(([m]) => m > running).sort(([a], [b]) => (a < b ? -1 : 1)));
  const laterTotal = [...later.values()].flat().reduce((sum, x) => sum + x.value, 0);
  const debt = owed + laterTotal;
  return {
    account,
    debt,
    limit: account.limit,
    available: account.limit - debt,
    used: account.limit ? Math.max(0, debt) / account.limit : 0,
    last,
    open,
    expected: owed,
    later,
    laterTotal,
    history: all.reverse(),
    payments,
  };
}

function stateOf(s: Statement, now: Day): State {
  if (s.amount <= 0) return "none";
  if (s.left <= 0) return "paid";
  if (now <= s.due) return s.paid > 0 ? "partly" : "due";
  return s.paid > 0 && s.paid >= s.minimum ? "carried" : "overdue";
}

export interface Upcoming {
  card: CardStatus;
  statement: Statement;
  what: "close" | "due";
  day: Day;
  value: Minor;
}

/** What needs paying, and the next statements. Late ones first. */
export function upcoming(book: Book, now: Day): Upcoming[] {
  const list: Upcoming[] = [];
  for (const account of book.usable.accounts()) {
    if (account.kind !== "card") continue;
    const card = readCard(book, account, now);
    if (card.last && ["due", "partly", "overdue"].includes(card.last.state)) list.push({ card, statement: card.last, what: "due", day: card.last.due, value: card.last.left });
    if (card.expected > 0) list.push({ card, statement: card.open, what: "close", day: card.open.close, value: card.expected });
  }
  return list.sort((a, b) => (a.day < b.day ? -1 : 1));
}
