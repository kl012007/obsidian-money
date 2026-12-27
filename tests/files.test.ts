import { describe, expect, it, vi } from "vitest";
import { Files } from "../src/files";
import { Store } from "../src/store";
import { MemoryDisk } from "./disk";
import { account, random, tx } from "./helpers";

async function open(disk: MemoryDisk, device: string, now = "2026-03-15T10:00:00Z") {
  const store = new Store(device);
  const files = new Files(disk, "Money", store, undefined, () => new Date(now));
  await files.load();
  store.onChange((changes, origin) => origin !== "file" && files.save(changes));
  return { store, files };
}
const digest = (s: Store) => s.records.digest();
const A = "Money/2026-03 aaa.jsonl";

describe("data files", () => {
  it("bring everything back after a restart", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    const id = tx(a.store, "2026-03-01", { amount: 500 });
    a.store.edit([{ id, set: { payee: "Şükrü \"x\"\n" } }]);
    await a.files.flush();
    const again = await open(disk, "aaa");
    expect(digest(again.store)).toEqual(digest(a.store));
    expect(again.files.problems).toEqual([]);
    expect(again.store.records.count).toBe(a.store.records.count);
    expect(disk.files.get(A)!.split("\n")[0]).toBe('{"kese":1,"device":"aaa"}');
  });
  it("are one per device and month", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    const b = await open(disk, "bbb", "2026-04-02T10:00:00Z");
    account(a.store, "one");
    account(b.store, "two");
    await Promise.all([a.files.flush(), b.files.flush()]);
    expect([...disk.files.keys()]).toEqual([A, "Money/2026-04 bbb.jsonl"]);
    await Promise.all([a.files.refresh(), b.files.refresh()]);
    expect(digest(a.store)).toEqual(digest(b.store));
    expect(a.store.book.accounts.size).toBe(2);
    expect(disk.writes.filter((p) => p.includes("aaa")).length).toBe(2); // what came from the other file isn't written again
  });
  it("lose nothing but the last line if the app stops while writing, and that file stays as it is", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    await a.files.flush();
    const whole = disk.files.get(A)!;
    disk.files.set(A, `${whole}{"at":"2026-03-15T10:00:00.000Z","id":"tx:1","s":[9,"a`);
    const broken = disk.files.get(A);
    const b = await open(disk, "aaa");
    expect(digest(b.store)).toEqual(digest(a.store));
    expect(b.files.problems).toMatchObject([{ file: A, what: "lines", lines: [3] }]);
    tx(b.store, "2026-03-02", {});
    await b.files.flush();
    expect(disk.files.get(A)).toBe(broken);
    expect(disk.files.has("Money/2026-03 aaa 2.jsonl")).toBe(true);
    expect(digest((await open(disk, "aaa")).store)).toEqual(digest(b.store));
  });
  it("never touch a file that can't be read, and say so", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    await a.files.flush();
    const before = disk.files.get(A);
    disk.unreadable.add(A);
    const b = await open(disk, "aaa");
    expect(b.files.problems).toMatchObject([{ file: A, what: "unreadable" }]);
    account(b.store, "new");
    await b.files.flush();
    expect(disk.files.get(A)).toBe(before);
    disk.unreadable.clear();
    const c = await open(disk, "aaa");
    expect(c.store.book.accounts.size).toBe(2);
  });
  it("keep the readable lines of a damaged file", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    for (let i = 0; i < 10; i++) account(a.store, `a${i}`);
    await a.files.flush();
    const lines = disk.files.get(A)!.split("\n");
    lines[3] = "\u0000\u0000\u0000";
    lines[5] = lines[5].replace('"kind":"bank"', '"kind":"evil"');
    disk.files.set(A, lines.join("\n"));
    const b = await open(disk, "aaa");
    expect(b.store.book.accounts.size).toBe(8);
    expect(b.files.problems[0].lines).toEqual([4, 6]);
  });
  it("save again after the disk was full", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    await a.files.flush();
    disk.breakAfter = 20;
    account(a.store, "more");
    await a.files.flush();
    expect(a.files.unsaved).toBe(1);
    expect(a.files.problems).toMatchObject([{ what: "write" }]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(a.files.unsaved).toBe(0);
    expect(a.files.problems).toEqual([]);
    vi.useRealTimers();
    log.mockRestore();
    expect(digest((await open(disk, "aaa")).store)).toEqual(digest(a.store));
  });
  it("write again what another program removed, but not if everything was deleted", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    await a.files.flush();
    const early = disk.files.get(A)!;
    account(a.store, "cash");
    await a.files.flush();
    disk.files.set(A, early); // a sync tool put an old version back
    await a.files.refresh();
    await a.files.flush();
    expect(digest((await open(disk, "aaa")).store)).toEqual(digest(a.store));

    disk.files.clear();
    await a.files.refresh();
    expect(a.files.problems).toMatchObject([{ what: "gone" }]);
    account(a.store, "later");
    await a.files.flush();
    expect(disk.files.size).toBe(0);
    await a.files.restore();
    expect(digest((await open(disk, "aaa")).store)).toEqual(digest(a.store));
  });
  it("read copies that sync tools make of a file", async () => {
    const disk = new MemoryDisk();
    const a = await open(disk, "aaa");
    account(a.store, "bank");
    await a.files.flush();
    disk.files.set("Money/2026-03 aaa.sync-conflict-2026.jsonl", disk.files.get(A)!.replaceAll("acc:bank", "acc:other"));
    expect((await open(disk, "aaa")).store.book.accounts.size).toBe(2);
  });
  it("don't write to files of a newer version", async () => {
    const disk = new MemoryDisk();
    disk.folders.add("Money");
    disk.files.set(A, '{"kese":2,"device":"aaa"}\n');
    const a = await open(disk, "aaa");
    expect(a.files.problems).toMatchObject([{ what: "newer" }]);
    account(a.store, "bank");
    await a.files.flush();
    expect(disk.files.get(A)).toBe('{"kese":2,"device":"aaa"}\n');
  });
  it("are complete wherever writing was cut off", async () => {
    const next = random(11);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let run = 0; run < 40; run++) {
      const disk = new MemoryDisk();
      let a = await open(disk, "aaa");
      for (let i = 0; i < 12; i++) {
        account(a.store, `a${Math.floor(next() * 5)}`, { name: `n${i}` });
        if (next() < 0.3) disk.breakAfter = Math.floor(next() * 120);
        await a.files.flush();
        const saved = a.files.unsaved === 0;
        const before = digest(a.store);
        if (next() < 0.4) {
          a.files.halted = true; // nothing more gets written, as when the app is killed
          await a.files.stop();
          a = await open(disk, "aaa");
          if (saved) expect(digest(a.store)).toEqual(before);
        }
      }
      void a.files.stop();
    }
    log.mockRestore();
  });
});
