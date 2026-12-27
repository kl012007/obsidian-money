import { BUCKETS, Change } from "./records";
import { isDevice, isId, readChange } from "./schema";
import type { Store } from "./store";

/**
 * Keeps devices the same through a hub.
 *
 * Every device keeps all data and can be used alone. One is the hub, and the others only talk to it, so what one phone
 * adds reaches the others through the hub, also if they are never there at the same time.
 *
 * To find differences, a device sends the hub 256 checksums, each over a part of the records. For parts that differ the
 * hub answers with the checksum of each record in them, and then both send what the other lacks. This is repeated until
 * all checksums are equal. Nothing depends on a message arriving, arriving once, or in order: whatever goes missing
 * shows up as a difference in the next round. Between rounds, changes are sent as soon as they are made.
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
export type HubState = "asking" | "linked" | "refused" | "nohub" | "other";
export interface Memory {
  role: "off" | "hub" | "device";
  /** On the hub: the devices that may sync, by LAN Link id. */
  approved: { [peer: string]: Approved };
  /** On the others: the chosen hub. `device` is empty until it has let us in. */
  hub: { peer: string; device: string; name: string; code: string; state: HubState; last: number } | null;
  /** Changed records that a device hasn't confirmed yet, by LAN Link id. */
  waiting: { [peer: string]: string[] };
}
export const noMemory = (): Memory => ({ role: "off", approved: {}, hub: null, waiting: {} });

export interface Request extends PeerInfo {
  device: string;
  /** Shown on the phone too, to tell apart devices with the same name. */
  code: string;
}

type Message = { t: string; [key: string]: unknown };
type Hashes = [id: string, hash: string][];

const PROTOCOL = 1;
/** LAN Link allows 60 KB. */
const MAX_BYTES = 40_000;
const BUCKETS_AT_ONCE = 24;
const PATIENCE = 6_000;
const LONGEST = 30_000;
const CHECK_EVERY = 60_000;
const MAX_JUMP = 1e9;
const MAX_REQUESTS = 20;

/** LAN Link's demo device is called "demo" and isn't one, so it can never be chosen or let in. */
export const isPeerId = (x: unknown): x is string => typeof x === "string" && /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x);
export const cleanName = (x: unknown): string => (typeof x === "string" ? x : "").replace(/[\p{C}<>]/gu, "").trim().slice(0, 30) || "?";
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;

export function readMemory(x: unknown): Memory {
  const m = noMemory();
  const raw = (x ?? {}) as Partial<Memory>;
  if (raw.role === "hub" || raw.role === "device") m.role = raw.role;
  for (const [peer, a] of Object.entries(raw.approved ?? {})) {
    if (isPeerId(peer) && isDevice(a?.device)) m.approved[peer] = { device: a.device, name: cleanName(a.name), since: Number(a.since) || 0, last: Number(a.last) || 0 };
  }
  const h = raw.hub;
  if (h && isPeerId(h.peer)) m.hub = { peer: h.peer, device: isDevice(h.device) ? h.device : "", name: cleanName(h.name), code: String(h.code).slice(0, 8), state: h.state ?? "asking", last: Number(h.last) || 0 };
  for (const [peer, ids] of Object.entries(raw.waiting ?? {})) if (isPeerId(peer) && Array.isArray(ids)) m.waiting[peer] = ids.filter(isId);
  return m;
}

/** One comparison with the hub. */
interface Round {
  n: number;
  /** How many parts differ and will be listed now. Unknown until the first list arrives. */
  parts: number;
  listed: Set<number>;
  wanted: Set<string>;
  sent: Set<string>;
  moved: boolean;
  at: number;
}

export class Sync {
  readonly requests = new Map<string, Request>();
  /** What went wrong last, by LAN Link id. */
  readonly errors = new Map<string, { what: "refused-data" | "send"; count?: number; message?: string }>();
  private peers = new Map<string, PeerInfo>();
  private waiting = new Map<string, Set<string>>();
  /** Devices that have proven themselves on this connection. */
  private live = new Set<string>();
  private round: Round | null = null;
  private count = 0;
  private quietUntil = 0;
  private delay = PATIENCE;
  private lastJoin = -Infinity;
  private joins = 0;
  /** Records in the last round's digest that are still unchanged since. */
  private settled = new Set<string>();

