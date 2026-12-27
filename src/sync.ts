import type { LanLinkSync, SyncBefore, SyncDevice, SyncOptions, SyncStore } from "obsidian-lan-link/src/client";
import { Change, recordOf } from "./records";
import { isDevice, isId, readChange } from "./schema";
import type { Store } from "./store";

/**
 * Keeps devices the same through a hub.
 *
 * Every device keeps all data and can be used alone. One is the hub, and the others only sync with it, so what one phone
 * adds reaches the others through the hub, also if they are never there at the same time.
 *
 * LAN Link compares the devices and carries what differs. Here is only who may sync with whom, and what a record is.
 * Nothing is ever deleted from the records (a deletion is a field of its own), and two versions of one can always be
 * merged, so LAN Link doesn't have to know how anything was before.
 */

export interface PeerInfo {
  /** The fingerprint of the certificate that LAN Link's encrypted connection was made with. */
  id: string;
  name: string;
}

export interface Approved {
  /** The id Kese has in that vault. Another vault on the same phone has the same LAN Link id, but not this one. */
  device: string;
  name: string;
  since: number;
  /** When both last had exactly the same. */
  last: number;
}
export type HubState = "asking" | "linked" | "refused" | "nohub" | "other" | "older" | "newer";
export interface Memory {
  role: "off" | "hub" | "device";
  /** On the hub: the devices that may sync, by LAN Link id. */
  approved: { [peer: string]: Approved };
  /** On the others: the chosen hub. `device` is empty until it has let us in. */
  hub: { peer: string; device: string; name: string; state: HubState; last: number } | null;
  /** Changed records that a device doesn't have yet, by LAN Link id. */
  waiting: { [peer: string]: string[] };
}
export const noMemory = (): Memory => ({ role: "off", approved: {}, hub: null, waiting: {} });

export interface Request extends PeerInfo {
  device: string;
  /** Shown on the phone too, to tell apart devices with the same name. */
  code: string;
}

type Unit = Change[];

const MAX_JUMP = 1e9;
/** For this long it is normal that Kese hasn't answered on a device that just connected. */
const PATIENCE = 8_000;
/** Of the engine: both have turned it on for each other. */
const LINKED = new Set<SyncDevice["state"]>(["syncing", "synced", "failed", "review"]);

/** LAN Link's demo device is called "demo" and isn't one, so it can never be chosen or let in. */
export const isPeerId = (x: unknown): x is string => typeof x === "string" && /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x);
export const cleanName = (x: unknown): string => (typeof x === "string" ? x : "").replace(/[\p{C}<>]/gu, "").trim().slice(0, 30) || "?";

export function readMemory(x: unknown): Memory {
  const m = noMemory();
  const raw = (x ?? {}) as Partial<Memory>;
  if (raw.role === "hub" || raw.role === "device") m.role = raw.role;
  for (const [peer, a] of Object.entries(raw.approved ?? {})) {
    if (isPeerId(peer) && isDevice(a?.device)) m.approved[peer] = { device: a.device, name: cleanName(a.name), since: Number(a.since) || 0, last: Number(a.last) || 0 };
  }
  const h = raw.hub;
  if (h && isPeerId(h.peer)) m.hub = { peer: h.peer, device: isDevice(h.device) ? h.device : "", name: cleanName(h.name), state: h.state ?? "asking", last: Number(h.last) || 0 };
  for (const [peer, ids] of Object.entries(raw.waiting ?? {})) if (isPeerId(peer) && Array.isArray(ids)) m.waiting[peer] = ids.filter(isId);
  return m;
}

export class Sync {
  /** Set while LAN Link is there, and this device is a hub or uses one. */
  link: () => LanLinkSync<Unit> | null = () => null;
  private waiting = new Map<string, Set<string>>();
  /** What was waiting when the data was last read to be compared. Only that is there once both are the same. */
  private compared = new Map<string, Set<string>>();
  /** Devices where Kese hasn't answered yet, and since when. */
  private quiet = new Map<string, number>();
  private looking = false;

  constructor(
    private store: Store,
    readonly memory: Memory,
    private changed: () => void = () => {},
    private clock: () => number = Date.now
  ) {
    for (const [peer, ids] of Object.entries(memory.waiting)) this.waiting.set(peer, new Set(ids));
    store.onChange((changes, origin) => this.spread(changes, origin));
  }

  /** What LAN Link gets to know about Kese. */
  get options(): SyncOptions<Unit> {
    return {
      partners: "ask",
      additive: true,
      settings: { on: true, auto: true, deletions: false },
      store: this.items,
      before: () => this.before(),
      changed: () => this.look(),
      met: () => this.look(),
      asked: (d) => this.answer(d),
      heard: (kind, _, d) => this.heard(kind, d),
      takes: (kind) => kind === "hub" || kind === "nohub" || kind === "bye",
      synced: (d, { left }) => this.synced(d, left),
    };
  }

