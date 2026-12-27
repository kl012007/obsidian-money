import { Day, Month } from "./dates";
import { convert, Minor } from "./money";
import { AUTO, Json, Records } from "./records";
import { AccountKind, Frequency, Sum } from "./schema";

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  /** Below zero for debt. */
  opening: { amount: Minor; date: Day };
  /** The bank account that a debit card spends from. */
  linked: string;
  color: number;
  order: number;
  archived: boolean;
  limit: Minor;
  statementDay: number;
  due: { after: number } | { day: number };
  /** In hundredths of a percent. */
  minimum: number;
  /** Whether purchases on the statement day are still in that statement. */
  cutoff: "this" | "next";
  last4: string;
}
export interface Group {
  id: string;
  name: string;
  color: number;
  order: number;
}
export interface Category {
  id: string;
  name: string;
  kind: "expense" | "income";
  group: string;
  icon: string;
  order: number;
  archived: boolean;
  carry: boolean;
}
export interface Entry {
  id: string;
  sum: Sum;
  category: string;
  payee: string;
  note: string;
  tags: string[];
}
export interface Tx extends Entry {
  date: Day;
  rule: string;
}
export interface Rule extends Entry {
  every: Frequency;
  step: number;
  start: Day;
  /** The last day it may fall on. */
  end: Day | "";
  /** Nothing is added for days before this one. */
  since: Day;
  /** The counter of its last change. */
  version: number;
}
export interface Totals {
  value: Minor;
  /** Amounts in currencies without a rate. They are not in `value`. */
  apart: Map<string, Minor>;
}
export interface Rate {
  id: string;
  from: string;
  to: string;
  rate: string;
  day: Day | "";
}

const NO_GROUP: Group = { id: "", name: "", color: -1, order: 1e6 };

/** What the records say, in a form that is easy to use. */
export class Book {
  currency = "";
  /** Whether instalments count month by month instead of when the purchase was made. */
  spread = false;
  remind = 5;
  readonly accounts = new Map<string, Account>();
  readonly groups = new Map<string, Group>();
  readonly categories = new Map<string, Category>();
  /** Newest first. */
  txs: Tx[] = [];
  readonly txById = new Map<string, Tx>();
  readonly rules = new Map<string, Rule>();
  readonly rates = new Map<string, Rate>();
  /** By category, then by the month they start in. */
  readonly budgets = new Map<string, Map<Month, { amount: Minor | null; currency: string }>>();
  private touching = new Map<string, Tx[]>();

  /** Where money really comes from: a debit card spends from its bank account. */
  purse(id: string): string {
    const account = this.accounts.get(id);
    return account?.kind === "debit" && this.accounts.get(account.linked)?.kind === "bank" ? account.linked : id;
  }

  /** Transactions that change an account's balance, newest first. */
  of(account: string): Tx[] {
    if (!this.touching.size && this.txs.length) {
      for (const tx of this.txs) {
        for (const id of new Set([this.purse(tx.sum.account), tx.sum.to ? this.purse(tx.sum.to) : ""])) {
          if (!id) continue;
          if (!this.touching.has(id)) this.touching.set(id, []);
          this.touching.get(id)!.push(tx);
        }
      }
    }
    return this.touching.get(this.purse(account)) ?? [];
  }

  /** By how much a transaction changes an account. Null if it is in another currency, so that nothing gets added up wrongly. */
  effect(tx: Entry, account: string): Minor | null {
    const { type, amount, currency, to, toAmount, toCurrency } = tx.sum;
    const own = this.accounts.get(account)?.currency;
    let value = 0;
    if (this.purse(tx.sum.account) === account) {
      if (currency !== own) return null;
      value += type === "expense" || type === "transfer" ? -amount : amount;
    }
    if (to && this.purse(to) === account) {
      if ((toCurrency ?? currency) !== own) return null;
      value += toAmount ?? amount;
    }
    return value;
  }

  /**
   * What is in an account at the end of a day. Below zero is debt. With `always`, the opening balance counts for earlier days as
   * well: money that was there before it was written down here isn't a gain.
   */
  balance(id: string, day: Day, always = false): Minor {
    const account = this.accounts.get(this.purse(id));
    if (!account) return 0;
    let value = always || account.opening.date <= day ? account.opening.amount : 0;
    for (const tx of this.of(account.id)) if (tx.date <= day) value += this.effect(tx, account.id) ?? 0;
    return value;
  }

  /** Transactions whose currency isn't that of their account. This can happen if two devices changed both at once. */
  odd(): Tx[] {
    return this.txs.filter((tx) => [tx.sum.account, tx.sum.to].some((id) => id && this.accounts.has(id) && this.effect(tx, this.purse(id)) === null));
  }

  rate(from: string, to = this.currency): string | null {
    return this.rates.get(`rate:${from}-${to}`)?.rate ?? null;
  }
  /** In the main currency, or null without a rate. */
  inMain(value: Minor, currency: string): Minor | null {
    if (currency === this.currency) return value;
    const rate = this.rate(currency);
    return rate ? convert(value, currency, this.currency, rate) : null;
  }
  /** Adds up amounts. Those that can't be converted stay apart, each in its own currency. */
  total(items: Iterable<{ value: Minor; currency: string }>): Totals {
    const by = new Map<string, Minor>();
    for (const { value, currency } of items) by.set(currency, (by.get(currency) ?? 0) + value);
    const result: Totals = { value: 0, apart: new Map() };
    for (const [currency, value] of by) {
      const main = this.inMain(value, currency);
      if (main !== null) result.value += main;
      else if (value) result.apart.set(currency, value);
    }
    return result;
  }

