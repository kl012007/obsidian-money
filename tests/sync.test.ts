import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanLinkSync } from "obsidian-lan-link/src/client";
import { Engine } from "obsidian-lan-link/src/sync/engine";
import type { Change } from "../src/records";
import { readChange } from "../src/schema";
import { Store } from "../src/store";
import { isPeerId, Memory, noMemory, readMemory, Sync } from "../src/sync";
import { addDue } from "../src/recurring";
import { account, digest, random, tx } from "./helpers";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const fingerprint = (n: number) => Array.from({ length: 32 }, () => n.toString(16).toUpperCase().padStart(2, "0")).join(":");
/** What tells about the data, and doesn't just say that Kese is there. */
const isData = (m: any) => m.type === "part" && !String(m.kind).startsWith(":");

/** Devices with the real engine of LAN Link, and connections between them, on which messages can get lost, doubled and mixed up. */
class World {
  devices: Device[] = [];
  private links = new Set<string>();
  lose = 0;
  double = 0;
  shuffle = false;
  sent: { from: string; to: string; data: any }[] = [];
  constructor(private next = random(1)) {}

  add(name: string): Device {
    const d = new Device(this, name, fingerprint(this.devices.length + 1));
    this.devices.push(d);
    return d;
  }
  linked = (a: Device, b: Device) => this.links.has([a.peer, b.peer].sort().join());
  connect(a: Device, b: Device, on = true): void {
    const key = [a.peer, b.peer].sort().join();
    if (on) this.links.add(key);
    else this.links.delete(key);
    for (const d of [a, b]) d.peersChanged();
  }
  post(from: Device, to: string, data: unknown): void {
    const target = this.devices.find((d) => d.peer === to)!;
    if (!target || !this.linked(from, target)) throw new Error("LAN Link is not connected");
    const text = JSON.stringify(data);
    if (new TextEncoder().encode(text).length > 60 * 1024) throw new Error("over 60 KB");
    this.sent.push({ from: from.name, to: target.name, data: JSON.parse(text) });
    const arrive = () => this.linked(from, target) && target.engine?.receive(JSON.parse(text), { id: from.peer, name: from.name });
    // A connection delivers everything in order until it breaks. Data has to get through worse than that, greetings don't.
    const rough = ["part", "got"].includes(this.sent.at(-1)!.data.type);
    const wait = () => 2 + (rough && this.shuffle ? Math.floor(this.next() * 20) : 0);
    if (rough && this.next() < this.lose) return;
    setTimeout(arrive, wait());
    if (rough && this.next() < this.double) setTimeout(arrive, wait());
  }
  /** Lets time pass. */
  run = (seconds: number): Promise<unknown> => vi.advanceTimersByTimeAsync(seconds * 1000);
}
class Device {
  store: Store;
  sync!: Sync;
  memory: Memory = noMemory();
  engine: Engine<Change[]> | null = null;
  /** What LAN Link remembers. */
  saved: string | null = null;
  constructor(private world: World, public name: string, public peer: string, store = new Store(name.toLowerCase())) {
    this.store = store;
    this.boot();
  }
  /** As main.ts does it. */
  private boot(): void {
    this.sync = new Sync(this.store, this.memory, () => this.follow());
    this.sync.link = () => this.engine as LanLinkSync<Change[]> | null;
    this.store.onChange(() => setTimeout(() => this.engine?.touch(), 200));
    this.timer = setInterval(() => this.sync.tick(), 1000);
    this.follow();
  }
  private timer: ReturnType<typeof setInterval> | undefined;
  private follow(): void {
    const on = this.memory.role !== "off";
    if (on === !!this.engine) return;
    if (!on) return this.stop();
    this.engine = new Engine(this.sync.options, { send: (m, to) => this.world.post(this, to, m), load: async () => JSON.parse(this.saved ?? "null"), save: (m) => void (this.saved = JSON.stringify(m)) });
    this.peersChanged();
  }
  private stop(): void {
    const { engine } = this;
    this.engine = null;
    engine?.close();
  }
  /** Closes the app and opens it again, with only what was saved. */
  restart(): void {
    this.stop();
    clearInterval(this.timer);
    const changes = [...this.store.records.all.keys()].flatMap((id) => this.store.records.changesOf(id));
    this.store = new Store(this.store.device);
    this.store.merge(changes, "file");
    this.memory = readMemory(JSON.parse(JSON.stringify(this.memory)));
    this.boot();
  }
  peersChanged(): void {
    this.engine?.setPeers(this.world.devices.filter((d) => d !== this && this.world.linked(this, d)).map((d) => ({ id: d.peer, name: d.name })));
  }
  /** Chooses a hub, once Kese is there on both. */
  async use(hub: Device): Promise<void> {
    this.sync.setRole("device");
    await this.world.run(1);
    this.sync.chooseHub(hub.peer);
    await this.world.run(1);
  }
}
/** A hub that has let two phones in. */
async function hubAndPhones(world = new World(), phones = ["Ana", "Ben"]) {
  const hub = world.add("Hub");
  hub.sync.setRole("hub");
  const others = phones.map((n) => world.add(n));
  for (const p of others) {
    world.connect(hub, p);
    await p.use(hub);
    hub.sync.approve(p.peer);
    await world.run(3);
  }
  return { world, hub, phones: others };
}
const same = (...devices: Device[]) => devices.forEach((d) => expect(digest(d.store)).toEqual(digest(devices[0].store)));

