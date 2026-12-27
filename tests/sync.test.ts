import { describe, expect, it } from "vitest";
import type { Change } from "../src/records";
import { readChange } from "../src/schema";
import { Store } from "../src/store";
import { isPeerId, Memory, noMemory, readMemory, Sync } from "../src/sync";
import { addDue } from "../src/recurring";
import { account, random, tx } from "./helpers";

const fingerprint = (n: number) => Array.from({ length: 32 }, () => n.toString(16).toUpperCase().padStart(2, "0")).join(":");

/** Devices and the connections between them, on which messages can get lost, doubled and mixed up. */
class World {
  time = 1_000_000;
  devices: Device[] = [];
  private links = new Set<string>();
  private mail: { to: Device; from: Device; text: string }[] = [];
  lose = 0;
  double = 0;
  shuffle = false;
  sent: { from: string; to: string; data: { t: string } }[] = [];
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
    if (!on) this.mail = this.mail.filter((m) => !(m.from === a && m.to === b) && !(m.from === b && m.to === a));
    for (const d of [a, b]) d.peersChanged();
  }
  post(from: Device, to: string, data: unknown): void {
    const target = this.devices.find((d) => d.peer === to)!;
    if (!target || !this.linked(from, target)) throw new Error("LAN Link is not connected");
    const text = JSON.stringify(data);
    if (new TextEncoder().encode(text).length > 60 * 1024) throw new Error("over 60 KB");
    this.sent.push({ from: from.name, to: target.name, data: JSON.parse(text) });
    if (this.next() < this.lose) return;
    this.mail.push({ from, to: target, text });
    if (this.next() < this.double) this.mail.push({ from, to: target, text });
  }
  /** Lets time pass, second by second. */
  run(seconds: number): void {
    for (let s = 0; s < seconds; s++) {
      for (let n = 0; this.mail.length && n < 20_000; n++) {
        const [m] = this.mail.splice(this.shuffle ? Math.floor(this.next() * this.mail.length) : 0, 1);
        m.to.sync.receive(JSON.parse(m.text), { id: m.from.peer, name: m.from.name });
      }
      this.time += 1000;
      for (const d of this.devices) d.sync.tick();
    }
  }
}
class Device {
  store: Store;
  sync: Sync;
  memory: Memory = noMemory();
  constructor(private world: World, public name: string, public peer: string) {
    this.store = new Store(name.toLowerCase());
    this.sync = this.boot();
  }
  private boot(): Sync {
    return new Sync(this.store, this.memory, (data, to) => this.world.post(this, to, data), () => this.name, undefined, () => this.world.time);
  }
  /** Closes the app and opens it again, with only what was saved. */
  restart(): void {
    const changes = [...this.store.records.all.keys()].flatMap((id) => this.store.records.changesOf(id));
    this.store = new Store(this.store.device);
    this.store.merge(changes, "file");
    this.memory = readMemory(JSON.parse(JSON.stringify(this.memory)));
    this.sync = this.boot();
    this.peersChanged();
  }
  peersChanged(): void {
    this.sync?.setPeers(this.world.devices.filter((d) => d !== this && this.world.linked(this, d)).map((d) => ({ id: d.peer, name: d.name })));
  }
  digest = () => this.store.records.digest();
}
/** A hub that has let two phones in. */
function hubAndPhones(world = new World(), phones = ["Ana", "Ben"]) {
  const hub = world.add("Hub");
  hub.sync.setRole("hub");
  const others = phones.map((n) => world.add(n));
  for (const p of others) {
    world.connect(hub, p);
    p.sync.chooseHub(hub.peer);
    world.run(1);
    hub.sync.approve(p.peer);
    world.run(3);
  }
  return { world, hub, phones: others };
}
const same = (...devices: Device[]) => devices.forEach((d) => expect(d.digest()).toEqual(devices[0].digest()));