  groupOf(category: string): Group {
    return this.groups.get(this.categories.get(category)?.group ?? "") ?? NO_GROUP;
  }
  /** For lists to choose from. */
  usable = {
    accounts: (): Account[] => [...this.accounts.values()].filter((a) => !a.archived),
    categories: (kind: Category["kind"]): Category[] => [...this.categories.values()].filter((c) => !c.archived && c.kind === kind),
  };
}

const byOrder = (a: { order: number; name: string; id: string }, b: { order: number; name: string; id: string }) => a.order - b.order || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

export function readBook(records: Records): Book {
  const book = new Book();
  const lists = { acc: [] as Account[], cat: [] as Category[], grp: [] as Group[] };
  const gone = new Set<string>();
  const ends = new Map<string, Day>();

  for (const [id, rec] of records.all) {
    const get = <T extends Json>(field: string, otherwise: T): T => (rec.cells.get(field)?.v as T | undefined) ?? otherwise;
    const entry = (): Entry | null => {
      const sum = rec.cells.get("sum")?.v as unknown as Sum | undefined;
      return sum ? { id, sum, category: get("category", ""), payee: get("payee", ""), note: get("note", ""), tags: get<string[]>("tags", []) } : null;
    };
    const deleted = get("del", false);
    if (deleted) gone.add(id);
    switch (id.slice(0, id.indexOf(":"))) {
      case "tx": {
        const [e, date] = [entry(), get("date", "")];
        if (!deleted && e && date) book.txs.push({ ...e, date, rule: get("rule", "") });
        break;
      }
      case "rule": {
        const [e, start] = [entry(), get("start", "")];
        const version = Math.max(...[...rec.cells.values()].map((c) => c.s[0]));
        if (!deleted && e && start) book.rules.set(id, { ...e, start, end: get("end", ""), every: get<Frequency>("every", "month"), step: get("step", 1), since: get("since", start), version });
        if (get("end", "")) ends.set(id, get("end", ""));
        break;
      }
      case "acc":
        if (!rec.cells.has("currency")) break;
        lists.acc.push({
          id,
          name: get("name", ""),
          kind: get<AccountKind>("kind", "cash"),
          currency: get("currency", ""),
          opening: get("opening", { amount: 0, date: "1900-01-01" }) as Account["opening"],
          linked: get("linked", ""),
          color: get("color", 0),
          order: get("order", 0),
          archived: get("archived", false),
          limit: get("limit", 0),
          statementDay: get("statementDay", 1),
          due: get("due", { after: 10 }) as Account["due"],
          minimum: get("minimum", 2000),
          cutoff: get<Account["cutoff"]>("cutoff", "this"),
          last4: get("last4", ""),
        });
        break;
      case "cat":
        lists.cat.push({ id, name: get("name", ""), kind: get<Category["kind"]>("kind", "expense"), group: get("group", ""), icon: get("icon", ""), order: get("order", 0), archived: get("archived", false), carry: get("carry", false) });
        break;
      case "grp":
        lists.grp.push({ id, name: get("name", ""), color: get("color", 0), order: get("order", 0) });
        break;
      case "bud": {
        const month = id.slice(-7);
        const category = `cat:${id.slice(4, -8)}`;
        if (deleted || !rec.cells.has("currency")) break;
        if (!book.budgets.has(category)) book.budgets.set(category, new Map());
        book.budgets.get(category)!.set(month, { amount: get<number | null>("amount", null), currency: get("currency", "") });
        break;
      }
      case "rate":
        if (!deleted && rec.cells.has("rate")) book.rates.set(id, { id, from: id.slice(5, 8), to: id.slice(9), rate: get("rate", ""), day: get("day", "") });
        break;
      case "set":
        book.currency = get("currency", "");
        book.spread = get("spread", false);
        book.remind = get("remind", 5);
    }
  }

  // A device that was away can go on adding things for a rule that has been ended. Unless someone changed them, they don't count.
  const untouched = (id: string) => [...records.all.get(id)!.cells.values()].every((c) => c.s[0] === AUTO);
  if (ends.size) book.txs = book.txs.filter((tx) => !(ends.has(tx.rule) && tx.date > ends.get(tx.rule)! && untouched(tx.id)));

  // One device can delete an account while another still uses it. It then stays, archived, so that no money disappears.
  const used = new Set<string>();
  for (const e of [...book.txs, ...book.rules.values()]) for (const id of [e.sum.account, e.sum.to, e.category]) if (id) used.add(id);
  for (const a of lists.acc) if (a.linked) used.add(a.linked);
  const kept = <T extends { id: string; archived: boolean }>(list: T[]) => list.filter((x) => !gone.has(x.id) || used.has(x.id)).map((x) => (gone.has(x.id) ? { ...x, archived: true } : x));
  for (const a of kept(lists.acc).sort(byOrder)) book.accounts.set(a.id, a);
  for (const c of kept(lists.cat).sort(byOrder)) book.categories.set(c.id, c);
  for (const g of lists.grp.sort(byOrder)) if (!gone.has(g.id)) book.groups.set(g.id, g);
  for (const tx of book.txs) book.txById.set(tx.id, tx);
  book.txs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (records.all.get(b.id)!.cells.get("sum")!.s[0] - records.all.get(a.id)!.cells.get("sum")!.s[0]) || (a.id < b.id ? 1 : -1)));
  return book;
}
