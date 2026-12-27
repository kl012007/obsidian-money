import { Book, readBook } from "./book";
import { AUTO, Change, Json, Records, Stamp } from "./records";
import { readChange } from "./schema";

type Fields = { [field: string]: Json | undefined };
export interface Edit {
  id: string;
  set: Fields;
}
/** Where changes came from: a person here, the data files, or another device. */
export type Origin = "here" | "file" | string;

/** What a field means that was never set, to be able to undo setting it. */
const UNSET: { [field: string]: Json } = { del: false, archived: false, carry: false, end: "", linked: "", category: "", payee: "", note: "", tags: [], last4: "", spread: false, remind: 5, cutoff: "this", amount: null };

const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
export const newKey = (length = 12): string => Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => letters[b % 36]).join("");

/** What couldn't be read back later must not get in. If this fails, there is a bug, and saying so is better than losing data. */
function checked(change: Change): Change {
  if (!readChange(change)) throw new Error(`This can't be saved: ${JSON.stringify(change).slice(0, 300)}`);
  return change;
}

/** All data, in memory. Files and other devices listen to it, and it never waits for them. */
export class Store {
  readonly records = new Records();
  private listeners = new Set<(changes: Change[], origin: Origin) => void>();
  private cached: Book | null = null;
  version = 0;

  constructor(readonly device: string) {}

  /** What the records mean: accounts, transactions and so on. Worked out once after each change. */
  get book(): Book {
    return (this.cached ??= readBook(this.records));
  }

  onChange(run: (changes: Change[], origin: Origin) => void): () => void {
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  }

  merge(changes: readonly Change[], origin: Origin): Change[] {
    const news = this.records.merge(changes);
    if (news.length) this.tell(news, origin);
    return news;
  }

  /** Something that a person did here. Returns what takes it back. */
  edit(edits: readonly Edit[]): () => void {
    const before: Edit[] = [];
    const changes: Change[] = [];
    const s: Stamp = [this.records.count + 1, this.device];
    for (const { id, set } of edits) {
      const old: Fields = {};
      const next: Change["set"] = {};
      const isNew = !this.records.all.has(id);
      for (const [field, value] of Object.entries(set)) {
        if (value === undefined) continue;
        const was = this.records.get(id, field);
        if (JSON.stringify(was) === JSON.stringify(value)) continue;
        next[field] = value;
        if (was !== undefined) old[field] = was;
        else if (Object.hasOwn(UNSET, field)) old[field] = UNSET[field];
      }
      if (!Object.keys(next).length) continue;
      changes.push(checked({ id, s, set: next }));
      before.push({ id, set: isNew ? { del: true } : old });
    }
    this.merge(changes, "here");
    return () => void this.edit(before);
  }

  /**
   * Something that the app itself made, the same way on every device, such as this month's rent. If a person changes or
   * deletes it anywhere, that wins, even if another device makes it again later.
   */
  make(changes: readonly { id: string; set: Change["set"]; from?: number }[]): Change[] {
    return this.merge(changes.map(({ id, set, from = 0 }) => checked({ id, set, s: [AUTO, `a${String(from).padStart(14, "0")}`] })), "here");
  }

  private tell(changes: Change[], origin: Origin): void {
    this.cached = null;
    this.version++;
    for (const run of this.listeners) run(changes, origin);
  }
}