describe("syncing through the hub", () => {
  it("passes changes on to phones that are never there at the same time", () => {
    const { world, hub, phones: [ana, ben] } = hubAndPhones();
    account(ana.store, "bank");
    world.run(2);
    world.connect(hub, ben, false);
    const id = tx(ana.store, "2026-01-01", { amount: 700 });
    world.run(2);
    world.connect(hub, ana, false);
    world.connect(hub, ben);
    world.run(2);
    expect(ben.store.book.txById.get(id)?.sum.amount).toBe(700);
    ben.store.edit([{ id, set: { del: true } }]);
    world.run(2);
    world.connect(hub, ben, false);
    world.connect(hub, ana);
    world.run(2);
    expect(ana.store.book.txById.has(id)).toBe(false);
    same(hub, ana, ben);
    expect(world.sent.some((m) => m.from !== "Hub" && m.to !== "Hub")).toBe(false);
  });
  it("keeps both changes to different fields, and the later one to the same field", () => {
    const { world, hub, phones: [ana, ben] } = hubAndPhones();
    account(ana.store, "bank");
    const id = tx(ana.store, "2026-01-01", { amount: 700 });
    world.run(2);
    for (const p of [ana, ben]) world.connect(hub, p, false);
    ana.store.edit([{ id, set: { note: "from Ana" } }]);
    ben.store.edit([{ id, set: { payee: "from Ben" } }]);
    ben.store.edit([{ id, set: { date: "2026-01-02" } }]);
    ana.store.edit([{ id, set: { date: "2026-01-03" } }]);
    ana.store.edit([{ id, set: { date: "2026-01-04" } }]);
    for (const p of [ben, ana]) world.connect(hub, p);
    world.run(70);
    expect(hub.store.book.txById.get(id)).toMatchObject({ note: "from Ana", payee: "from Ben", date: "2026-01-04" });
    same(hub, ana, ben);
  });
  it("knows what is still to be sent, also after a restart", () => {
    const { world, hub, phones: [ana] } = hubAndPhones();
    world.connect(hub, ana, false);
    account(ana.store, "bank");
    tx(ana.store, "2026-01-01", {});
    expect(ana.sync.pending(hub.peer)).toBe(2);
    ana.restart();
    expect(ana.sync.pending(hub.peer)).toBe(2);
    account(hub.store, "other");
    expect(hub.sync.pending(ana.peer)).toBe(1);
    world.connect(hub, ana);
    world.run(3);
    expect([ana.sync.pending(hub.peer), hub.sync.pending(ana.peer)]).toEqual([0, 0]);
    expect(ana.memory.hub!.last).toBeGreaterThan(0);
    expect(hub.memory.approved[ana.peer].last).toBeGreaterThan(0);
  });
  it("sends thousands of records in pieces that LAN Link accepts", () => {
    const { world, hub, phones: [ana, ben] } = hubAndPhones();
    account(ana.store, "bank");
    ana.store.edit(Array.from({ length: 6000 }, (_, i) => ({ id: `tx:n${i}`, set: { sum: { type: "expense", amount: i + 1, currency: "TRY", account: "acc:bank" }, date: "2026-01-01", note: "ğüşiöç€".repeat(8) } })));
    world.run(5);
    expect(hub.store.book.txs).toHaveLength(6000);
    same(hub, ana, ben);
  });
  it("adds repeating entries only once, whoever adds them", () => {
    const { world, hub, phones: [ana, ben] } = hubAndPhones();
    account(hub.store, "bank");
    hub.store.edit([{ id: "rule:rent", set: { sum: { type: "expense", amount: 5, currency: "TRY", account: "acc:bank" }, category: "", payee: "", note: "", tags: [], every: "month", step: 1, start: "2026-01-01", end: "", since: "2026-01-01" } }]);
    world.run(2);
    for (const p of [ana, ben]) world.connect(hub, p, false);
    for (const d of [hub, ana, ben]) addDue(d.store, "2026-04-15");
    for (const p of [ana, ben]) world.connect(hub, p);
    world.run(3);
    same(hub, ana, ben);
    expect(hub.store.book.txs).toHaveLength(4);
  });
});