describe("syncing through the hub", () => {
  it("passes changes on to phones that are never there at the same time", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    account(ana.store, "bank");
    await world.run(2);
    world.connect(hub, ben, false);
    const id = tx(ana.store, "2026-01-01", { amount: 700 });
    await world.run(2);
    world.connect(hub, ana, false);
    world.connect(hub, ben);
    await world.run(2);
    expect(ben.store.book.txById.get(id)?.sum.amount).toBe(700);
    ben.store.edit([{ id, set: { del: true } }]);
    await world.run(2);
    world.connect(hub, ben, false);
    world.connect(hub, ana);
    await world.run(2);
    expect(ana.store.book.txById.has(id)).toBe(false);
    same(hub, ana, ben);
    expect(world.sent.some((m) => m.from !== "Hub" && m.to !== "Hub")).toBe(false);
  });
  it("keeps both changes to different fields, and the later one to the same field", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    account(ana.store, "bank");
    const id = tx(ana.store, "2026-01-01", { amount: 700 });
    await world.run(2);
    for (const p of [ana, ben]) world.connect(hub, p, false);
    ana.store.edit([{ id, set: { note: "from Ana" } }]);
    ben.store.edit([{ id, set: { payee: "from Ben" } }]);
    ben.store.edit([{ id, set: { date: "2026-01-02" } }]);
    ana.store.edit([{ id, set: { date: "2026-01-03" } }]);
    ana.store.edit([{ id, set: { date: "2026-01-04" } }]);
    for (const p of [ben, ana]) world.connect(hub, p);
    await world.run(70);
    expect(hub.store.book.txById.get(id)).toMatchObject({ note: "from Ana", payee: "from Ben", date: "2026-01-04" });
    same(hub, ana, ben);
  });
  it("knows what is still to be sent, also after a restart", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    world.connect(hub, ana, false);
    account(ana.store, "bank");
    tx(ana.store, "2026-01-01", {});
    expect(ana.sync.pending(hub.peer)).toBe(2);
    ana.restart();
    expect(ana.sync.pending(hub.peer)).toBe(2);
    account(hub.store, "other");
    expect(hub.sync.pending(ana.peer)).toBe(1);
    world.connect(hub, ana);
    await world.run(3);
    expect([ana.sync.pending(hub.peer), hub.sync.pending(ana.peer)]).toEqual([0, 0]);
    expect(ana.memory.hub!.last).toBeGreaterThan(0);
    expect(hub.memory.approved[ana.peer].last).toBeGreaterThan(0);
  });
  it("sends thousands of records in pieces that LAN Link accepts", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    account(ana.store, "bank");
    ana.store.edit(Array.from({ length: 6000 }, (_, i) => ({ id: `tx:n${i}`, set: { sum: { type: "expense", amount: i + 1, currency: "TRY", account: "acc:bank" }, date: "2026-01-01", note: "ğüşiöç€".repeat(8) } })));
    await world.run(5);
    expect(hub.store.book.txs).toHaveLength(6000);
    same(hub, ana, ben);
  });
  it("adds repeating entries only once, whoever adds them", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    account(hub.store, "bank");
    hub.store.edit([{ id: "rule:rent", set: { sum: { type: "expense", amount: 5, currency: "TRY", account: "acc:bank" }, category: "", payee: "", note: "", tags: [], every: "month", step: 1, start: "2026-01-01", end: "", since: "2026-01-01" } }]);
    await world.run(2);
    for (const p of [ana, ben]) world.connect(hub, p, false);
    for (const d of [hub, ana, ben]) addDue(d.store, "2026-04-15");
    for (const p of [ana, ben]) world.connect(hub, p);
    await world.run(3);
    same(hub, ana, ben);
    expect(hub.store.book.txs).toHaveLength(4);
  });
});

