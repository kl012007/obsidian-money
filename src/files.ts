import { Change, Stamp } from "./records";
import { readChange } from "./schema";
import type { Store } from "./store";

/** The part of Obsidian's file access that is needed. */
export interface Disk {
  exists(path: string): Promise<boolean>;
  list(folder: string): Promise<{ files: string[] }>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  append(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

export interface Problem {
  file: string;
  /** unreadable: the file itself. lines: some lines in it. newer: written by a later version. gone: all files were deleted. */
  what: "unreadable" | "lines" | "newer" | "gone" | "write";
  lines?: number[];
  message?: string;
}

const FORMAT = 1;
const RETRY = 15_000;

/**
 * Keeps the data in text files, one change per line. Each device only ever adds lines to files of its own, one for each
 * month, so two devices never write the same file and a sync tool has nothing to merge. Files are never rewritten.
 * A file that can't be read completely is left exactly as it is, and the device goes on in a new one.
 */
export class Files {
  problems: Problem[] = [];
  /** Changes that aren't on the disk yet. */
  unsaved = 0;
  private queue: Change[] = [];
  private busy: Promise<void> | null = null;
  /** The file being written to, and how many lines this device put there. */
  private current: { path: string; month: string; lines: number } | null = null;
  private damaged = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** Folders where all files disappeared while the app was open. Nothing is written until someone decides. */
  halted = false;

  constructor(private disk: Disk, public folder: string, private store: Store, private onState: () => void = () => {}, private now = () => new Date()) {}

  private month = () => this.now().toISOString().slice(0, 7);
  private name = (month: string, n: number) => `${this.folder}/${month} ${this.store.device}${n > 1 ? ` ${n}` : ""}.jsonl`;

  private async paths(): Promise<string[]> {
    if (!(await this.disk.exists(this.folder))) return [];
    return (await this.disk.list(this.folder)).files.filter((p) => p.endsWith(".jsonl")).sort();
  }

  /** Reads everything there is. Whatever can't be read is listed in `problems`. */
  async load(): Promise<void> {
    this.problems = [];
    this.damaged.clear();
    for (const path of await this.paths()) this.store.merge(await this.readFile(path), "file");
    this.onState();
  }

  private async readFile(path: string): Promise<Change[]> {
    this.problems = this.problems.filter((p) => p.file !== path);
    const wrong = (p: Omit<Problem, "file">) => {
      this.problems.push({ file: path, ...p });
      this.damaged.add(path);
    };
    let text: string;
    try {
      text = await this.disk.read(path);
    } catch (e) {
      wrong({ what: "unreadable", message: (e as Error).message });
      return [];
    }
    const changes: Change[] = [];
    const bad: number[] = [];
    let newer = false;
    text.split("\n").forEach((line, i) => {
      if (!line.trim()) return;
      let x: unknown;
      try {
        x = JSON.parse(line.replace(/^\ufeff/, ""));
      } catch {
        return void bad.push(i + 1);
      }
      const format = (x as { kese?: unknown } | null)?.kese;
      if (format !== undefined) return void (newer ||= typeof format !== "number" || format > FORMAT);
      const change = readChange(x);
      if (change) changes.push(change);
      else bad.push(i + 1);
    });
    if (newer) wrong({ what: "newer" });
    if (bad.length) wrong({ what: "lines", lines: bad });
    return changes;
  }

  /** Puts changes on the disk, soon. Safe to call at any time. */
  save(changes: readonly Change[]): void {
    this.queue.push(...changes);
    this.unsaved = this.queue.length;
    void this.flush();
  }

  /** Resolves when everything so far was written, or couldn't be. */
  flush(): Promise<void> {
    return (this.busy ??= this.run().finally(() => (this.busy = null)));
  }

  private async run(): Promise<void> {
    clearTimeout(this.timer);
    await Promise.resolve(); // what happens at once goes in one piece
    while (this.queue.length && !this.halted) {
      const batch = this.queue.slice(0, 500);
      try {
        const at = this.now().toISOString();
        await this.append(batch.map(({ id, s, set }) => JSON.stringify({ at, id, s, set })));
      } catch (e) {
        console.error("Kese: could not save", e);
        this.problems = [...this.problems.filter((p) => p.what !== "write"), { file: this.current?.path ?? this.folder, what: "write", message: (e as Error).message }];
        // Part of it may have been written, so the next try goes to another file.
        if (this.current) this.damaged.add(this.current.path);
        this.current = null;
        if (!this.stopped) this.timer = setTimeout(() => void this.flush(), RETRY);
        return this.onState();
      }
      this.queue.splice(0, batch.length);
      this.unsaved = this.queue.length;
      this.problems = this.problems.filter((p) => p.what !== "write");
    }
    this.onState();
  }

  private async append(lines: string[]): Promise<void> {
    const month = this.month();
    if (this.current?.month !== month || !(await this.disk.exists(this.current.path))) this.current = await this.open(month);
    const { current } = this;
    await this.disk.append(current.path, lines.map((l) => `${l}\n`).join(""));
    current.lines += lines.length;
  }

  private async open(month: string): Promise<NonNullable<Files["current"]>> {
    for (let n = 1; ; n++) {
      const path = this.name(month, n);
      if (!(await this.disk.exists(path))) {
        await this.makeFolder();
        await this.disk.write(path, `${JSON.stringify({ kese: FORMAT, device: this.store.device })}\n`);
        return { path, month, lines: 0 };
      }
      if (this.damaged.has(path)) continue;
      // It ends in half a line if the app was stopped while writing. Reading it finds that out.
      const text = await this.disk.read(path).catch(() => null);
      if (text === null || (text && !text.endsWith("\n"))) this.damaged.add(path);
      else return { path, month, lines: text.split("\n").length - 2 };
    }
  }

  private async makeFolder(): Promise<void> {
    let path = "";
    for (const part of this.folder.split("/")) {
      path = path ? `${path}/${part}` : part;
      if (!(await this.disk.exists(path))) await this.disk.mkdir(path).catch(async (e) => {
        if (!(await this.disk.exists(path))) throw e;
      });
    }
  }

  /** Files changed that this device didn't change: a sync tool brought news, or something was deleted. */
  async refresh(): Promise<void> {
    if (this.stopped) return;
    await this.flush();
    const paths = await this.paths();
    if (!paths.length && this.store.records.all.size) {
      this.halted = true;
      this.problems = [{ file: this.folder, what: "gone" }];
      return this.onState();
    }
    this.halted = false;
    this.problems = this.problems.filter((p) => p.what === "write");
    const seen = new Map<string, Set<string>>();
    for (const path of paths) {
      const changes = await this.readFile(path);
      this.store.merge(changes, "file");
      for (const c of changes) {
        const key = `${c.id} ${c.s.join()}`;
        if (!seen.has(key)) seen.set(key, new Set());
        for (const field of Object.keys(c.set)) seen.get(key)!.add(field);
      }
    }
    // Whatever is known here but no longer in any file is written again.
    const missing: Change[] = [];
    for (const id of this.store.records.all.keys()) {
      for (const c of this.store.records.changesOf(id)) {
        const has = seen.get(`${id} ${c.s.join()}`);
        const set = Object.fromEntries(Object.entries(c.set).filter(([field]) => !has?.has(field)));
        if (Object.keys(set).length) missing.push({ id, s: c.s as Stamp, set });
      }
    }
    const waiting = new Set(this.queue.map((c) => `${c.id} ${c.s.join()}`));
    this.save(missing.filter((c) => !waiting.has(`${c.id} ${c.s.join()}`)));
    this.onState();
  }

  /** After all files were deleted: write what is still in memory again. */
  async restore(): Promise<void> {
    this.halted = false;
    this.problems = [];
    this.current = null;
    this.queue = [...this.store.records.all.keys()].flatMap((id) => this.store.records.changesOf(id));
    this.unsaved = this.queue.length;
    await this.flush();
  }

  /** The path is one of these files, or the folder. */
  concerns = (path: string): boolean => path === this.folder || (path.startsWith(`${this.folder}/`) && path.endsWith(".jsonl"));

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.flush();
  }
}