describe("who gets the data", () => {
  const financial = (world: World, to: string) => world.sent.filter((m) => m.to === to && ["recs", "list", "digest", "want", "got"].includes(m.data.t));
  it("nobody, until the hub lets them in", () => {
    const world = new World();
    const [hub, ana, stranger] = [world.add("Hub"), world.add("Ana"), world.add("Stranger")];
    account(hub.store, "secret");
    account(ana.store, "mine");
    hub.sync.setRole("hub");
    world.connect(hub, ana);
    world.connect(ana, stranger);
    world.connect(hub, stranger);
    world.run(5);
    expect(world.sent).toEqual([]); // being connected is no reason to say anything at all
    ana.sync.chooseHub(hub.peer);
    stranger.sync.chooseHub(hub.peer);
    world.run(60);
    expect([...hub.sync.requests.keys()]).toEqual([ana.peer, stranger.peer]);
    expect(hub.sync.requests.get(ana.peer)?.code).toBe(ana.memory.hub?.code);
    expect([...financial(world, "Ana"), ...financial(world, "Stranger"), ...financial(world, "Hub")]).toEqual([]);
    hub.sync.approve(ana.peer);
    world.run(5);
    same(hub, ana);
    hub.sync.decline(stranger.peer);
    world.run(60);
    expect(financial(world, "Stranger")).toEqual([]);
    expect(stranger.memory.hub?.state).toBe("refused");
  });
  it("not a device that asks without being let in", () => {
    const world = new World();
    const [hub, bad] = [world.add("Hub"), world.add("Bad")];
    account(hub.store, "secret");
    hub.sync.setRole("hub");
    world.connect(hub, bad);
    for (const m of [{ t: "digest", n: 1, d256: Array(256).fill("").join() }, { t: "want", ids: ["acc:secret"] }, { t: "recs", c: bad.store.records.changesOf("x") }, { t: "got", h: [] }, { t: "ok" }]) {
      hub.sync.receive({ k: 1, d: "bad", ...m }, { id: bad.peer, name: "Bad" });
    }
    expect(world.sent.map((m) => m.data.t)).toEqual(["who", "who", "who", "who", "who"]);
  });
  it("not another vault on the same phone, and not a removed device", () => {
    const { world, hub, phones: [ana] } = hubAndPhones();
    account(hub.store, "secret");
    world.run(2);
    world.sent.length = 0;
    hub.sync.receive({ k: 1, d: "othervault", t: "want", ids: ["acc:secret"] }, { id: ana.peer, name: "Ana" });
    expect(world.sent.map((m) => m.data.t)).toEqual(["who"]);
    world.run(3);
    hub.sync.remove(ana.peer);
    world.sent.length = 0;
    account(hub.store, "later");
    world.run(120);
    expect(financial(world, "Ana")).toEqual([]);
    expect(ana.store.book.accounts.has("acc:later")).toBe(false);
    expect(ana.memory.hub?.state).toBe("refused");
  });
  it("not another vault that is open on the hub's computer", () => {
    const { world, hub, phones: [ana] } = hubAndPhones();
    hub.store = new Store("elsewhere");
    hub.memory = { ...noMemory(), role: "hub", approved: { [ana.peer]: { device: "ana", name: "Ana", since: 0, last: 0 } } };
    hub.restart();
    world.connect(hub, ana, false);
    account(ana.store, "mine");
    world.sent.length = 0;
    world.connect(hub, ana);
    world.run(100);
    expect(ana.memory.hub?.state).toBe("other");
    expect(world.sent.filter((m) => m.from === "Ana").every((m) => m.data.t === "join")).toBe(true);
  });
  it("ignores LAN Link's demo device and its own echo", () => {
    const world = new World();
    const a = world.add("A");
    expect(isPeerId("demo")).toBe(false);
    a.sync.setPeers([{ id: "demo", name: "Demo device" }]);
    expect(a.sync.online).toEqual([]);
    a.sync.chooseHub("demo");
    expect(a.memory.hub).toBeNull();
    const { hub, phones: [ana], world: w } = hubAndPhones();
    w.sent.length = 0;
    hub.sync.receive({ k: 1, d: "hub", t: "want", ids: [] }, { id: ana.peer, name: "Ana" });
    expect(w.sent).toEqual([]);
  });
  it("says so if the chosen device isn't a hub, or Kese isn't open there", () => {
    const world = new World();
    const [a, b, c] = [world.add("A"), world.add("B"), world.add("C")];
    world.connect(a, b);
    world.connect(a, c);
    a.sync.chooseHub(b.peer);
    world.run(1);
    expect(a.memory.hub?.state).toBe("nohub");
    a.sync.chooseHub(c.peer);
    c.sync.receive = () => {};
    world.run(40);
    expect(a.sync.silent).toBe(true);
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

  it("keeps fields that only newer versions know, so that they aren't lost on the way", () => {
    const { world, hub, phones: [ana, ben] } = hubAndPhones();
    ana.store.merge([{ id: "tx:a", s: [5, "ana"], set: { mood: { level: 3 } } }, { id: "goal:car", s: [6, "ana"], set: { name: "Car" } }] as Change[], "here");
    world.run(5);
    same(hub, ana, ben);
    expect(ben.store.records.get("tx:a", "mood")).toEqual({ level: 3 });
  });
  it("doesn't let one bad record stop the others, or argue about it forever", () => {
    const { world, hub, phones: [ana] } = hubAndPhones();
    ana.store.merge([{ id: "tx:bad", s: [5, "ana"], set: { date: "nonsense" } }] as Change[], "here");
    account(ana.store, "good");
    world.run(10);
    expect(hub.store.book.accounts.has("acc:good")).toBe(true);
    expect(hub.sync.errors.get(ana.peer)).toMatchObject({ what: "refused-data" });
    world.sent.length = 0;
    world.run(600);
    expect(world.sent.length).toBeLessThan(150);
  });
  it("doesn't trip over nonsense", () => {
    const { hub, phones: [ana] } = hubAndPhones();
    for (const t of ["join", "digest", "want", "recs", "got", "list", "same", "ok", "no", "x"]) for (const x of [null, 5, "x", [null], [[1]], {}, [["tx:a"]]]) {
      hub.sync.receive({ k: 1, d: "ana", t, n: x, c: x, ids: x, h: x, lists: x, parts: x, d256: x, name: x, code: x }, { id: ana.peer, name: "Ana" });
      ana.sync.receive({ k: 1, d: "hub", t: t === "no" ? "x" : t, n: x, c: x, ids: x, h: x, lists: x, parts: x, d256: x, name: x }, { id: hub.peer, name: "Hub" });
    }
  });
});

describe("whatever happens on the way", () => {
  it.each(Array.from({ length: 25 }, (_, i) => i))("everyone ends up with the same (run %i)", (seed) => {
    const next = random(seed + 100);
    const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
    const { world, hub, phones } = hubAndPhones(new World(next), ["Ana", "Ben", "Cem"]);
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
      else world.run(Math.ceil(next() * 8));
    }
    for (const p of phones) if (!world.linked(hub, p)) world.connect(hub, p);
    world.run(1500); // still losing a quarter of all messages
    same(...all);
    for (const p of phones) expect([p.sync.pending(hub.peer), hub.sync.pending(p.peer)]).toEqual([0, 0]);
    // and what they agree on is something that was entered, not a mixture
    for (const tx of hub.store.book.txs) expect(tx.payee).toBe(`p${tx.sum.amount - 1}`);
  });
});
