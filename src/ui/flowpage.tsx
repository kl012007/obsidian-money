import { useMemo, useState } from "preact/hooks";
import { addMonths, dayIn, formatMonth, isMonth, Month, monthOf, monthsBetween } from "../dates";
import { FlowNode, readFlow } from "../flow";
import { money } from "../money";
import { t } from "../strings";
import { MonthPicker } from "./budget";
import { Figure, FlowChart, nodeName } from "./charts";
import { openEntry } from "./entry";
import { Apart, Button, Empty, Field, Money, Segments, Select, SheetHead, Text, useKese } from "./kit";

type Span = "1" | "3" | "12" | "year" | "own";

export function FlowPage() {
  const kese = useKese();
  const { book, version } = kese.store;
  const now = monthOf(kese.today);
  const [mode, setMode] = useState<"actual" | "planned">("actual");
  const [span, setSpan] = useState<Span>("1");
  const [month, setMonth] = useState<Month>(now);
  const [own, setOwn] = useState<[Month, Month]>([addMonths(now, -5), now]);
  const [from, to] = span === "own" ? own : span === "year" ? [`${month.slice(0, 4)}-01`, `${month.slice(0, 4)}-12`] : [addMonths(month, 1 - Number(span)), month];
  const flow = useMemo(() => readFlow(book, from, to, mode), [version, from, to, mode]);
  const show = (v: number) => money(v, book.currency, kese.numbers);

  const pick = (node: FlowNode | null) => {
    const period = { from: `${from}-01`, to: dayIn(to, 31) };
    if (!node) return kese.go({ page: "activity", filter: { ...period, title: title(true) } });
    if (node.kind === "short" || node.kind === "left") return kese.go({ page: "activity", filter: { ...period, title: title(true) } });
    kese.go({ page: "activity", filter: { ...period, categories: node.categories, title: nodeName(kese, node, mode) } });
  };
  const title = (long = false) => (from === to ? formatMonth(from, kese.dates, { month: "long", year: "numeric" }) : `${formatMonth(from, kese.dates, { month: "short", ...(long || from.slice(0, 4) !== to.slice(0, 4) ? { year: "numeric" } : {}) })} – ${formatMonth(to, kese.dates, { month: "short", year: "numeric" })}`);
  const chooseSpan = (s: string) => {
    if (s !== "own") return setSpan(s as Span);
    kese.sheet((close) => <OwnPeriod value={own} onChange={(v) => { setOwn(v); setSpan("own"); }} close={close} />);
  };
  const apart = mode === "actual" ? new Map([...flow.sums.apart.in, ...flow.sums.apart.out]) : new Map<string, number>();
  const rows = [
    ...flow.sources.map((s) => [t.flow.fromLabel, nodeName(kese, s, mode), show(s.value), s.other === null ? "" : show(s.other)]),
    ...flow.groups.flatMap((g) => g.children.map((c) => [nodeName(kese, g, mode), nodeName(kese, c, mode), show(c.value), c.other === null ? "" : show(c.other)])),
    ...(flow.left ? [["", nodeName(kese, flow.left, mode), show(flow.left.value), ""]] : []),
  ];
  const keep = flow.income ? Math.round(((flow.income - flow.spending) / flow.income) * 100) : null;
  return (
    <div class="kese-page kese-flow-page">
      <header class="kese-page-head">
        <h1>{t.pages.flow}</h1>
        <div class="kese-page-tools">
          {span === "own" ? <button type="button" class="kese-months-name" onClick={() => chooseSpan("own")}>{title()}</button> : <MonthPicker month={month} onChange={setMonth} />}
          <Select aria-label={t.flow.period} value={span} onChange={chooseSpan}>
            {(["1", "3", "12", "year", "own"] as Span[]).map((s) => <option key={s} value={s}>{t.flow.spans[s]}</option>)}
          </Select>
          <Segments label={t.flow.mode} value={mode} onChange={setMode} options={[["actual", t.flow.actualMode], ["planned", t.flow.plannedMode]]} />
        </div>
      </header>
      {flow.total === 0 ? (
        mode === "planned" ? <Empty icon="target" title={t.flow.noPlan} text={t.flow.noPlanText}><Button kind="main" onClick={() => kese.go({ page: "budget" })}>{t.budget.set}</Button></Empty> :
        <Empty icon="waves" title={t.flow.empty} text={t.flow.emptyText}><Button kind="main" icon="plus" onClick={() => openEntry(kese)}>{t.entry.title}</Button></Empty>
      ) : (
        <>
          <div class="kese-totals is-flow">
            <div><span>{mode === "actual" ? t.words.income : t.flow.expectedIncome}</span><Money value={flow.income} currency={book.currency} round class="kese-mid" /></div>
            <div><span>{mode === "actual" ? t.words.spending : t.flow.plannedSpending}</span><Money value={flow.spending} currency={book.currency} round class="kese-mid" /></div>
            <div class={flow.spending > flow.income ? "is-bad" : ""}><span>{flow.spending > flow.income ? t.flow.short : mode === "actual" ? t.flow.left : t.flow.leftPlanned}</span><Money value={Math.abs(flow.income - flow.spending)} currency={book.currency} round class="kese-mid" />{keep !== null && keep > 0 && <small>{t.flow.kept(keep)}</small>}</div>
          </div>
          <Apart apart={apart} />
          <Figure class="is-flow" title={title()} head={[t.words.group, t.words.category, mode === "actual" ? t.flow.actualMode : t.flow.plannedMode, mode === "actual" ? t.flow.plannedMode : t.flow.actualMode]} rows={rows}>
            <FlowChart flow={flow} currency={book.currency} onPick={pick} />
          </Figure>
          <p class="kese-hint">{t.flow.hint}</p>
        </>
      )}
    </div>
  );
}

function OwnPeriod({ value, onChange, close }: { value: [Month, Month]; onChange: (v: [Month, Month]) => void; close: () => void }) {
  const [a, setA] = useState(value[0]);
  const [b, setB] = useState(value[1]);
  const fine = isMonth(a) && isMonth(b) && a <= b && monthsBetween(a, b) < 240;
  return (
    <div class="kese-form">
      <SheetHead title={t.flow.spans.own} close={close} />
      <div class="kese-two">
        <Field label={t.words.from}><Text type="month" value={a} placeholder="2026-01" onChange={setA} /></Field>
        <Field label={t.words.to}><Text type="month" value={b} placeholder="2026-12" onChange={setB} /></Field>
      </div>
      <footer class="kese-actions"><Button kind="main" disabled={!fine} onClick={() => (onChange([a, b]), close())}>{t.words.show}</Button></footer>
    </div>
  );
}
