import { describe, expect, it } from "vitest";
import { dueDay, readCard, statementOf, upcoming } from "../src/cards";
import type { Json } from "../src/records";
import type { Store } from "../src/store";
import { account, newStore, random, tx } from "./helpers";

const card = (store: Store, set: Record<string, Json> = {}) =>
  account(store, "card", { kind: "card", limit: 100_000, statementDay: 10, due: { after: 10 }, minimum: 2000, cutoff: "this", ...set });
const at = (store: Store, now: string) => readCard(store.book, store.book.accounts.get("acc:card")!, now);
const buy = (store: Store, date: string, amount: number, more = {}) => tx(store, date, { account: "acc:card", amount, ...more });
const pay = (store: Store, date: string, amount: number) => tx(store, date, { type: "transfer", account: "acc:bank", to: "acc:card", amount });

describe("statement periods", () => {
  const terms = (statementDay: number, due: { after: number } | { day: number }, cutoff: "this" | "next" = "this") => ({ statementDay, due, cutoff });
  it("puts purchases on the statement day where the bank does", () => {
    expect(statementOf(terms(10, { after: 10 }), "2026-03-10")).toBe("2026-03");
    expect(statementOf(terms(10, { after: 10 }), "2026-03-11")).toBe("2026-04");
    expect(statementOf(terms(10, { after: 10 }, "next"), "2026-03-10")).toBe("2026-04");
    expect(statementOf(terms(10, { after: 10 }, "next"), "2026-03-09")).toBe("2026-03");
  });
  it("closes on the last day of a month that is too short", () => {
    expect(statementOf(terms(31, { after: 10 }), "2026-02-28")).toBe("2026-02");
    expect(statementOf(terms(31, { after: 10 }), "2026-03-01")).toBe("2026-03");
    expect(statementOf(terms(30, { after: 10 }), "2026-03-31")).toBe("2026-04");
    expect(statementOf(terms(29, { after: 10 }), "2028-02-29")).toBe("2028-02");
    expect(statementOf(terms(31, { after: 10 }, "next"), "2026-02-28")).toBe("2026-03");
  });
  it("finds the due day in the same or the next month", () => {
    expect(dueDay(terms(5, { day: 15 }), "2026-03-05")).toBe("2026-03-15");
    expect(dueDay(terms(25, { day: 5 }), "2026-12-25")).toBe("2027-01-05");
    expect(dueDay(terms(31, { day: 30 }), "2026-02-28")).toBe("2026-03-30");
    expect(dueDay(terms(15, { day: 15 }), "2026-03-15")).toBe("2026-04-15");
    expect(dueDay(terms(28, { after: 10 }), "2026-02-28")).toBe("2026-03-10");
  });
  it("has no gaps between periods, whatever the day", () => {
    for (const day of [1, 28, 29, 30, 31]) for (const cutoff of ["this", "next"]) {
      const s = newStore();
      card(s, { statementDay: day, cutoff });
      buy(s, "2025-01-05", 100);
      const all = [at(s, "2026-12-31").open, ...at(s, "2026-12-31").history];
      for (let i = 1; i < all.length; i++) expect(new Date(all[i - 1].from).getTime() - new Date(all[i].to).getTime()).toBe(86_400_000);
    }
  });
});