  constructor(
    private store: Store,
    readonly memory: Memory,
    private send: (data: unknown, to: string) => void,
    private myName: () => string,
    private changed: () => void = () => {},
    private clock: () => number = Date.now
  ) {
    for (const [peer, ids] of Object.entries(memory.waiting)) this.waiting.set(peer, new Set(ids));
    store.onChange((changes, origin) => this.spread(changes, origin));
  }

  get online(): PeerInfo[] {
    return [...this.peers.values()];
  }
  isOnline = (peer: string): boolean => this.peers.has(peer);
  isLive = (peer: string): boolean => this.live.has(peer);
  /** How many changed records a device doesn't have yet, as far as is known. */
  pending = (peer: string): number => this.waiting.get(peer)?.size ?? 0;
  get busy(): boolean {
    return !!this.round && (this.round.moved || this.round.parts > 0);
  }
  /** The hub was asked several times and said nothing: Kese isn't open there. */
  get silent(): boolean {
    const { hub } = this.memory;
    return !!hub && this.isOnline(hub.peer) && !this.isLive(hub.peer) && this.joins > 2;
  }

  // What a person chooses

  setRole(role: Memory["role"]): void {
    if (role === this.memory.role) return;
    this.memory.role = role;
    this.live.clear();
    this.requests.clear();
    this.round = null;
    if (role !== "device") this.memory.hub = null;
    this.note();
  }

  chooseHub(peer: string): void {
    if (!isPeerId(peer) || !this.peers.has(peer)) return;
    this.setRole("device");
    this.live.clear();
    const code = String(crypto.getRandomValues(new Uint16Array(1))[0] % 10_000).padStart(4, "0");
    this.memory.hub = { peer, device: "", name: this.peers.get(peer)!.name, code, state: "asking", last: 0 };
    this.waiting.clear();
    this.joins = 0;
    this.join();
    this.note();
  }

  askAgain(): void {
    const { hub } = this.memory;
    if (!hub) return;
    hub.state = "asking";
    hub.device = "";
    this.joins = 0;
    this.join();
    this.note();
  }

  leaveHub(): void {
    const { hub } = this.memory;
    if (hub) this.say(hub.peer, { t: "bye" });
    this.memory.hub = null;
    this.waiting.clear();
    this.live.clear();
    this.round = null;
    this.note();
  }

  approve(peer: string): void {
    const request = this.requests.get(peer);
    if (!request || this.memory.role !== "hub") return;
    this.requests.delete(peer);
    this.memory.approved[peer] = { device: request.device, name: request.name, since: this.clock(), last: 0 };
    this.waiting.set(peer, new Set());
    this.live.add(peer);
    this.say(peer, { t: "ok", name: this.myName() });
    this.note();
  }

  decline(peer: string): void {
    this.requests.delete(peer);
    this.say(peer, { t: "no", why: "refused" });
    this.note();
  }

  remove(peer: string): void {
    delete this.memory.approved[peer];
    this.waiting.delete(peer);
    this.live.delete(peer);
    this.errors.delete(peer);
    this.say(peer, { t: "no", why: "refused" });
    this.note();
  }

  /** Compares with the hub now, instead of in a minute. */
  now(): void {
    const { hub } = this.memory;
    if (!hub) return;
    this.delay = PATIENCE;
    this.quietUntil = 0;
    if (this.live.has(hub.peer)) this.start();
    else this.join();
  }

  // What LAN Link says

  setPeers(peers: readonly PeerInfo[]): void {
    const before = new Set(this.peers.keys());
    this.peers = new Map(peers.filter((p) => isPeerId(p.id)).map((p) => [p.id, { id: p.id, name: cleanName(p.name) }]));
    for (const id of before) {
      if (this.peers.has(id)) continue;
      this.live.delete(id);
      this.requests.delete(id);
      if (id === this.memory.hub?.peer) this.round = null;
    }
    const { hub } = this.memory;
    if (hub && this.peers.has(hub.peer) && !before.has(hub.peer)) {
      this.joins = 0;
      this.join();
    }
    this.changed();
  }