describe("who gets the data", () => {
  const data = (world: World, to?: string) => world.sent.filter((m) => (!to || m.to === to) && isData(m.data));
  it("nobody, until the hub lets them in", async () => {
    const world = new World();
    const [hub, ana, stranger] = [world.add("Hub"), world.add("Ana"), world.add("Stranger")];
    account(hub.store, "secret");
    account(ana.store, "mine");
    world.connect(hub, ana);
    world.connect(ana, stranger);
    world.connect(hub, stranger);
    await world.run(5);
    expect(world.sent).toEqual([]); // being connected is no reason to say anything at all
    hub.sync.setRole("hub");
    await ana.use(hub);
    await stranger.use(hub);
    await world.run(60);
    expect([...hub.sync.requests.keys()]).toEqual([ana.peer, stranger.peer]);
    expect(hub.sync.requests.get(ana.peer)?.code).toMatch(/^\d{4}$/);
    expect(hub.sync.requests.get(ana.peer)?.code).toBe(ana.sync.code);
    expect(ana.memory.hub?.state).toBe("asking");
    expect(data(world)).toEqual([]);
    expect(JSON.stringify(world.sent)).not.toMatch(/secret|mine/);
    hub.sync.approve(ana.peer);
    await world.run(5);
    same(hub, ana);
    hub.sync.decline(stranger.peer);
    await world.run(60);
    expect(data(world, "Stranger")).toEqual([]);
    expect(stranger.memory.hub?.state).toBe("refused");
    // It stays that way when it is back, until someone asks again there.
    world.connect(hub, stranger, false);
    world.connect(hub, stranger);
    await world.run(10);
    expect([hub.sync.requests.size, stranger.memory.hub?.state]).toEqual([0, "refused"]);
    stranger.sync.askAgain();
    await world.run(1);
    expect(hub.sync.requests.size).toBe(1);
    expect(data(world, "Stranger")).toEqual([]);
  });
  it("not a device that asks without being let in", async () => {
    const world = new World();
    const [hub, bad] = [world.add("Hub"), world.add("Bad")];
    account(hub.store, "secret");
    hub.sync.setRole("hub");
    world.connect(hub, bad);
    // It has the engine too, but does as if it was let in.
    const say = (m: object) => hub.engine!.receive({ v: 1, ...m }, { id: bad.peer, name: "Bad" });
    say({ type: "hello", device: "bad", format: 1, sync: true, auto: true });
    for (const type of ["ask", "digest", "index", "want", "give", "apply", "same", "list"]) say({ type });
    let n = 0;
    for (const [kind, x] of [["digest", { digest: Array(256).fill("") }], ["index", { index: [], gone: [], held: [] }], ["list", { buckets: [...Array(256).keys()] }], ["want", { keys: ["acc:secret"] }], ["give", { units: [["acc:evil", [{ id: "acc:evil", s: [1, "bad"], set: { name: "x" } }]]] }], ["apply", { set: [["acc:evil", null, "", [{ id: "acc:evil", s: [1, "bad"], set: { name: "x" } }], false]], remove: [] }]] as const) {
      say({ type: "part", id: `p${n++}`, kind, part: 1, parts: 1, data: JSON.stringify(x) });
      await world.run(1);
    }
    expect(data(world)).toEqual([]);
    expect(JSON.stringify(world.sent)).not.toContain("secret");
    expect(hub.store.records.all.has("acc:evil")).toBe(false);
    expect(world.sent.filter((m) => m.data.type === "got").every((m) => m.data.refused)).toBe(true);
  });
  it("not another vault on the same phone, and not a removed device", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    await world.run(2);
    // Obsidian opens another vault on the phone.
    world.connect(hub, ana, false);
    const own = [ana.store, ana.memory, ana.saved] as const;
    [ana.store, ana.memory, ana.saved] = [new Store("othervault"), noMemory(), null];
    ana.restart();
    account(hub.store, "secret");
    world.sent.length = 0;
    world.connect(hub, ana);
    await ana.use(hub);
    await world.run(30);
    expect(data(world, "Ana")).toEqual([]);
    expect(hub.sync.requests.get(ana.peer)?.device).toBe("othervault");
    expect(hub.sync.isLive(ana.peer)).toBe(false);
    // And back again: that one is still let in.
    world.connect(hub, ana, false);
    [ana.store, ana.memory, ana.saved] = own;
    ana.restart();
    world.connect(hub, ana);
    await world.run(5);
    same(hub, ana);
    hub.sync.remove(ana.peer);
    world.sent.length = 0;
    account(hub.store, "later");
    await world.run(120);
    expect(data(world, "Ana")).toEqual([]);
    expect(ana.store.book.accounts.has("acc:later")).toBe(false);
    expect(ana.memory.hub?.state).toBe("refused");
  });
  it("not the vault that was let in before, after another one on the same phone took its place", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    const own = [ana.store, ana.memory, ana.saved] as const;
    world.connect(hub, ana, false);
    [ana.store, ana.memory, ana.saved] = [new Store("othervault"), noMemory(), null];
    ana.restart();
    world.connect(hub, ana);
    await ana.use(hub);
    hub.sync.approve(ana.peer);
    await world.run(5);
    expect(hub.sync.isLive(ana.peer)).toBe(true);
    world.connect(hub, ana, false);
    [ana.store, ana.memory, ana.saved] = own;
    ana.restart();
    account(hub.store, "secret");
    world.sent.length = 0;
    world.connect(hub, ana);
    await world.run(30);
    expect(data(world, "Ana")).toEqual([]);
    expect(hub.sync.requests.get(ana.peer)?.device).toBe("ana");
  });
  it("not another vault that is open on the hub's computer", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    world.connect(hub, ana, false);
    hub.store = new Store("elsewhere");
    hub.memory = { ...noMemory(), role: "hub", approved: { [ana.peer]: { device: "ana", name: "Ana", since: 0, last: 0 } } };
    hub.saved = null;
    hub.restart();
    account(ana.store, "mine");
    world.sent.length = 0;
    world.connect(hub, ana);
    await world.run(100);
    expect(ana.memory.hub?.state).toBe("other");
    expect(data(world, "Hub")).toEqual([]);
    expect(hub.store.records.all.size).toBe(0);
    // Until it is chosen on purpose.
    ana.sync.askAgain();
    await world.run(5);
    expect(ana.memory.hub?.state).toBe("linked");
    same(hub, ana);
  });
  it("nobody any more after this device stops, on either side", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    ana.sync.leaveHub();
    await world.run(2);
    expect([Object.keys(hub.memory.approved), hub.sync.isLive(ana.peer)]).toEqual([[ben.peer], false]);
    hub.sync.remove(ben.peer);
    hub.sync.setRole("off");
    world.sent.length = 0;
    account(hub.store, "later");
    account(ana.store, "too");
    await world.run(100);
    expect(data(world)).toEqual([]);
    expect(world.sent.filter((m) => m.from === "Hub")).toEqual([]);
    // Nor when it becomes a hub again.
    hub.sync.setRole("hub");
    await world.run(100);
    expect(data(world)).toEqual([]);
  });
  it("ignores LAN Link's demo device", async () => {
    const world = new World();
    const a = world.add("A");
    expect(isPeerId("demo")).toBe(false);
    a.sync.setRole("device");
    a.engine!.setPeers([{ id: "demo", name: "Demo device" }]);
    await world.run(1);
    expect(a.sync.online).toEqual([]);
    a.sync.chooseHub("demo");
    expect(a.memory.hub).toBeNull();
  });
  it("says so if the chosen device isn't a hub, or Kese isn't open there", async () => {
    const world = new World();
    const [a, b, c] = [world.add("A"), world.add("B"), world.add("C")];
    world.connect(a, b);
    world.connect(a, c);
    b.sync.setRole("device");
    await a.use(b);
    expect(a.memory.hub?.state).toBe("nohub");
    b.sync.setRole("hub");
    await world.run(1);
    expect([a.memory.hub?.state, b.sync.requests.size]).toEqual(["asking", 1]);
    await a.use(c);
    expect(a.sync.silent).toBe(false);
    await world.run(10);
    expect(a.sync.silent).toBe(true);
    c.sync.setRole("hub");
    await world.run(2);
    expect([a.sync.silent, a.memory.hub?.state, c.sync.requests.size, b.sync.requests.size]).toEqual([false, "asking", 1, 0]);
  });
  it("says so if Kese is still the version that synced by itself", async () => {
    const { hub, phones: [ana] } = await hubAndPhones();
    ana.engine!.close();
    hub.engine!.setPeers([]);
    hub.engine!.setPeers([{ id: ana.peer, name: "Ana" }]);
    hub.engine!.isOld(ana.peer); // LAN Link says this when something arrives on the old channel
    expect([hub.sync.isLive(ana.peer), hub.sync.problem(ana.peer)]).toEqual([false, { what: "older" }]);
  });
});

