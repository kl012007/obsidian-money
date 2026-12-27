import { describe, expect, it } from "vitest";
import { budgetLines, budgetOf, sumsOf, trend } from "../src/budget";
import { drawAcross, drawDown, readFlow } from "../src/flow";
import type { Store } from "../src/store";
import { account, category, newStore, random, tx } from "./helpers";

const plan = (s: Store, key: string, month: string, amount: number | null, currency = "TRY") => s.edit([{ id: `bud:${key}:${month}`, set: { amount, currency } }]);
const setup = () => {
  const s = newStore();
  account(s, "bank");
  s.edit([{ id: "grp:home", set: { name: "Home", color: 0, order: 0 } }, { id: "grp:fun", set: { name: "Fun", color: 1, order: 1 } }]);
  category(s, "rent", "grp:home");
  category(s, "food", "grp:home");
  category(s, "games", "grp:fun");
  category(s, "pay", "", "income");
  return s;
};

describe("budgets", () => {
  it("hold until they are changed or ended", () => {
    const s = setup();
    plan(s, "food", "2026-01", 1000);
    plan(s, "food", "2026-04", 1500);
    plan(s, "food", "2026-06", null);
    expect(["2025-12", "2026-01", "2026-03", "2026-04", "2026-05", "2026-06", "2027-01"].map((m) => budgetOf(s.book, "cat:food", m))).toEqual([null, 1000, 1000, 1500, 1500, null, null]);
  });
  it("count refunds as less spending, and ignore transfers and corrections", () => {
    const s = setup();
    account(s, "cash");
    plan(s, "food", "2026-01", 1000);
    tx(s, "2026-01-03", { amount: 700 }, { category: "cat:food" });
    tx(s, "2026-01-04", { amount: 200, type: "refund" }, { category: "cat:food" });
    tx(s, "2026-01-04", { amount: 5000, type: "transfer", to: "acc:cash" }, { category: "cat:food" });
    tx(s, "2026-01-04", { amount: -5000, type: "adjust" });
    expect(budgetLines(s.book, "2026-01")).toEqual([{ category: "cat:food", amount: 1000, carried: 0, spent: 500, left: 500 }]);
    expect(sumsOf(s.book, "2026-01", "2026-01")).toMatchObject({ income: 0, spending: 500 });
  });
  it("carry over what is left, and what was too much", () => {
    const s = setup();
    s.edit([{ id: "cat:food", set: { carry: true } }]);
    plan(s, "food", "2026-01", 1000);
    tx(s, "2026-01-03", { amount: 700 }, { category: "cat:food" });
    tx(s, "2026-02-03", { amount: 1800 }, { category: "cat:food" });
    expect(budgetLines(s.book, "2026-02")[0]).toMatchObject({ carried: 300, left: -500 });
    expect(budgetLines(s.book, "2026-03")[0]).toMatchObject({ carried: -500, spent: 0, left: 500 });
    expect(budgetLines(s.book, "2026-01")[0]).toMatchObject({ carried: 0 });
  });
  it("count instalments at once or month by month", () => {
    const s = setup();
    account(s, "card", { kind: "card" });
    tx(s, "2026-01-31", { amount: 1000, account: "acc:card", parts: 3 });
    expect(trend(s.book, "2026-01", "2026-04").map((m) => m.spending)).toEqual([1000, 0, 0, 0]);
    s.edit([{ id: "set:main", set: { spread: true } }]);
    expect(trend(s.book, "2026-01", "2026-04").map((m) => m.spending)).toEqual([334, 333, 333, 0]);
  });
});

describe("currencies", () => {
  it("are never added together without a rate", () => {
    const s = setup();
    account(s, "usd", { currency: "USD" });
    tx(s, "2026-01-03", { amount: 1000 });
    tx(s, "2026-01-03", { amount: 500, currency: "USD", account: "acc:usd" });
    let sums = sumsOf(s.book, "2026-01", "2026-01");
    expect(sums.spending).toBe(1000);
    expect([...sums.apart.out]).toEqual([["USD", 500]]);
    s.edit([{ id: "rate:USD-TRY", set: { rate: "40", day: "2026-01-01" } }]);
    sums = sumsOf(s.book, "2026-01", "2026-01");
    expect(sums.spending).toBe(21_000);
    expect(sums.apart.out.size).toBe(0);
  });
  it("a transaction in the wrong currency for its account doesn't change the balance, and is reported", () => {
    const s = setup();
    tx(s, "2026-01-03", { amount: 1000, currency: "USD" });
    tx(s, "2026-01-03", { amount: 100 });
    expect(s.book.balance("acc:bank", "2026-02-01")).toBe(-100);
    expect(s.book.odd()).toHaveLength(1);
  });
  it("transfers between currencies use the amount that arrived", () => {
    const s = setup();
    account(s, "usd", { currency: "USD" });
    tx(s, "2026-01-03", { type: "transfer", amount: 4000, to: "acc:usd", toAmount: 100, toCurrency: "USD" });
    expect(s.book.balance("acc:bank", "2026-02-01")).toBe(-4000);
    expect(s.book.balance("acc:usd", "2026-02-01")).toBe(100);
  });
});