describe("a card", () => {
  it("separates the closed statement from spending since", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    buy(s, "2026-03-10", 5_000);
    buy(s, "2026-03-11", 2_000);
    const c = at(s, "2026-03-15");
    expect(c.last).toMatchObject({ month: "2026-03", close: "2026-03-10", due: "2026-03-20", amount: 15_000, minimum: 3_000, left: 15_000, state: "due" });
    expect(c.open).toMatchObject({ spent: 2_000, from: "2026-03-11", to: "2026-04-10" });
    expect(c).toMatchObject({ debt: 17_000, available: 83_000, used: 0.17 });
  });
  it("goes from due to partly paid to paid", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    expect(at(s, "2026-03-10").last?.state).toBeUndefined(); // still running
    expect(at(s, "2026-03-20").last?.state).toBe("due");
    expect(at(s, "2026-03-21").last?.state).toBe("overdue");
    pay(s, "2026-03-15", 1_000);
    expect(at(s, "2026-03-16").last).toMatchObject({ state: "partly", left: 9_000, paid: 1_000 });
    expect(at(s, "2026-03-21").last?.state).toBe("overdue"); // the minimum is 2000
    pay(s, "2026-03-18", 1_000);
    expect(at(s, "2026-03-21").last?.state).toBe("carried");
    pay(s, "2026-03-25", 8_000);
    expect(at(s, "2026-03-25").last).toMatchObject({ state: "paid", left: 0 });
  });
  it("carries what isn't paid into the next statement", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    pay(s, "2026-03-20", 4_000);
    buy(s, "2026-04-02", 1_000);
    const c = at(s, "2026-04-12");
    expect(c.last).toMatchObject({ amount: 7_000, spent: 1_000 });
    expect(c.history[1]).toMatchObject({ amount: 10_000, paid: 4_000, state: "carried" });
  });
  it("handles paying too much, and then buying again", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    pay(s, "2026-03-12", 12_000);
    let c = at(s, "2026-03-12");
    expect(c).toMatchObject({ debt: -2_000, available: 102_000, used: 0 });
    expect(c.last).toMatchObject({ state: "paid", left: 0 });
    c = at(s, "2026-04-15");
    expect(c.last).toMatchObject({ amount: -2_000, minimum: 0, state: "none" });
    buy(s, "2026-04-20", 5_000);
    expect(at(s, "2026-05-15").last).toMatchObject({ amount: 3_000, state: "due" });
  });
  it("takes refunds off the period they are in", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    buy(s, "2026-03-12", 4_000, { type: "refund" });
    const c = at(s, "2026-03-15");
    expect(c.last).toMatchObject({ amount: 10_000, left: 10_000 }); // the bank still wants all of it
    expect(c.open.spent).toBe(-4_000);
    expect(c.debt).toBe(6_000);
  });
  it("spreads instalments over statements", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-01-05", 10_000, { parts: 3 });
    const jan = at(s, "2026-01-06");
    expect(jan.debt).toBe(10_000); // all of it takes up the limit
    expect(jan.open.spent).toBe(3_334);
    expect([...jan.later].map(([m, x]) => [m, x[0].value, x[0].part])).toEqual([["2026-02", 3_333, 2], ["2026-03", 3_333, 3]]);
    pay(s, "2026-01-15", 3_334);
    const feb = at(s, "2026-02-11");
    expect(feb.last).toMatchObject({ amount: 3_333 });
    expect(feb.laterTotal).toBe(0);
    expect(feb.debt).toBe(6_666);
  });
  it("keeps instalments in the right month from the 31st on", () => {
    const s = newStore();
    card(s, { statementDay: 31 });
    buy(s, "2026-01-31", 9_000, { parts: 3 });
    expect(at(s, "2026-04-05").history.map((h) => [h.month, h.spent])).toEqual([["2026-03", 3_000], ["2026-02", 3_000], ["2026-01", 3_000]]);
  });
  it("starts with the debt that was there already", () => {
    const s = newStore();
    card(s, { opening: { amount: -20_000, date: "2026-03-02" } });
    expect(at(s, "2026-03-12").last).toMatchObject({ amount: 20_000, spent: 20_000 });
    expect(at(s, "2026-03-12").history).toHaveLength(1);
  });
  it("ignores what is dated in the future", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-20", 10_000);
    expect(at(s, "2026-03-15").debt).toBe(0);
  });
  it("lists what is due, late ones first", () => {
    const s = newStore();
    card(s);
    buy(s, "2026-03-01", 10_000);
    buy(s, "2026-03-15", 500);
    expect(upcoming(s.book, "2026-03-25").map((u) => [u.what, u.day, u.value])).toEqual([["due", "2026-03-20", 10_000], ["close", "2026-04-10", 10_500]]);
  });
  it("always adds up: debt is the statements plus instalments, and the opposite of the balance", () => {
    const next = random(7);
    for (let run = 0; run < 60; run++) {
      const s = newStore();
      card(s, { statementDay: 1 + Math.floor(next() * 31), cutoff: next() < 0.5 ? "this" : "next", opening: { amount: -Math.floor(next() * 9999), date: "2025-02-03" } });
      const day = () => `2025-${String(1 + Math.floor(next() * 12)).padStart(2, "0")}-${String(1 + Math.floor(next() * 28)).padStart(2, "0")}`;
      for (let i = 0; i < 25; i++) {
        const amount = 1 + Math.floor(next() * 9999);
        const kind = next();
        if (kind < 0.3) pay(s, day(), amount);
        else if (kind < 0.4) buy(s, day(), amount, { type: "refund" });
        else if (kind < 0.6) buy(s, day(), amount, { parts: 2 + Math.floor(next() * 11) });
        else buy(s, day(), amount);
      }
      for (const now of ["2025-06-30", "2025-12-31", "2027-02-28"]) {
        const c = at(s, now);
        expect(c.debt).toBe(-s.book.balance("acc:card", now) || 0);
        expect(c.available + c.debt).toBe(c.limit);
        if (c.last) expect(c.last.amount - c.last.paid + c.open.spent + c.laterTotal).toBe(c.debt);
      }
    }
  });
});
