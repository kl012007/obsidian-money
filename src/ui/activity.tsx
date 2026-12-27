import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tx } from "../book";
import { sumsOf } from "../budget";
import type { Filter, Kese } from "../context";
import { addDays, addMonths, monthOf } from "../dates";
import { plainAmount } from "../money";
import { t } from "../strings";
import { openEntry } from "./entry";
import { Apart, Button, cls, Empty, Field, Icon, Money, Segments, Select, SheetHead, Text, useKese } from "./kit";
import { TxDays } from "./lists";

const fold = (s: string) => s.toLocaleLowerCase("tr").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ı", "i");

export function filterTxs(kese: Kese, filter: Filter): Tx[] {
  const { book } = kese.store;
  const words = fold(filter.text ?? "").split(/\s+/).filter(Boolean);
  // With "month by month", an older purchase counts in this period because of its instalments.
  const counted = filter.categories && filter.from && filter.to && book.spread ? new Set(sumsOf(book, monthOf(filter.from), monthOf(filter.to)).txs) : null;
  return book.txs.filter((tx) => {
    const { sum } = tx;
    if (filter.type && sum.type !== filter.type && !(filter.type === "expense" && sum.type === "refund")) return false;
    if (filter.account && ![sum.account, sum.to].some((id) => id && (id === filter.account || book.purse(id) === filter.account))) return false;
    if (filter.categories && (sum.type === "transfer" || sum.type === "adjust" || !filter.categories.includes(tx.category))) return false;
    if (counted) {
      if (!counted.has(tx)) return false;
    } else if ((filter.from && tx.date < filter.from) || (filter.to && tx.date > filter.to)) return false;
    if (!words.length) return true;
    const text = fold([tx.payee, tx.note, tx.tags.map((x) => `#${x}`).join(" "), book.categories.get(tx.category)?.name, book.accounts.get(sum.account)?.name, book.accounts.get(sum.to ?? "")?.name, plainAmount(sum.amount, sum.currency), plainAmount(sum.amount, sum.currency, ",")].join("\n"));
    return words.every((w) => text.includes(w));
  });
}