  /** To be called every second or so: this is what notices that an answer is missing. */
  tick(): void {
    const { hub } = this.memory;
    if (!hub || !this.peers.has(hub.peer)) return;
    const now = this.clock();
    if (!this.live.has(hub.peer)) {
      if (hub.state !== "refused" && now - this.lastJoin > Math.min(5_000 * Math.max(1, this.joins), 30_000)) this.join();
      return;
    }
    if (this.round) {
      if (now - this.round.at > this.delay) this.start(true);
    } else if (now >= this.quietUntil) this.start();
  }

  receive(data: unknown, from: PeerInfo | undefined): void {
    if (!from || !this.peers.has(from.id) || !data || typeof data !== "object") return;
    const m = data as Message;
    if (m.k !== PROTOCOL || typeof m.t !== "string" || !isDevice(m.d) || m.d === this.store.device) return;
    if (this.memory.role === "hub") this.asHub(from.id, m, m.d);
    else if (this.memory.role === "device" && from.id === this.memory.hub?.peer) this.asDevice(m, m.d);
    else if (m.t === "join") this.say(from.id, { t: "no", why: "nohub" });
  }

  // The hub's side

  private asHub(peer: string, m: Message, device: string): void {
    if (m.t === "bye") {
      if (this.memory.approved[peer]?.device === device) {
        delete this.memory.approved[peer];
        this.waiting.delete(peer);
        this.live.delete(peer);
      }
      this.requests.delete(peer);
      return this.note();
    }
    // Checked for each message, not only at the start: nothing goes to a device that nobody let in.
    const known = this.memory.approved[peer];
    if (known?.device !== device) {
      this.live.delete(peer);
      if (m.t !== "join") return this.say(peer, { t: "who" });
      if (this.requests.size >= MAX_REQUESTS && !this.requests.has(peer)) return;
      this.requests.set(peer, { id: peer, device, name: cleanName(m.name), code: /^\d{4}$/.test(String(m.code)) ? String(m.code) : "????" });
      this.say(peer, { t: "wait" });
      return this.changed();
    }
    switch (m.t) {
      case "join":
        known.name = cleanName(m.name);
        this.live.add(peer);
        this.say(peer, { t: "ok", name: this.myName() });
        return this.note();
      case "digest":
        this.live.add(peer);
        return this.compare(peer, m);
      case "want":
        return this.give(peer, m.ids);
      case "recs":
        return this.take(peer, m.c);
      case "got":
        return this.confirmed(peer, m.h);
    }
  }

  private compare(peer: string, m: Message): void {
    const theirs = typeof m.d256 === "string" && m.d256.length < 8_000 ? m.d256.split(",") : [];
    if (theirs.length !== BUCKETS || !Number.isSafeInteger(m.n)) return;
    const differ = this.store.records.digest().flatMap((h, i) => (h === theirs[i] ? [] : [i]));
    if (!differ.length) {
      this.memory.approved[peer].last = this.clock();
      this.waiting.set(peer, new Set());
      this.errors.delete(peer);
      this.say(peer, { t: "same", n: m.n });
      return this.note();
    }
    const now = differ.slice(0, BUCKETS_AT_ONCE);
    let lists: [number, string][] = [];
    let size = 0;
    const flush = () => {
      if (lists.length) this.say(peer, { t: "list", n: m.n, parts: now.length, lists });
      [lists, size] = [[], 0];
    };
    for (const bucket of now) {
      // "id hash id hash …" is much shorter than a list of lists.
      const list = this.store.records.inBucket(bucket).map((id) => `${id} ${this.store.records.all.get(id)!.hash}`).join(" ");
      if (size && size + list.length > MAX_BYTES) flush();
      lists.push([bucket, list]);
      size += list.length;
    }
    flush();
  }

  // The other devices' side

