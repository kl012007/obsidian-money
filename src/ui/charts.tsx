import { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Day, formatDay, formatMonth, Month } from "../dates";
import { Across, Box, drawAcross, drawDown, Flow, FlowNode, River } from "../flow";
import { money, moneyShort } from "../money";
import { t } from "../strings";
import { cls, Icon, useKese, useWidth } from "./kit";

/** A chart with its title, legend, and the same numbers as a table. */
export function Figure({ title, legend, head, rows, children, class: extra }: { title?: ComponentChildren; legend?: { name: string; tone: string; line?: boolean }[]; head: string[]; rows: (string | ComponentChildren)[][]; children: ComponentChildren; class?: string }) {
  const [table, setTable] = useState(false);
  return (
    <figure class={cls("kese-figure", extra)}>
      <figcaption>
        {title && <span class="kese-figure-title">{title}</span>}
        {legend && !table && (
          <span class="kese-legend">
            {legend.map((l) => (
              <span key={l.name}>
                <i class={cls(`is-${l.tone}`, l.line && "is-line")} />
                {l.name}
              </span>
            ))}
          </span>
        )}
        <button type="button" class="kese-figure-switch" aria-pressed={table} aria-label={t.charts.table} onClick={() => setTable(!table)}>
          <Icon name={table ? "chart-no-axes-column" : "table-2"} />
        </button>
      </figcaption>
      {table ? (
        <div class="kese-table-wrap">
          <table class="kese-table">
            <thead>
              <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>{r.map((c, j) => (j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </figure>
  );
}

export function Tip({ x, y, width, title, rows }: { x: number; y: number; width: number; title: string; rows: { name: string; value: string; tone?: string }[] }) {
  return (
    <div class="kese-tip" style={{ left: `${Math.min(Math.max(x, 84), Math.max(84, width - 84))}px`, top: `${y}px` }}>
      <small>{title}</small>
      {rows.map((r) => (
        <span key={r.name}>
          {r.tone && <i class={`is-${r.tone}`} />}
          <b>{r.value}</b> {r.name}
        </span>
      ))}
    </div>
  );
}

/** Round numbers for an axis: 0, 20K, 40K. */
export function ticks(low: number, high: number, about = 3): number[] {
  const span = high - low || 1;
  const rough = span / about;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * unit).find((s) => s >= rough) ?? rough;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

export function MonthColumns({ data, currency, now, onPick }: { data: { month: Month; income: number; spending: number }[]; currency: string; now: Month; onPick: (month: Month) => void }) {
  const kese = useKese();
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [hover, setHover] = useState(-1);
  const [height, left, bottom, top] = [190, 46, 24, 10];
  const marks = ticks(0, Math.max(1, ...data.map((d) => Math.max(d.income, d.spending))));
  const max = marks.at(-1)!;
  const y = (v: number) => top + (1 - Math.max(0, v) / max) * (height - top - bottom);
  const slot = (width - left) / data.length;
  const bar = Math.min(18, Math.max(3, slot * 0.3));
  const column = (x: number, v: number) => {
    const h = y(0) - y(v);
    const r = Math.min(4, h, bar / 2);
    return `M${x} ${y(0)}V${y(v) + r}Q${x} ${y(v)} ${x + r} ${y(v)}H${x + bar - r}Q${x + bar} ${y(v)} ${x + bar} ${y(v) + r}V${y(0)}Z`;
  };
  const d = data[hover];
  return (
    <div class="kese-chart" ref={ref} onPointerLeave={() => setHover(-1)}>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={t.charts.trend}>
          {marks.map((m) => (
            <g key={m}>
              <line class={m ? "kese-grid" : "kese-base"} x1={left} x2={width} y1={y(m)} y2={y(m)} />
              <text class="kese-axis" x={left - 8} y={y(m) + 3.5} text-anchor="end">
                {moneyShort(m, currency, kese.numbers)}
              </text>
            </g>
          ))}
          {data.map((m, i) => {
            const x = left + slot * i + slot / 2;
            return (
              <g
                key={m.month}
                class={cls("kese-columns", hover >= 0 && hover !== i && "is-dim")}
                tabIndex={0}
                role="button"
                aria-label={`${formatMonth(m.month, kese.dates)}: ${t.words.income} ${money(m.income, currency, kese.numbers)}, ${t.words.spending} ${money(m.spending, currency, kese.numbers)}`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(-1)}
                onClick={() => onPick(m.month)}
                onKeyDown={(e) => e.key === "Enter" && onPick(m.month)}
              >
                <rect x={left + slot * i} y={0} width={slot} height={height} fill="transparent" />
                {m.income > 0 && <path class="is-in" d={column(x - bar - 1, m.income)} />}
                {m.spending > 0 && <path class="is-out" d={column(x + 1, m.spending)} />}
                {(slot > 26 || i % 2 === (data.length - 1) % 2) && (
                  <text class={cls("kese-axis", m.month === now && "is-now")} x={x} y={height - 6} text-anchor="middle">
                    {formatMonth(m.month, kese.dates, { month: slot > 34 ? "short" : "narrow" })}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {d && (
        <Tip
          x={left + slot * hover + slot / 2}
          y={y(Math.max(d.income, d.spending)) - 8}
          width={width}
          title={formatMonth(d.month, kese.dates)}
          rows={[
            { name: t.words.income, value: money(d.income, currency, kese.numbers, { round: true }), tone: "in" },
            { name: t.words.spending, value: money(d.spending, currency, kese.numbers, { round: true }), tone: "out" },
          ]}
        />
      )}
    </div>
  );
}

/** One line over time, with a soft area under it. */
export function Line({ data, currency, name, height = 150, tone = "main", limit, axis = true, step }: { data: { day: Day; value: number }[]; currency: string; name: string; height?: number; tone?: string; limit?: { value: number; name: string }; axis?: boolean; step?: boolean }) {
  const kese = useKese();
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [hover, setHover] = useState(-1);
  const [left, bottom, top] = axis ? [46, 22, 12] : [0, 6, 10];
  const values = data.map((d) => d.value).concat(limit ? [limit.value] : []);
  const marks = ticks(Math.min(0, ...values), Math.max(1, ...values), 3);
  const [low, high] = axis ? [marks[0], marks.at(-1)!] : [Math.min(...values), Math.max(...values)];
  const y = (v: number) => top + (1 - (v - low) / (high - low || 1)) * (height - top - bottom);
  const x = (i: number) => left + 5 + (i / Math.max(1, data.length - 1)) * (width - left - 10);
  const points = data.map((d, i) => `${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`);
  const line = `M${step ? points.map((p, i) => (i ? `H${p.split(" ")[0]}V${p.split(" ")[1]}` : p)).join("") : points.join("L")}`;
  const floor = axis ? y(Math.max(0, low)) : height;
  const d = data[hover];
  const find = (e: PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    setHover(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - box.left - left - 5) / (width - left - 10)) * (data.length - 1)))));
  };
  const everyX = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((width - left) / 74))));
  return (
    <div
      class={cls("kese-chart", `is-${tone}`)}
      ref={ref}
      tabIndex={0}
      role="img"
      aria-label={`${name}: ${money(data.at(-1)?.value ?? 0, currency, kese.numbers)}`}
      onPointerMove={find}
      onPointerDown={find}
      onPointerLeave={() => setHover(-1)}
      onKeyDown={(e) => {
        const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (by) setHover((h) => Math.max(0, Math.min(data.length - 1, (h < 0 ? data.length - 1 : h) + by)));
      }}
      onBlur={() => setHover(-1)}
    >
      {width > 0 && data.length > 0 && (
        <svg width={width} height={height} aria-hidden="true">
          {axis &&
            marks.map((m) => (
              <g key={m}>
                <line class={m ? "kese-grid" : "kese-base"} x1={left} x2={width} y1={y(m)} y2={y(m)} />
                <text class="kese-axis" x={left - 8} y={y(m) + 3.5} text-anchor="end">
                  {moneyShort(m, currency, kese.numbers)}
                </text>
              </g>
            ))}
          <path class="kese-area" d={`${line}L${x(data.length - 1)} ${floor}L${x(0)} ${floor}Z`} />
          <path class="kese-line" d={line} />
          {limit && (
            <g>
              <line class="kese-limit" x1={left} x2={width} y1={y(limit.value)} y2={y(limit.value)} />
              <text class="kese-axis" x={width - 2} y={y(limit.value) - 5} text-anchor="end">
                {limit.name} {moneyShort(limit.value, currency, kese.numbers)}
              </text>
            </g>
          )}
          {axis &&
            data.map(
              (p, i) =>
                (data.length - 1 - i) % everyX === 0 && (
                  <text key={p.day} class="kese-axis" x={x(i)} y={height - 5} text-anchor={i === data.length - 1 ? "end" : i ? "middle" : "start"}>
                    {formatDay(p.day, kese.dates, { month: "short", ...(p.day.slice(5, 7) === "01" ? { year: "2-digit" } : {}) })}
                  </text>
                )
            )}
          {d && <line class="kese-cross" x1={x(hover)} x2={x(hover)} y1={top} y2={height - bottom} />}
          <circle class="kese-dot" r={4.5} cx={x(d ? hover : data.length - 1)} cy={y((d ?? data.at(-1)!).value)} />
        </svg>
      )}
      {d && <Tip x={x(hover)} y={y(d.value) - 12} width={width} title={formatDay(d.day, kese.dates)} rows={[{ name, value: money(d.value, currency, kese.numbers), tone }]} />}
    </div>
  );
}

export function nodeName(kese: ReturnType<typeof useKese>, node: FlowNode, mode: Flow["mode"]): string {
  const { book } = kese.store;
  const category = (id: string) => book.categories.get(id)?.name || t.words.noCategory;
  if (node.merged) return t.flow.small(node.merged);
  switch (node.kind) {
    case "source":
      return node.id.startsWith("back-") ? t.flow.refunds(category(node.categories[0])) : category(node.categories[0]);
    case "short":
      return mode === "actual" ? t.flow.short : t.flow.shortPlanned;
    case "left":
      return mode === "actual" ? t.flow.left : t.flow.leftPlanned;
    case "group":
      return book.groups.get(node.id.slice(6))?.name || t.words.noGroup;
    default:
      return category(node.categories[0]);
  }
}

const isOver = (flow: Flow, n: FlowNode) => flow.mode === "actual" && n.kind === "category" && n.other !== null && n.value > n.other;

const px = (style: Record<string, string | number>) => Object.fromEntries(Object.entries(style).map(([k, v]) => [k, typeof v === "number" ? `${v}px` : v]));

/** The flow from income to categories. On a narrow screen it runs from top to bottom. */
export function FlowChart({ flow, currency, onPick }: { flow: Flow; currency: string; onPick: (node: FlowNode | null) => void }) {
  const kese = useKese();
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [hover, setHover] = useState<string | null>(null);
  const narrow = width < 680;
  const [space, setSpace] = useState(560);
  // The whole chart should be on the screen at once.
  useLayoutEffect(() => {
    const scroller = ref.current?.closest(".kese-scroll");
    if (!scroller) return;
    const measure = () => {
      const top = ref.current!.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setSpace(Math.round(Math.max(400, Math.min(860, scroller.clientHeight - top - 24))));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(scroller);
    return () => watch.disconnect();
  }, []);
  const picture = useMemo(() => (width ? (narrow ? drawDown(flow, width) : drawAcross(flow, width, space)) : null), [flow, width, narrow, space]);
  const tight = !narrow && !!(picture as Across | null)?.tight;
  /** A group lights up with its categories, and a category with its group. */
  const lit = (n: FlowNode) => {
    if (!hover) return true;
    if (n.id === hover) return true;
    const group = flow.groups.find((g) => g.id === hover || g.children.some((c) => c.id === hover) || (hover.startsWith("small-") && g.children.some((c) => hover === `small-${c.id}`)));
    if (!group) return false;
    return n.id === group.id || (hover === group.id && n.kind === "category" && n.categories.every((c) => group.categories.includes(c)));
  };
  const show = (v: number) => money(v, currency, kese.numbers, { round: true });
  const say = (n: FlowNode) => `${nodeName(kese, n, flow.mode)}: ${show(n.value)}`;
  const target = (n: FlowNode | null) => ({
    onPointerEnter: () => n && setHover(n.id),
    onPointerLeave: () => setHover(null),
    onFocus: () => n && setHover(n.id),
    onBlur: () => setHover(null),
    onClick: () => onPick(n),
  });
  const total = flow.mode === "actual" ? (flow.income >= flow.spending ? t.flow.cameIn : t.flow.wentOut) : t.flow.planned;

  const label = (box: Box) => {
    const { node } = box;
    const river = narrow ? (picture as River) : null;
    if (!node) {
      return river ? (
        <button type="button" key="total" class="kese-flow-label is-total" style={px({ left: river.trunk + 14, top: river.middle + 2, width: width - river.trunk - 14 })} {...target(null)}>
          <strong>{show(flow.total)}</strong>
          <span>{total}</span>
        </button>
      ) : (
        <button type="button" key="total" class="kese-flow-label is-total" style={px({ left: box.x + 3, top: box.y - 6, transform: "translate(-50%, -100%)" })} {...target(null)}>
          <strong>{show(flow.total)}</strong>
          <span>{total}</span>
        </button>
      );
    }
    const over = isOver(flow, node);
    const second =
      flow.mode === "actual"
        ? node.other !== null && node.kind !== "group" ? (over ? t.flow.over(show(node.value - node.other)) : t.flow.of(show(node.other))) : flow.total ? `${Math.round((node.value / flow.total) * 100)}%` : ""
        : node.other !== null ? t.flow.actual(show(node.other)) : "";
    const middle = box.y + box.h / 2;
    let style: Record<string, string | number>;
    if (river) {
      style =
        node.kind === "group" ? { left: river.labelX, top: middle, transform: "translateY(-50%)", width: width - river.labelX } :
        node.kind === "left" ? { left: Math.max(box.x + box.w + 14, 0), top: box.y + box.h / 2 - 8, transform: "translateY(-50%)", width: width - box.x - box.w - 14 } :
        { left: river.labelX, top: middle, transform: "translateY(-50%)", width: width - river.labelX };
    } else {
      const outside = node.kind === "category" || node.kind === "left";
      style =
        node.kind === "source" || node.kind === "short" ? { right: width - box.x + 10, top: middle, transform: "translateY(-50%)", maxWidth: box.x - 10 } :
        outside ? { left: box.x + box.w + 10, top: middle, transform: "translateY(-50%)", maxWidth: width - box.x - box.w - 10 } :
        // On a wide band the name is on it, otherwise above it.
        box.h > 30 ? { left: box.x + box.w + 10, top: middle, transform: "translateY(-50%)", maxWidth: 210 } : { left: box.x, top: box.y - 1, transform: "translateY(-100%)", maxWidth: 210 };
    }
    return (
      <button type="button" key={node.id} class={cls("kese-flow-label", `is-${node.kind}`, over && "is-over", !lit(node) && "is-dim", !river && (node.kind === "source" || node.kind === "short") && "is-right")} style={px(style)} {...target(node)}>
        <span class="kese-flow-name">
          {(over || node.kind === "short") && <Icon name="triangle-alert" />}
          {nodeName(kese, node, flow.mode)}
        </span>
        <span class="kese-flow-value">
          <strong>{show(node.value)}</strong> {second && <em>{second}</em>}
        </span>
      </button>
    );
  };

  return (
    <div class={cls("kese-flow", narrow && "is-narrow", tight && "is-tight")} ref={ref} style={{ height: `${picture?.height ?? 0}px` }}>
      {picture && (
        <>
          <svg width={width} height={picture.height} role="group" aria-label={t.flow.title} key={`${flow.mode}-${narrow}`}>
            <defs>
              <pattern id="kese-missing" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="3" height="7" />
              </pattern>
            </defs>
            {picture.ribbons.map((r) => (
              <path key={r.id} class={cls("kese-ribbon", `is-${r.node.kind}`, !lit(r.node) && "is-dim", hover && lit(r.node) && "is-lit")} data-color={r.node.color} d={r.path} {...target(r.node)}>
                <title>{say(r.node)}</title>
              </path>
            ))}
            {picture.boxes.map((b) => b.w > 0 && <rect key={b.node?.id ?? "total"} class={cls("kese-node", `is-${b.node?.kind ?? "total"}`)} data-color={b.node?.color} x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(2.5, b.h / 2)} />)}
          </svg>
          {picture.boxes.map(label)}
        </>
      )}
    </div>
  );
}