  private items: SyncStore<Unit> = {
    read: async () => {
      this.compared = new Map([...this.waiting].map(([peer, ids]) => [peer, new Set(ids)]));
      return new Map([...this.store.records.all].map(([id, r]) => [id, { sum: r.hash, at: 0 }]));
    },
    get: (id) => (this.store.records.all.has(id) ? this.store.records.changesOf(id) : undefined),
    check: (id, value) => {
      if (!isId(id) || !Array.isArray(value) || !value.length || value.length > 200) return null;
      const unit = value.map(readChange);
      return unit.every((c): c is Change => !!c && c.id === id && c.s[0] <= this.store.records.count + MAX_JUMP) ? unit : null;
    },
    sum: (id, unit) => recordOf(id, unit).hash,
    merge: (id, _, mine, theirs) => recordOf(id, [...mine, ...theirs]).changes,
    // Merged once more with what is here at that moment, so nothing that was entered meanwhile gets lost.
    write: async (changes, from) => void this.store.merge(changes.flatMap((c) => c.unit ?? []), from.id),
  };

  /** Up to 1.0.0 Kese synced by itself. Devices that were let in then don't have to ask again. */
  private before(): SyncBefore {
    const { approved, hub } = this.memory;
    const known = hub?.device ? { [hub.peer]: hub as { device: string; name: string; last: number } } : approved;
    return { device: this.store.device, partners: Object.fromEntries(Object.entries(known).map(([peer, { device, name, last }]) => [`${peer}/${device}`, { name, last, base: {} }])) };
  }

  private get devices(): SyncDevice[] {
    return (this.link()?.devices ?? []).filter((d) => isPeerId(d.id));
  }
  private find(peer: string): SyncDevice | undefined {
    return this.devices.find((d) => d.id === peer);
  }
  /** The vault on that device that may sync with this one. */
  private allowed(peer: string): string | undefined {
    const { role, approved, hub } = this.memory;
    if (role === "hub") return approved[peer]?.device;
    if (role === "device" && hub?.peer === peer && hub.state !== "refused") return hub.device || this.find(peer)?.device;
  }

  get online(): PeerInfo[] {
    return this.devices.map(({ id, name }) => ({ id, name: cleanName(name) }));
  }
  /** It is there, and both have let each other in. */
  isLive = (peer: string): boolean => {
    const d = this.find(peer);
    return !!d && LINKED.has(d.state) && d.device === this.allowed(peer);
  };
  /** How many changed records a device doesn't have yet, as far as is known. */
  pending = (peer: string): number => this.waiting.get(peer)?.size ?? 0;
  get busy(): boolean {
    const { hub } = this.memory;
    return !!hub && this.isLive(hub.peer) && this.find(hub.peer)?.state === "syncing";
  }
  /** Kese hasn't answered on the hub. */
  get silent(): boolean {
    const { hub } = this.memory;
    const since = hub && this.quiet.get(hub.peer);
    return !!since && this.clock() - since > PATIENCE;
  }
  /** Devices that ask to be let in. */
  get requests(): Map<string, Request> {
    if (this.memory.role !== "hub") return new Map();
    return new Map(this.devices.filter((d) => d.state === "asked").map(({ id, name, device, code }) => [id, { id, name: cleanName(name), device, code }]));
  }
  /** The number that the hub shows too. Empty until Kese has answered there. */
  get code(): string {
    return (this.memory.hub && this.find(this.memory.hub.peer)?.code) ?? "";
  }
  /** What is wrong with a device, if anything is. */
  problem(peer: string): { what: "refused-data"; count: number } | { what: "send" | "older" | "newer" } | null {
    const d = this.find(peer);
    if (!d) return null;
    if (d.state === "old" || d.state === "newer") return { what: d.state === "old" ? "older" : "newer" };
    if (!this.isLive(peer)) return null;
    if (d.state === "failed") return { what: "send" };
    return d.left ? { what: "refused-data", count: d.left } : null;
  }

  // What a person chooses

  setRole(role: Memory["role"]): void {
    if (role === this.memory.role) return;
    this.memory.role = role;
    if (role !== "hub") this.memory.approved = {};
    if (role !== "device") this.memory.hub = null;
    this.waiting.clear();
    // Whoever asked a device that wasn't a hub finds out that it is one now.
    for (const d of this.devices) if (d.state === "asked") this.answer(d);
    this.look();
    this.note();
  }

  chooseHub(peer: string): void {
    const device = this.find(peer);
    if (!device) return;
    this.setRole("device");
    this.memory.hub = { peer, device: "", name: cleanName(device.name), state: "asking", last: 0 };
    this.waiting.clear();
    this.note();
    this.look();
  }

  askAgain(): void {
    const { hub } = this.memory;
    if (!hub) return;
    [hub.state, hub.device] = ["asking", ""];
    this.note();
    this.look();
  }

  leaveHub(): void {
    const { hub } = this.memory;
    if (hub) void this.link()?.tell(hub.peer, "bye", null).catch(() => false);
    this.memory.hub = null;
    this.waiting.clear();
    this.note();
    this.look();
  }