  private asDevice(m: Message, device: string): void {
    const hub = this.memory.hub!;
    if (m.t === "wait") {
      [hub.state, hub.name] = ["asking", this.peers.get(hub.peer)!.name];
      this.joins = 1;
      return this.changed();
    }
    if (m.t === "no") {
      hub.state = m.why === "nohub" ? "nohub" : "refused";
      this.live.delete(hub.peer);
      this.round = null;
      return this.note();
    }
    // The hub's computer may have another vault open, with other data.
    if (hub.device && hub.device !== device) {
      if (hub.state !== "other") {
        hub.state = "other";
        this.live.delete(hub.peer);
        this.round = null;
        this.note();
      }
      return;
    }
    if (m.t === "who") {
      this.live.delete(hub.peer);
      if (this.clock() - this.lastJoin > 2_000) this.join();
      return;
    }
    if (m.t === "ok") {
      [hub.device, hub.state, hub.name] = [device, "linked", cleanName(m.name)];
      this.live.add(hub.peer);
      this.joins = 0;
      this.delay = PATIENCE;
      this.note();
      return this.start();
    }
    if (!this.live.has(hub.peer)) return;
    switch (m.t) {
      case "same":
        if (m.n === this.round?.n) this.finished();
        return;
      case "list":
        return this.answer(m);
      case "recs":
        return this.take(hub.peer, m.c);
      case "got":
        return this.confirmed(hub.peer, m.h);
    }
  }

  private join(): void {
    const { hub } = this.memory;
    if (!hub) return;
    this.lastJoin = this.clock();
    this.joins++;
    this.say(hub.peer, { t: "join", name: this.myName(), code: hub.code });
    if (this.joins === 3) this.changed();
  }

  private start(again = false): void {
    const { hub } = this.memory;
    if (!hub) return;
    this.delay = again ? Math.min(this.delay * 2, LONGEST) : this.delay;
    this.round = { n: ++this.count, parts: 0, listed: new Set(), wanted: new Set(), sent: new Set(), moved: false, at: this.clock() };
    this.settled = new Set(this.waiting.get(hub.peer));
    this.say(hub.peer, { t: "digest", n: this.round.n, d256: this.store.records.digest().join() });
  }

  /** The hub says which records it has in the parts that differ. */
  private answer(m: Message): void {
    const { round } = this;
    const hub = this.memory.hub!;
    if (!round || m.n !== round.n || !Array.isArray(m.lists) || !Number.isInteger(m.parts)) return;
    round.at = this.clock();
    round.parts = Math.min(m.parts as number, BUCKETS);
    const { records } = this.store;
    const want: string[] = [];
    const give: string[] = [];
    for (const [bucket, list] of m.lists as [unknown, unknown][]) {
      if (!Number.isInteger(bucket) || (bucket as number) < 0 || (bucket as number) >= BUCKETS || typeof list !== "string" || round.listed.has(bucket as number)) continue;
      round.listed.add(bucket as number);
      const theirs = new Map<string, string>();
      const words = list ? list.split(" ") : [];
      for (let i = 0; i + 1 < words.length; i += 2) if (isId(words[i])) theirs.set(words[i], words[i + 1]);
      for (const [id, hash] of theirs) {
        const mine = records.all.get(id)?.hash;
        if (mine === hash) continue;
        want.push(id);
        if (mine) give.push(id);
      }
      for (const id of records.inBucket(bucket as number)) if (!theirs.has(id)) give.push(id);
    }
    want.forEach((id) => round.wanted.add(id));
    give.forEach((id) => round.sent.add(id));
    for (let i = 0; i < want.length; i += 400) this.say(hub.peer, { t: "want", ids: want.slice(i, i + 400) });
    this.give(hub.peer, give);
    this.settle();
  }

  /** If everything that was asked and sent in this round is there, the next one shows whether that was all. */
  private settle(): void {
    const { round } = this;
    if (!round || !round.parts || round.listed.size < round.parts || round.wanted.size || round.sent.size) return;
    if (round.moved) {
      this.delay = PATIENCE;
      return this.start();
    }
    // Nothing changed although there are differences: one side doesn't accept something. Trying at once won't help.
    this.round = null;
    this.quietUntil = this.clock() + this.delay;
    this.delay = Math.min(this.delay * 2, LONGEST);
    this.changed();
  }