describe("accounts", () => {
  it("a debit card spends from its bank account", () => {
    const s = setup();
    account(s, "debit", { kind: "debit", linked: "acc:bank" });
    tx(s, "2026-01-03", { amount: 250, account: "acc:debit" });
    expect(s.book.balance("acc:bank", "2026-02-01")).toBe(-250);
    expect(s.book.balance("acc:debit", "2026-02-01")).toBe(-250);
    expect(s.book.of("acc:bank")).toHaveLength(1);
  });
  it("stay, archived, if they are deleted while something uses them", () => {
    const s = setup();
    tx(s, "2026-01-03", { amount: 250 });
    s.edit([{ id: "acc:bank", set: { del: true } }]);
    expect(s.book.accounts.get("acc:bank")).toMatchObject({ archived: true });
    s.edit([{ id: s.book.txs[0].id, set: { del: true } }]);
    expect(s.book.accounts.has("acc:bank")).toBe(false);
  });
});

describe("undo", () => {
  it("takes back edits, deletions and new things", () => {
    const s = setup();
    const id = tx(s, "2026-01-03", { amount: 250 }, { payee: "A" });
    const undoEdit = s.edit([{ id, set: { payee: "B", note: "x" } }]);
    undoEdit();
    expect(s.book.txById.get(id)).toMatchObject({ payee: "A", note: "" });
    const undoDelete = s.edit([{ id, set: { del: true } }]);
    expect(s.book.txById.has(id)).toBe(false);
    undoDelete();
    expect(s.book.txById.has(id)).toBe(true);
    const undoNew = s.edit([{ id: "tx:new", set: { sum: { type: "expense", amount: 1, currency: "TRY", account: "acc:bank" }, date: "2026-01-01" } }]);
    undoNew();
    expect(s.book.txById.has("tx:new")).toBe(false);
  });
});

describe("the flow", () => {
  const sum = (x: { value: number }[]) => x.reduce((a, b) => a + b.value, 0);
  const check = (s: Store, mode: "actual" | "planned" = "actual") => {
    const f = readFlow(s.book, "2026-01", "2026-01", mode);
    expect(sum(f.sources)).toBe(f.total);
    expect(sum(f.groups) + (f.left?.value ?? 0)).toBe(f.total);
    for (const g of f.groups) expect(sum(g.children)).toBe(g.value);
    return f;
  };
  it("shows what is left", () => {
    const s = setup();
    tx(s, "2026-01-01", { type: "income", amount: 5000 }, { category: "cat:pay" });
    tx(s, "2026-01-02", { amount: 3000 }, { category: "cat:rent" });
    tx(s, "2026-01-02", { amount: 500 }, { category: "cat:games" });
    const f = check(s);
    expect(f.left?.value).toBe(1500);
    expect(f.groups.map((g) => g.id)).toEqual(["group-grp:home", "group-grp:fun"]);
  });
  it("shows what is missing if more went out than came in", () => {
    const s = setup();
    tx(s, "2026-01-01", { type: "income", amount: 1000 }, { category: "cat:pay" });
    tx(s, "2026-01-02", { amount: 3000 }, { category: "cat:rent" });
    const f = check(s);
    expect(f.left).toBeNull();
    expect(f.sources.at(-1)).toMatchObject({ kind: "short", value: 2000 });
  });
  it("works without income, and with nothing at all", () => {
    const s = setup();
    tx(s, "2026-01-02", { amount: 3000 });
    expect(check(s).sources).toMatchObject([{ kind: "short", value: 3000 }]);
    expect(readFlow(s.book, "2025-01", "2025-01", "actual")).toMatchObject({ total: 0, sources: [], groups: [], left: null });
    expect(drawAcross(readFlow(s.book, "2025-01", "2025-01", "actual"), 800).ribbons).toEqual([]);
  });
  it("turns a category where more came back than was spent into a source", () => {
    const s = setup();
    tx(s, "2026-01-02", { amount: 3000 }, { category: "cat:rent" });
    tx(s, "2026-01-02", { amount: 500, type: "refund" }, { category: "cat:games" });
    expect(check(s).sources).toMatchObject([{ id: "back-cat:games", value: 500 }, { kind: "short", value: 2500 }]);
  });
  it("compares with the plan, both ways", () => {
    const s = setup();
    plan(s, "rent", "2026-01", 2500);
    plan(s, "pay", "2026-01", 4000);
    tx(s, "2026-01-02", { amount: 3000 }, { category: "cat:rent" });
    expect(check(s).groups[0].children[0]).toMatchObject({ value: 3000, other: 2500 });
    const f = check(s, "planned");
    expect(f.groups[0].children[0]).toMatchObject({ value: 2500, other: 3000 });
    expect(f.left?.value).toBe(1500);
  });
  it("draws ribbons that fit together, for random months", () => {
    const next = random(3);
    for (let run = 0; run < 40; run++) {
      const s = setup();
      for (let i = 0; i < 14; i++) category(s, `c${i}`, ["grp:home", "grp:fun", ""][i % 3]);
      if (run % 4) tx(s, "2026-01-01", { type: "income", amount: Math.ceil(next() * 1e6) }, { category: "cat:pay" });
      for (let i = 0; i < 14; i++) if (next() < 0.7) tx(s, "2026-01-02", { amount: Math.ceil(next() ** 6 * 1e6) }, { category: `cat:c${i}` });
      const f = check(s);
      for (const picture of [drawAcross(f, 900), drawDown(f, 340)]) {
        for (const r of picture.ribbons) expect(r.path).not.toMatch(/NaN|Infinity|undefined/);
        for (const b of picture.boxes) {
          expect(b.y).toBeGreaterThanOrEqual(-0.01);
          expect(b.y + b.h).toBeLessThanOrEqual(picture.height + 0.01);
        }
        const shown = picture.ribbons.filter((r) => r.node.kind !== "group").flatMap((r) => r.node.categories);
        expect(new Set(shown).size).toBe(shown.length);
      }
    }
  });
});