  approve(peer: string): void {
    const request = this.requests.get(peer);
    if (!request) return;
    this.memory.approved[peer] = { device: request.device, name: request.name, since: this.clock(), last: 0 };
    this.waiting.set(peer, new Set());
    this.note();
    this.look();
  }

  decline(peer: string): void {
    this.link()?.decline(peer);
    this.note();
  }

  remove(peer: string): void {
    delete this.memory.approved[peer];
    this.waiting.delete(peer);
    this.link()?.decline(peer);
    this.note();
    this.look();
  }

  /** Compares with the hub now. */
  now(): void {
    if (this.memory.hub) this.link()?.syncNow(this.memory.hub.peer);
  }

  // What LAN Link says

  /** To be called every second or so, to notice that nobody answers. */
  tick(): void {
    const before = this.silent;
    for (const d of this.devices) if (d.state !== "absent") this.quiet.delete(d.id);
    else if (!this.quiet.has(d.id)) this.quiet.set(d.id, this.clock());
    for (const id of this.quiet.keys()) if (!this.find(id)) this.quiet.delete(id);
    if (this.silent !== before) this.changed();
  }

  /** Something about the devices changed. This is where the engine is told who may sync, and nobody else can. */
  private look(): void {
    const link = this.link();
    // It answers to being told by calling this again.
    if (!link || this.looking) return this.changed();
    this.looking = true;
    const before = JSON.stringify(this.memory);
    this.follow();
    for (const { key } of link.away) {
      const at = key.indexOf("/");
      if (this.allowed(key.slice(0, at)) !== key.slice(at + 1)) link.forget(key);
    }
    for (const d of this.devices) {
      if (d.state === "absent" || d.state === "old" || d.state === "newer") continue;
      const mine = d.state !== "off" && d.state !== "asked";
      const may = this.allowed(d.id) === d.device;
      if (mine !== may) link.setSync(d.id, may);
    }
    this.follow();
    this.looking = false;
    if (JSON.stringify(this.memory) !== before) this.note();
    else this.changed();
  }

  /** How it is going with the hub, or with the devices on it. */
  private follow(): void {
    const { role, hub, approved } = this.memory;
    if (role === "hub") {
      for (const d of this.devices) if (approved[d.id]?.device === d.device) approved[d.id].name = cleanName(d.name);
      return;
    }
    const d = hub && this.find(hub.peer);
    if (!hub || !d) return;
    hub.name = cleanName(d.name);
    if (d.state === "old" || d.state === "newer") return void (hub.state = d.state === "old" ? "older" : "newer");
    if (d.state === "absent") return;
    // The hub's computer may have another vault open, with other data.
    if (hub.device && hub.device !== d.device) hub.state = "other";
    else if (d.state === "declined") [hub.state, hub.device] = ["refused", ""];
    else if (hub.state === "refused") return;
    else if (LINKED.has(d.state)) [hub.state, hub.device] = ["linked", d.device];
    else if (hub.state !== "nohub") hub.state = "asking";
  }

  /** Another device chose this one as its hub. */
  private answer(d: SyncDevice): void {
    if (!isPeerId(d.id)) return;
    void this.link()?.tell(d.id, this.memory.role === "hub" ? "hub" : "nohub", null).catch(() => false);
    this.look();
  }
  private heard(kind: string, d: SyncDevice): void {
    const { hub, approved } = this.memory;
    if (kind === "bye") {
      if (approved[d.id]?.device !== d.device) return;
      delete approved[d.id];
      this.waiting.delete(d.id);
    } else if (hub?.peer === d.id && (hub.state === "asking" || hub.state === "nohub")) hub.state = kind === "hub" ? "asking" : "nohub";
    else return;
    this.note();
    this.look();
  }

  private synced(d: SyncDevice, left: number): void {
    if (!left && this.isLive(d.id)) {
      const waiting = this.waiting.get(d.id);
      for (const id of this.compared.get(d.id) ?? []) waiting?.delete(id);
      const at = this.memory.role === "hub" ? this.memory.approved[d.id] : this.memory.hub;
      if (at) at.last = this.clock();
    }
    this.note();
  }

  /** Something changed here, or came from a device: the others don't have it yet. */
  private spread(changes: Change[], origin: string): void {
    const { role, approved, hub } = this.memory;
    const to = role === "hub" ? Object.keys(approved) : hub?.device ? [hub.peer] : [];
    for (const peer of to) {
      if (peer === origin) continue;
      if (!this.waiting.has(peer)) this.waiting.set(peer, new Set());
      for (const { id } of changes) {
        this.waiting.get(peer)!.add(id);
        this.compared.get(peer)?.delete(id);
      }
    }
    if (to.length) this.note();
  }

  /** Something to remember changed. */
  private note(): void {
    this.memory.waiting = Object.fromEntries([...this.waiting].map(([peer, ids]) => [peer, [...ids].slice(0, 5_000)]));
    this.changed();
  }
}
