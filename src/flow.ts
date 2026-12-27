import type { Book } from "./book";
import { budgetOf, Sums, sumsOf } from "./budget";
import { Month, monthsFrom } from "./dates";
import type { Minor } from "./money";

/** What the flow chart shows: where money came from, and where it went. */
export interface FlowNode {
  id: string;
  kind: "source" | "short" | "group" | "category" | "left";
  /** The categories behind it. "" is for transactions without one. */
  categories: string[];
  value: Minor;
  /** The other side of planned and actual. Null if there is nothing to compare with. */
  other: Minor | null;
  /** A color slot, or -1 for none. */
  color: number;
  /** How many small ones were put together in this one. */
  merged?: number;
}
export interface FlowGroup extends FlowNode {
  children: FlowNode[];
}
export interface Flow {
  mode: "actual" | "planned";
  /** What the chart is as wide as: the higher of income and spending. */
  total: Minor;
  income: Minor;
  spending: Minor;
  /** Where the money came from. If more was spent than came in, the last one is what is missing. */
  sources: FlowNode[];
  groups: FlowGroup[];
  /** What was left over. Null if nothing was. */
  left: FlowNode | null;
  sums: Sums;
}

const by = (a: FlowNode, b: FlowNode) => b.value - a.value || (a.id < b.id ? -1 : 1);

export function readFlow(book: Book, from: Month, to: Month, mode: "actual" | "planned"): Flow {
  const sums = sumsOf(book, from, to);
  const plan = new Map<string, Minor>();
  for (const category of book.budgets.keys()) {
    const amounts = monthsFrom(from, to).map((m) => budgetOf(book, category, m)).filter((x) => x !== null);
    if (amounts.length) plan.set(category, amounts.reduce((a, b) => a + b, 0));
  }
  const kindOf = (id: string) => book.categories.get(id)?.kind ?? "expense";
  const actual = mode === "actual";
  const pick = (kind: "income" | "expense") => new Map([...plan].filter(([id]) => kindOf(id) === kind));
  const [incoming, outgoing] = actual ? [sums.in, sums.out] : [pick("income"), pick("expense")];
  const other = (id: string, kind: "in" | "out"): Minor | null => (actual ? (plan.get(id) ?? null) : (sums[kind].get(id) ?? 0));

  const sources: FlowNode[] = [];
  for (const [id, value] of incoming) if (value > 0) sources.push({ id: `in-${id}`, kind: "source", categories: [id], value, other: other(id, "in"), color: -1 });
  const groups = new Map<string, FlowGroup>();
  for (const [id, value] of outgoing) {
    // More came back than was spent, for example because something from last month was returned.
    if (value < 0) sources.push({ id: `back-${id}`, kind: "source", categories: [id], value: -value, other: null, color: -1 });
    if (value <= 0) continue;
    const { id: group, color } = book.groupOf(id);
    if (!groups.has(group)) groups.set(group, { id: `group-${group}`, kind: "group", categories: [], value: 0, other: null, color, children: [] });
    const g = groups.get(group)!;
    const o = other(id, "out");
    g.children.push({ id: `out-${id}`, kind: "category", categories: [id], value, other: o, color });
    g.categories.push(id);
    g.value += value;
    if (o !== null) g.other = (g.other ?? 0) + o;
  }
  sources.sort(by);
  const income = sources.reduce((sum, x) => sum + x.value, 0);
  const spending = [...groups.values()].reduce((sum, x) => sum + x.value, 0);
  if (spending > income) sources.push({ id: "short", kind: "short", categories: [], value: spending - income, other: null, color: -1 });
  const order = new Map([...book.groups.keys()].map((id, i) => [id, i]));
  const place = (g: FlowGroup) => order.get(g.id.slice(6)) ?? 1e6;
  return {
    mode,
    total: Math.max(income, spending),
    income,
    spending,
    sources,
    // In the order of the groups, not by size: neighbours then always have colors that are easy to tell apart.
    groups: [...groups.values()].sort((a, b) => place(a) - place(b)).map((g) => ({ ...g, children: g.children.sort(by) })),
    left: income > spending ? { id: "left", kind: "left", categories: [], value: income - spending, other: null, color: -1 } : null,
    sums,
  };
}