describe("devices that Kese 1.0.0 let in", () => {
  it("don't have to ask again", async () => {
    const world = new World();
    const [hub, ana] = [world.add("Hub"), world.add("Ana")];
    account(hub.store, "bank");
    // As it was saved then, with a number that isn't used any more.
    hub.memory = readMemory({ role: "hub", approved: { [ana.peer]: { device: "ana", name: "Ana", since: 5, last: 7 } }, hub: null, waiting: { [ana.peer]: ["acc:bank"] } });
    ana.memory = readMemory({ role: "device", approved: {}, hub: { peer: hub.peer, device: "hub", name: "Hub", code: "1234", state: "linked", last: 7 }, waiting: {} });
    hub.restart();
    ana.restart();
    expect(hub.sync.pending(ana.peer)).toBe(1);
    world.connect(hub, ana);
    await world.run(3);
    same(hub, ana);
    expect([hub.sync.requests.size, hub.sync.pending(ana.peer), ana.memory.hub?.state]).toEqual([0, 0, "linked"]);
  });
});

describe("what comes in", () => {
  const ok = { id: "tx:a", s: [1, "dev"], set: { payee: "x" } };
  it.each([
    [{ ...ok, id: "tx:<b>" }],
    [{ ...ok, id: "__proto__" }],
    [{ ...ok, s: [-1, "dev"] }],
    [{ ...ok, s: [1.5, "dev"] }],
    [{ ...ok, s: [2 ** 50, "dev"] }],
    [{ ...ok, s: [1, "<img>"] }],
    [{ ...ok, set: {} }],
    [{ ...ok, set: { payee: 5 } }],
    [{ ...ok, set: { payee: "x".repeat(201) } }],
    [{ ...ok, set: { constructor: 1 } }],
    [{ ...ok, set: { date: "2026-02-30" } }],
    [{ ...ok, set: { sum: { type: "expense", amount: 1.5, currency: "TRY", account: "acc:a" } } }],
    [{ ...ok, set: { sum: { type: "expense", amount: -5, currency: "TRY", account: "acc:a" } } }],
    [{ ...ok, set: { sum: { type: "transfer", amount: 5, currency: "TRY", account: "acc:a", to: "acc:a" } } }],
    [{ ...ok, set: { sum: { type: "expense", amount: 5, currency: "TRY", account: "acc:a", extra: 1 } } }],
    [{ id: "cat:a", s: [1, "d"], set: { icon: '"><script>' } }],
    [{ id: "bud:a:2026-13", s: [1, "d"], set: { amount: 5 } }],
    [{ ...ok, set: { later: "x".repeat(2001) } }],
    [{ ...ok, set: JSON.parse('{"__proto__": 1}') }],
    [null],
    ["x"],
    [[]],
  ])("refuses %j", (x) => expect(readChange(x)).toBeNull());

  it("keeps fields that only newer versions know, so that they aren't lost on the way", async () => {
    const { world, hub, phones: [ana, ben] } = await hubAndPhones();
    ana.store.merge([{ id: "tx:a", s: [5, "ana"], set: { mood: { level: 3 } } }, { id: "goal:car", s: [6, "ana"], set: { name: "Car" } }] as Change[], "here");
    await world.run(5);
    same(hub, ana, ben);
    expect(ben.store.records.get("tx:a", "mood")).toEqual({ level: 3 });
  });
  it("doesn't let one bad record stop the others, or argue about it forever", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    ana.store.merge([{ id: "tx:bad", s: [5, "ana"], set: { date: "nonsense" } }] as Change[], "here");
    account(ana.store, "good");
    await world.run(10);
    expect(hub.store.book.accounts.has("acc:good")).toBe(true);
    expect([hub.sync.problem(ana.peer), ana.sync.problem(hub.peer)]).toEqual([{ what: "refused-data", count: 1 }, { what: "refused-data", count: 1 }]);
    world.sent.length = 0;
    await world.run(600);
    expect(world.sent.length).toBeLessThan(20);
  });
  it("doesn't trip over nonsense", async () => {
    const { world, hub, phones: [ana] } = await hubAndPhones();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let n = 0;
    for (const kind of ["digest", "index", "give", "list", "want", "apply", "same", ":bye", ":hub", ":nohub", ":x"]) for (const x of [null, 5, "x", [null], [[1]], {}, [["tx:a"]]]) {
      const inside = { digest: x, index: x, gone: x, held: x, units: x, buckets: x, keys: x, set: x, remove: x, left: x };
      for (const [from, to] of [[ana, hub], [hub, ana]]) if (kind !== ":bye") to.engine!.receive({ v: 1, type: "part", id: `n${n++}`, kind, part: 1, parts: 1, data: JSON.stringify(n % 2 ? x : inside) }, { id: from.peer, name: from.name });
    }
    await world.run(120);
    expect(errors).not.toHaveBeenCalled();
    account(ana.store, "after");
    await world.run(60);
    same(hub, ana);
  });
});