export function Activity({ filter, onFilter }: { filter: Filter; onFilter: (f: Filter) => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const [count, setCount] = useState(60);
  const end = useRef<HTMLDivElement>(null);
  const list = useMemo(() => filterTxs(kese, filter), [kese.store.version, filter]);
  useEffect(() => setCount(60), [filter]);
  useEffect(() => {
    if (!end.current || count >= list.length) return;
    const watch = new IntersectionObserver(([e]) => e.isIntersecting && setCount((n) => n + 60), { rootMargin: "400px" });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [count, list.length]);

  const set = (more: Partial<Filter>) => onFilter({ ...filter, title: undefined, ...more });
  const active = [filter.type, filter.account, filter.categories, filter.from || filter.to].filter(Boolean).length;
  const { value: spent, apart: a1 } = book.total(list.filter((x) => x.sum.type === "expense" || x.sum.type === "refund").map(({ sum }) => ({ value: sum.type === "expense" ? sum.amount : -sum.amount, currency: sum.currency })));
  const { value: income, apart: a2 } = book.total(list.filter((x) => x.sum.type === "income").map(({ sum }) => ({ value: sum.amount, currency: sum.currency })));
  const narrowed = active > 0 || !!filter.text;

  return (
    <div class="kese-page is-list">
      <header class="kese-page-head">
        <h1>{filter.title ?? t.pages.activity}</h1>
        <div class="kese-page-tools">
          <label class="kese-search">
            <Icon name="search" />
            <input type="search" placeholder={t.activity.search} value={filter.text ?? ""} onInput={(e) => set({ text: e.currentTarget.value, title: filter.title })} />
          </label>
          <Button icon="sliders-horizontal" label={t.activity.filter} class={cls(active > 0 && "is-on")} onClick={() => filterForm(kese, filter, onFilter)}>{active ? String(active) : undefined}</Button>
        </div>
      </header>
      {narrowed && list.length > 0 && (
        <div class="kese-sumline">
          <span>{t.activity.count(list.length)}</span>
          {spent !== 0 && <span>{t.words.spending} <Money value={spent} currency={book.currency} /></span>}
          {income !== 0 && <span>{t.words.income} <Money value={income} currency={book.currency} /></span>}
          <Apart apart={new Map([...a1, ...a2])} short />
          <button type="button" class="kese-link" onClick={() => onFilter({})}>{t.activity.clear}</button>
        </div>
      )}
      {!list.length ? (
        narrowed ? (
          <Empty icon="search-x" title={t.activity.nothing} text={t.activity.nothingText}><Button onClick={() => onFilter({})}>{t.activity.clear}</Button></Empty>
        ) : (
          <Empty icon="receipt" title={t.activity.empty} text={t.activity.emptyText}><Button kind="main" icon="plus" onClick={() => openEntry(kese)}>{t.entry.title}</Button></Empty>
        )
      ) : (
        <TxDays txs={list.slice(0, count)} />
      )}
      <div ref={end} />
    </div>
  );
}

function filterForm(kese: Kese, filter: Filter, onFilter: (f: Filter) => void): void {
  kese.sheet((close) => <FilterForm filter={filter} onFilter={onFilter} close={close} />);
}
function FilterForm({ filter, onFilter, close }: { filter: Filter; onFilter: (f: Filter) => void; close: () => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const [f, setF] = useState<Filter>({ ...filter, title: undefined });
  const set = (more: Partial<Filter>) => setF({ ...f, ...more });
  const month = monthOf(kese.today);
  const ranges: [string, string, string][] = [
    [t.periods.all, "", ""],
    [t.periods.month, `${month}-01`, addDays(`${addMonths(month, 1)}-01`, -1)],
    [t.periods.last, `${addMonths(month, -1)}-01`, addDays(`${month}-01`, -1)],
    [t.periods.year, `${month.slice(0, 4)}-01-01`, `${month.slice(0, 4)}-12-31`],
  ];
  return (
    <div class="kese-form">
      <SheetHead title={t.activity.filter} close={close} />
      <Segments label={t.entry.kind} value={f.type ?? ""} onChange={(type) => set({ type: type || undefined })} options={[["", t.words.all], ["expense", t.words.spending], ["income", t.words.income], ["transfer", t.types.transfer]]} />
      <div class="kese-pills">
        {ranges.map(([name, from, to]) => <button type="button" key={name} class={cls("kese-pill", (f.from ?? "") === from && (f.to ?? "") === to && "is-on")} onClick={() => set({ from: from || undefined, to: to || undefined })}>{name}</button>)}
      </div>
      <div class="kese-two">
        <Field label={t.words.from}><Text type="date" value={f.from ?? ""} onChange={(v) => set({ from: v || undefined })} /></Field>
        <Field label={t.words.to}><Text type="date" value={f.to ?? ""} onChange={(v) => set({ to: v || undefined })} /></Field>
      </div>
      <Field label={t.words.account}>
        <Select value={f.account ?? ""} onChange={(v) => set({ account: v || undefined })}>
          <option value="">{t.words.all}</option>
          {[...book.accounts.values()].map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Field>
      <div class="kese-field">
        <span class="kese-field-name">{t.words.category}</span>
        <div class="kese-pick is-small">
          {[...book.categories.values()].map((c) => {
            const on = !!f.categories?.includes(c.id);
            return (
              <button type="button" key={c.id} aria-pressed={on} class={cls("kese-cat", on && "is-on")} data-color={c.kind === "income" ? "in" : book.groupOf(c.id).color} onClick={() => { const next = on ? f.categories!.filter((x) => x !== c.id) : [...(f.categories ?? []), c.id]; set({ categories: next.length ? next : undefined }); }}>
                <Icon name={c.icon} />
                <span>{c.name}</span>
              </button>
            );
          })}
        </div>
      </div>
      <footer class="kese-actions">
        <Button onClick={() => (onFilter({ text: filter.text }), close())}>{t.activity.clear}</Button>
        <Button kind="main" onClick={() => (onFilter(f), close())}>{t.activity.show(filterTxs(kese, f).length)}</Button>
      </footer>
    </div>
  );
}
