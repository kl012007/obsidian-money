import { describe, expect, it } from "vitest";
import { addDue, daysOf, nextDay } from "../src/recurring";
import type { Json } from "../src/records";
import type { Store } from "../src/store";
import { account, newStore } from "./helpers";

const rule = (s: Store, set: Record<string, Json> = {}) =>
  s.edit([{ id: "rule:rent", set: { sum: { type: "expense", amount: 500, currency: "TRY", account: "acc:bank" }, category: "", payee: "Landlord", note: "", tags: [], every: "month", step: 1, start: "2026-01-31", end: "", since: "2026-01-31", ...set } }]);
const both = (a: Store, b: Store) => {
  a.merge([...b.records.all.keys()].flatMap((id) => b.records.changesOf(id)), "b");
  b.merge([...a.records.all.keys()].flatMap((id) => a.records.changesOf(id)), "a");
  expect(a.records.digest()).toEqual(b.records.digest());
};

describe("repeating", () => {
  it("comes back to the 31st after short months", () => {
    const r = { every: "month", step: 1, start: "2026-01-31", end: "", since: "2026-01-31" } as const;
    expect(daysOf(r, "2026-05-01")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(daysOf({ ...r, every: "year", start: "2024-02-29", since: "2024-02-29" }, "2028-03-01")).toEqual(["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
    expect(daysOf({ ...r, every: "week", step: 2, end: "2026-03-01" }, "2027-01-01")).toEqual(["2026-01-31", "2026-02-14", "2026-02-28"]);
    expect(nextDay(r, "2026-02-28")).toBe("2026-03-31");
    expect(nextDay({ ...r, end: "2026-02-01" }, "2026-02-01")).toBeNull();
  });
  it("adds each time once, and not again after it was deleted", () => {
    const s = newStore();
    account(s, "bank");
    rule(s);
    expect(addDue(s, "2026-03-31")).toHaveLength(3);
    expect(addDue(s, "2026-03-31")).toHaveLength(0);
    s.edit([{ id: "tx:r-rent-20260228", set: { del: true } }]);
    expect(addDue(s, "2026-03-31")).toHaveLength(0);
    expect(s.book.txs.map((t) => t.date)).toEqual(["2026-03-31", "2026-01-31"]);
  });
  it("is the same thing on two devices, and what a person changed wins", () => {
    const [a, b] = [newStore(), newStore()];
    account(a, "bank");
    rule(a);
    both(a, b);
    addDue(b, "2026-01-31");
    b.edit([{ id: "tx:r-rent-20260131", set: { payee: "Changed" } }]);
    for (let i = 0; i < 50; i++) a.edit([{ id: "acc:bank", set: { name: `n${i}` } }]); // far ahead
    addDue(a, "2026-02-28");
    both(a, b);
    expect(a.book.txs).toHaveLength(2);
    expect(a.book.txById.get("tx:r-rent-20260131")?.payee).toBe("Changed");
  });
  it("drops what a device that was away added after the end", () => {
    const [a, b] = [newStore(), newStore()];
    account(a, "bank");
    rule(a);
    both(a, b);
    addDue(a, "2026-02-01");
    a.edit([{ id: "rule:rent", set: { end: "2026-02-01", del: true } }]);
    addDue(b, "2026-04-30");
    both(a, b);
    expect(a.book.txs.map((t) => t.date)).toEqual(["2026-01-31"]);
  });
});