describe("whatever happens on the way", () => {
  it.each(Array.from({ length: 25 }, (_, i) => i))("everyone ends up with the same (run %i)", async (seed) => {
    const next = random(seed + 100);
    const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
    const { world, hub, phones } = await hubAndPhones(new World(next), ["Ana", "Ben", "Cem"]);
    const all = [hub, ...phones];
    world.lose = 0.25;
    world.double = 0.2;
    world.shuffle = true;
    const ids = ["tx:1", "tx:2", "tx:3", "tx:4", "tx:5", "tx:6"];
    const made = new Map<string, Set<string>>();
    account(hub.store, "bank");
    for (let step = 0; step < 60; step++) {
      const d = pick(all);
      const id = pick(ids);
      const what = next();
      if (what < 0.45) {
        const payee = `p${step}`;
        if (!made.has(id)) made.set(id, new Set());
        made.get(id)!.add(payee);
        d.store.edit([{ id, set: { sum: { type: "expense", amount: step + 1, currency: "TRY", account: "acc:bank" }, date: "2026-01-01", payee } }]);
      } else if (what < 0.55) d.store.edit([{ id, set: { del: true } }]);
      else if (what < 0.6) d.store.edit([{ id, set: { del: false } }]);
      else if (what < 0.65) d.store.edit([{ id: "bud:food:2026-01", set: { amount: step, currency: "TRY" } }]);
      else if (what < 0.8) {
        const p = pick(phones);
        world.connect(hub, p, !world.linked(hub, p));
      } else if (what < 0.85) d.restart();
      else await world.run(Math.ceil(next() * 8));
    }
    for (const p of phones) if (!world.linked(hub, p)) world.connect(hub, p);
    world.lose = 0.05;
    await world.run(1500); // still losing far more than a real connection
    same(...all);
    for (const p of phones) expect([p.sync.pending(hub.peer), hub.sync.pending(p.peer)]).toEqual([0, 0]);
    // and what they agree on is something that was entered, not a mixture
    for (const tx of hub.store.book.txs) expect(tx.payee).toBe(`p${tx.sum.amount - 1}`);
  });
});