  private finished(): void {
    const hub = this.memory.hub!;
    const left = this.waiting.get(hub.peer);
    for (const id of this.settled) left?.delete(id);
    hub.last = this.clock();
    this.errors.delete(hub.peer);
    this.round = null;
    this.delay = PATIENCE;
    this.quietUntil = this.clock() + CHECK_EVERY;
    this.note();
  }

  // Both sides

  /** Something changed here, or came from a device: it goes to all the others. */
  private spread(changes: Change[], origin: string): void {
    const to = this.memory.role === "hub" ? Object.keys(this.memory.approved) : this.memory.hub?.device ? [this.memory.hub.peer] : [];
    for (const peer of to) {
      if (peer === origin) continue;
      if (!this.waiting.has(peer)) this.waiting.set(peer, new Set());
      for (const { id } of changes) {
        this.waiting.get(peer)!.add(id);
        if (peer === this.memory.hub?.peer) this.settled.delete(id);
      }
      if (this.live.has(peer)) {
        this.pass(peer, changes);
        // If the hub doesn't confirm soon, the next round finds out what is missing.
        if (this.memory.role === "device" && !this.round) this.quietUntil = Math.min(this.quietUntil, this.clock() + PATIENCE);
      }
    }
    if (to.length) this.note();
  }

  private give(peer: string, ids: unknown): void {
    if (!Array.isArray(ids)) return;
    this.pass(peer, ids.slice(0, 5_000).flatMap((id) => (isId(id) ? this.store.records.changesOf(id) : [])));
  }

  private pass(peer: string, changes: readonly Change[]): void {
    let batch: Change[] = [];
    let size = 0;
    for (const c of changes) {
      const more = bytes(c) + 1;
      if (size && size + more > MAX_BYTES) {
        this.say(peer, { t: "recs", c: batch });
        [batch, size] = [[], 0];
      }
      batch.push(c);
      size += more;
    }
    if (batch.length) this.say(peer, { t: "recs", c: batch });
  }

  private take(peer: string, list: unknown): void {
    if (!Array.isArray(list)) return;
    const { records } = this.store;
    const good: Change[] = [];
    let bad = 0;
    for (const x of list) {
      const change = readChange(x);
      if (change && change.s[0] <= records.count + MAX_JUMP) good.push(change);
      else bad++;
    }
    if (bad) this.errors.set(peer, { what: "refused-data", count: bad });
    const news = this.store.merge(good, peer);
    const ids = [...new Set(good.map((c) => c.id))];
    for (let i = 0; i < ids.length; i += 400) this.say(peer, { t: "got", h: ids.slice(i, i + 400).map((id): Hashes[number] => [id, records.all.get(id)!.hash]) });
    const { round } = this;
    if (!round) return;
    round.at = this.clock();
    if (news.length) [round.moved, this.delay] = [true, PATIENCE];
    ids.forEach((id) => round.wanted.delete(id));
    this.settle();
  }

  private confirmed(peer: string, list: unknown): void {
    if (!Array.isArray(list)) return;
    const waiting = this.waiting.get(peer);
    const { round } = this;
    if (round) round.at = this.clock();
    let done = 0;
    for (const x of list as Hashes) {
      if (!Array.isArray(x) || typeof x[0] !== "string") continue;
      const same = this.store.records.all.get(x[0])?.hash === x[1];
      if (same && waiting?.delete(x[0])) done++;
      if (round?.sent.delete(x[0]) && same) round.moved = true;
    }
    if (done) this.note();
    this.settle();
  }

  private say(peer: string, message: Message): void {
    if (!this.peers.has(peer)) return;
    try {
      this.send({ k: PROTOCOL, d: this.store.device, ...message }, peer);
      if (this.errors.get(peer)?.what === "send") this.errors.delete(peer);
    } catch (e) {
      // The connection just ended. The next one starts with a round.
      this.errors.set(peer, { what: "send", message: (e as Error).message });
    }
  }

  /** Something to remember changed. */
  private note(): void {
    this.memory.waiting = Object.fromEntries([...this.waiting].map(([peer, ids]) => [peer, [...ids].slice(0, 5_000)]));
    this.changed();
  }
}