/** Puts parts of a list that are too small to see together, if there are at least two. */
export function foldSmall(nodes: FlowNode[], least: Minor): FlowNode[] {
  const small = nodes.filter((n) => n.value < least && n.kind !== "short");
  if (small.length < 2) return nodes;
  const planned = small.map((n) => n.other).filter((x) => x !== null);
  return [
    ...nodes.filter((n) => !small.includes(n)),
    {
      ...small[0],
      id: `small-${small[0].id}`,
      categories: small.flatMap((n) => n.categories),
      value: small.reduce((sum, n) => sum + n.value, 0),
      other: planned.length ? planned.reduce((a, b) => a + b, 0) : null,
      merged: small.length,
    },
  ];
}

export interface Box {
  node: FlowNode | null;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Ribbon {
  id: string;
  node: FlowNode;
  path: string;
  thickness: number;
}
export interface Picture {
  width: number;
  height: number;
  boxes: Box[];
  ribbons: Ribbon[];
}

const n1 = (x: number) => Math.round(x * 100) / 100;
/** Below this a line can't be seen. Only used for drawing, never for adding up. */
const THIN = 1.5;
const LABEL = 34;

/** From left to right: sources, the total, groups, categories. For wide screens. */
export function drawAcross(flow: Flow, width: number, minHeight = 420): Picture {
  const bar = 6;
  const labels = Math.min(190, width * 0.2);
  const columns = [labels, labels + (width - 2 * labels) * 0.3, labels + (width - 2 * labels) * 0.66, width - labels - bar].map(n1);
  const least = flow.total * 0.012;
  const sources = foldSmall(flow.sources, least);
  const groups = flow.groups.map((g) => ({ ...g, children: foldSmall(g.children, least) }));
  const rows = groups.reduce((n, g) => n + g.children.length, 0) + (flow.left ? 1 : 0);
  const scale = Math.max(minHeight * 0.62, Math.min(rows * 24, 460)) / (flow.total || 1);
  const size = (v: Minor) => v * scale;
  const boxes: Box[] = [];
  const ribbons: Ribbon[] = [];

  // The last column needs most space, so the others are placed around it.
  let y = 0;
  const middles: { node: FlowNode; top: number; bottom: number }[] = [];
  const ends = new Map<string, number>();
  for (const g of [...groups, ...(flow.left ? [flow.left] : [])]) {
    const children: FlowNode[] = g.kind === "group" ? (g as FlowGroup).children : [g];
    const top = y;
    for (const c of children) {
      const slot = Math.max(size(c.value), LABEL);
      ends.set(c.id, y + (slot - size(c.value)) / 2);
      y += slot + 4;
    }
    middles.push({ node: g, top, bottom: y - 4 });
    y += 14;
  }
  const right = y - 18;
  const leftSize = sources.reduce((sum, s) => sum + Math.max(size(s.value), LABEL) + 6, -6);
  const height = Math.max(right, leftSize, size(flow.total), minHeight);
  const lift = (height - right) / 2;

  const totalTop = (height - size(flow.total)) / 2;
  boxes.push({ node: null, x: columns[1], y: n1(totalTop), w: bar, h: n1(size(flow.total)) });
  let from = totalTop;
  // Groups are as close to their categories as they can be without overlapping.
  let floor = 0;
  for (const { node, top, bottom } of middles) {
    const h = size(node.value);
    const isGroup = node.kind === "group"; // the rest goes straight to the last column
    const at = Math.max(floor, lift + (top + bottom - h) / 2);
    floor = at + h + 8;
    const x = isGroup ? columns[2] : columns[3];
    ribbons.push({ id: node.id, node, path: across(columns[1] + bar, from, x, isGroup ? at : lift + ends.get(node.id)!, h), thickness: h });
    boxes.push({ node, x, y: n1(isGroup ? at : lift + ends.get(node.id)!), w: bar, h: n1(Math.max(h, THIN)) });
    from += h;
    if (!isGroup) continue;
    let inside = at;
    for (const c of (node as FlowGroup).children) {
      const ch = size(c.value);
      const to = lift + ends.get(c.id)!;
      ribbons.push({ id: c.id, node: c, path: across(columns[2] + bar, inside, columns[3], to, ch), thickness: ch });
      boxes.push({ node: c, x: columns[3], y: n1(to), w: bar, h: n1(Math.max(ch, THIN)) });
      inside += ch;
    }
  }
  let top = (height - leftSize) / 2;
  let into = totalTop;
  for (const s of sources) {
    const h = size(s.value);
    const slot = Math.max(h, LABEL);
    const at = top + (slot - h) / 2;
    ribbons.push({ id: s.id, node: s, path: across(columns[0] + bar, at, columns[1], into, h), thickness: h });
    boxes.push({ node: s, x: columns[0], y: n1(at), w: bar, h: n1(Math.max(h, THIN)) });
    into += h;
    top += slot + 6;
  }
  return { width, height: Math.ceil(height), boxes, ribbons };
}

function across(x0: number, y0: number, x1: number, y1: number, size: number): string {
  const h = Math.max(size, THIN);
  const m = n1((x0 + x1) / 2);
  const [a, b, c, d] = [y0, y1, y1 + h, y0 + h].map(n1);
  return `M${n1(x0)} ${a}C${m} ${a} ${m} ${b} ${n1(x1)} ${b}V${c}C${m} ${c} ${m} ${d} ${n1(x0)} ${d}Z`;
}

export interface River extends Picture {
  /** Where the names go: the row of each box, in the order of `boxes`. */
  labelX: number;
  /** The line across, where the total is written. */
  middle: number;
  trunk: number;
}

/**
 * From top to bottom, like a river: sources run into it, groups branch off, and what is left reaches the end.
 * Every name gets a row of its own, so it can be read and tapped on a phone.
 */
export function drawDown(flow: Flow, width: number): River {
  const r = 8;
  const bar = 5;
  const row = 46;
  const trunk = Math.min(96, Math.round(width * 0.24));
  const scale = trunk / (flow.total || 1);
  const size = (v: Minor) => v * scale;
  const least = flow.total * 0.006;
  const widest = Math.max(0, ...flow.groups.map((g) => size(g.value)));
  const second = trunk + 2 * r + 2; // where the branches run down
  const end = n1(second + widest + r + 16);
  const boxes: Box[] = [];
  const ribbons: Ribbon[] = [];
  const sources = foldSmall(flow.sources, least);

  // Sources. The first one runs along the outside, so that none cross.
  let y = 0;
  let x = 0;
  const centers = sources.map((s) => {
    const slot = Math.max(row, size(s.value) + 12);
    const at = y + slot / 2;
    y += slot;
    return at;
  });
  const middle = n1(y + trunk * 0.35 + 14);
  sources.forEach((s, i) => {
    const h = size(s.value);
    const top = centers[i] - h / 2;
    boxes.push({ node: s, x: end, y: n1(top), w: bar, h: n1(Math.max(h, THIN)) });
    ribbons.push({ id: s.id, node: s, thickness: h, path: path([end, centers[i]], [["left", x + h / 2], ["down", middle]], h, r) });
    x += h;
  });
  boxes.push({ node: null, x: 0, y: middle, w: trunk, h: bar });

  // Groups. The one that leaves first is on the side where it leaves.
  x = trunk;
  y = middle + bar + 14;
  for (const g of flow.groups) {
    const h = size(g.value);
    x -= h;
    const turn = y + Math.max(h / 2, 14);
    const down = second + h / 2;
    boxes.push({ node: g, x: second, y: n1(turn), w: 0, h: 0 });
    let at = Math.max(turn + h / 2 + 2 * r, y + 34);
    const below = at;
    let inside = second + h;
    const children = foldSmall(g.children, least);
    const starts = children.map((c) => {
      const slot = Math.max(row, size(c.value) + 2 * r + 2);
      const center = at + slot / 2;
      at += slot;
      return center;
    });
    ribbons.push({ id: g.id, node: g, thickness: h, path: path([x + h / 2, middle + bar], [["down", turn], ["right", down], ["down", below]], h, r) });
    children.forEach((c, i) => {
      const ch = size(c.value);
      inside -= ch;
      ribbons.push({ id: c.id, node: c, thickness: ch, path: path([inside + ch / 2, below], [["down", starts[i]], ["right", end]], ch, r) });
      boxes.push({ node: c, x: end, y: n1(starts[i] - ch / 2), w: bar, h: n1(Math.max(ch, THIN)) });
    });
    y = at + 14;
  }
  if (flow.left) {
    const h = size(flow.left.value);
    x -= h;
    const to = y + 26;
    ribbons.push({ id: "left", node: flow.left, thickness: h, path: path([x + h / 2, middle + bar], [["down", to]], h, r) });
    boxes.push({ node: flow.left, x: n1(x), y: to, w: n1(Math.max(h, THIN)), h: bar });
    y = to + bar + 22;
  }
  return { width, height: Math.ceil(y), boxes, ribbons, labelX: end + bar + 10, middle, trunk };
}

type Turn = ["down" | "left" | "right", number];

/** A band of one thickness along lines that go straight, with round corners. `r` is the radius on the inside of a corner. */
function path(start: [number, number], turns: Turn[], thickness: number, r: number): string {
  const t = Math.max(thickness, THIN) / 2;
  const points: [number, number][] = [start];
  for (const [way, to] of turns) {
    const [x, y] = points.at(-1)!;
    points.push(way === "down" ? [x, to] : [to, y]);
  }
  const sides: [string[], string[]] = [[], []];
  const dirs = points.slice(1).map(([x, y], i) => [Math.sign(x - points[i][0]), Math.sign(y - points[i][1])]);
  const off = (p: [number, number], d: number[], side: number) => [p[0] - d[1] * t * side, p[1] + d[0] * t * side];
  for (const s of [0, 1]) {
    const side = s ? 1 : -1;
    const out = sides[s];
    out.push(off(points[0], dirs[0], side).map(n1).join(" "));
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b] = [dirs[i - 1], dirs[i]];
      const right = a[0] * b[1] - a[1] * b[0] > 0; // turns clockwise on the screen
      const inner = right === side > 0;
      const radius = inner ? r : r + 2 * t;
      const back = r + t;
      const p1 = off([points[i][0] - a[0] * back, points[i][1] - a[1] * back], a, side).map(n1);
      const p2 = off([points[i][0] + b[0] * back, points[i][1] + b[1] * back], b, side).map(n1);
      out.push(p1.join(" "), `A${n1(radius)} ${n1(radius)} 0 0 ${right ? 1 : 0} ${p2.join(" ")}`);
    }
    out.push(off(points.at(-1)!, dirs.at(-1)!, side).map(n1).join(" "));
  }
  return `M${line(sides[0])}L${back(sides[1])}Z`;
}
const line = (parts: string[]) => parts.map((p, i) => (p.startsWith("A") || !i ? p : `L${p}`)).join("");
/** The other side, in reverse: arcs then turn the other way. */
function back(parts: string[]): string {
  const out: string[] = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (!p.startsWith("A")) out.push(out.length ? `L${p}` : p);
    else {
      const [size, , , , sweep, x, y] = p.slice(1).split(" ");
      out.push(`L${x} ${y}`, `A${size} ${size} 0 0 ${sweep === "1" ? 0 : 1} ${parts[i - 1]}`);
      i--;
    }
  }
  return out.join("");
}
