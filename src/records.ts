/**
 * How the data stays the same on every device.
 *
 * Everything is a record with an id and fields. Each field remembers the stamp of the change that set it: a counter and
 * the device that made the change. Merging keeps, for each field, the value with the higher stamp. The order in which
 * changes arrive, and how often, makes no difference, so any two copies can always be merged and end up the same.
 *
 * The counter is not a clock. It is one more than the highest counter the device has seen (a Lamport clock), so a change
 * that was made knowing another one always wins, whatever time the devices think it is.
 */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Stamp = [count: number, device: string];

/** Some fields of a record that were set together. This is also what a line in a data file and a message contain. */
export interface Change {
  id: string;
  s: Stamp;
  set: { [field: string]: Json };
}

interface Cell {
  v: Json;
  s: Stamp;
}

export interface Rec {
  readonly id: string;
  readonly cells: Map<string, Cell>;
  /** Of everything in it, stamps included. Equal on two devices only if the record is. */
  hash: string;
}

/** Changes that this app makes by itself have the counter 0, so what a person did always wins over them. */
export const AUTO = 0;
export const MAX_COUNT = 2 ** 45;
export const BUCKETS = 256;

export const compareStamps = (a: Stamp, b: Stamp): number => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);

/** The same text for the same value, whatever order its keys are in. */
export function canonical(x: Json): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join()}]`;
  if (x && typeof x === "object") return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join()}}`;
  return JSON.stringify(x);
}

/** cyrb53, as two halves of 32 bits. To notice differences, not to protect against forgery. */
export function hashText(text: string): [number, number] {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a >>> 0, b >>> 0];
}
export const short = ([a, b]: [number, number]): string => a.toString(36).padStart(7, "0") + b.toString(36).padStart(7, "0");
const long = (h: string): [number, number] => [parseInt(h.slice(0, 7), 36), parseInt(h.slice(7), 36)];

export const bucketOf = (id: string): number => hashText(id)[0] % BUCKETS;

export class Records {
  readonly all = new Map<string, Rec>();
  /** The highest counter seen so far. */
  count = 0;
  private sums = new Uint32Array(BUCKETS * 2);
  private buckets: Set<string>[] = Array.from({ length: BUCKETS }, () => new Set());

  get(id: string, field: string): Json | undefined {
    return this.all.get(id)?.cells.get(field)?.v;
  }

  /** Takes in changes from anywhere. Returns the parts that were news. */
  merge(changes: readonly Change[]): Change[] {
    const news: Change[] = [];
    const touched = new Set<Rec>();
    for (const { id, s, set } of changes) {
      let rec = this.all.get(id);
      if (!rec) {
        rec = { id, cells: new Map(), hash: "" };
        this.all.set(id, rec);
        this.buckets[bucketOf(id)].add(id);
      }
      const taken: [string, Json][] = [];
      for (const [field, v] of Object.entries(set)) {
        const old = rec.cells.get(field);
        const order = old ? compareStamps(s, old.s) : 1;
        // The same stamp with two values can only come from a device that lost its data. Any fixed rule will do.
        if (order < 0 || (order === 0 && canonical(v) <= canonical(old!.v))) continue;
        rec.cells.set(field, { v, s });
        taken.push([field, v]);
      }
      this.count = Math.max(this.count, s[0]);
      if (!taken.length) continue;
      touched.add(rec);
      news.push({ id, s, set: Object.fromEntries(taken) });
    }
    for (const rec of touched) this.rehash(rec);
    return news;
  }

  private rehash(rec: Rec): void {
    const text = [...rec.cells].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, { v, s }]) => `${f} ${s[0]} ${s[1]} ${canonical(v)}`);
    const at = bucketOf(rec.id) * 2;
    const flip = (h: string) => {
      const [a, b] = long(h);
      this.sums[at] ^= a;
      this.sums[at + 1] ^= b;
    };
    if (rec.hash) flip(rec.hash);
    rec.hash = short(hashText(`${rec.id}\n${text.join("\n")}`));
    flip(rec.hash);
  }

  /** One checksum for each of 256 groups of records. Two devices with the same list have the same data. */
  digest(): string[] {
    return Array.from({ length: BUCKETS }, (_, i) => (this.buckets[i].size ? short([this.sums[i * 2], this.sums[i * 2 + 1]]) : ""));
  }
  inBucket(n: number): string[] {
    return [...this.buckets[n]];
  }

  /** A whole record, as the changes that made it what it is. */
  changesOf(id: string): Change[] {
    const by = new Map<string, Change>();
    for (const [field, { v, s }] of this.all.get(id)?.cells ?? []) {
      const key = s.join();
      if (!by.has(key)) by.set(key, { id, s, set: {} });
      by.get(key)!.set[field] = v;
    }
    return [...by.values()];
  }
}
