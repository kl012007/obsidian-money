import type { Json } from "../src/records";
import type { Sum } from "../src/schema";
import { Store } from "../src/store";

let next = 0;
export const newStore = (device = `dev${next++}`): Store => {
  const store = new Store(device);
  store.edit([{ id: "set:main", set: { currency: "TRY" } }]);
  return store;
};
export function account(store: Store, key: string, set: Record<string, Json> = {}): string {
  const id = `acc:${key}`;
  store.edit([{ id, set: { name: key, kind: "bank", currency: "TRY", opening: { amount: 0, date: "2025-01-01" }, ...set } }]);
  return id;
}
export function category(store: Store, key: string, group = "", kind = "expense", more: Record<string, Json> = {}): string {
  const id = `cat:${key.toLowerCase()}`;
  store.edit([{ id, set: { name: key, kind, group, ...more } }]);
  return id;
}
let count = 0;
export function tx(store: Store, date: string, sum: Partial<Sum>, more: Record<string, Json> = {}): string {
  const id = `tx:t${count++}`;
  store.edit([{ id, set: { sum: { type: "expense", amount: 100, currency: "TRY", account: "acc:bank", ...sum } as unknown as Json, date, category: "", ...more } }]);
  return id;
}
/** The same numbers on every run. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Two stores with the same digest have the same data. */
export const digest = (store: Store): string[] => [...store.records.all.values()].map((r) => `${r.id} ${r.hash}`).sort();
