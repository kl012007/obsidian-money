import { useRef, useState } from "preact/hooks";
import type { Kese } from "../context";
import { Column, COLUMNS, DateOrder, decodeText, exportCsv, guessColumns, guessOrder, ImportOptions, parseCsv, planImport } from "../csv";
import { formatDay } from "../dates";
import { isCurrency, isRate, money } from "../money";
import { nextDay } from "../recurring";
import { type Language, t } from "../strings";
import { openEntry } from "./entry";
import { categoryForm, CurrencySelect, groupForm } from "./forms";
import { Button, cls, confirm, Empty, Field, Icon, Money, Section, Select, SheetHead, Switch, Text, useKese } from "./kit";
import { syncState } from "./devices";

const PARTS = ["recurring", "categories", "rates", "import", "settings"] as const;
const PART_ICON = { recurring: "repeat", categories: "shapes", rates: "coins", import: "table-2", settings: "settings-2" };

export function More({ id }: { id?: string }) {
  const kese = useKese();
  const part = PARTS.find((p) => p === id);
  const state = syncState(kese);
  if (!part) {
    return (
      <div class="kese-page is-reading">
        <header class="kese-page-head"><h1>{t.pages.more}</h1></header>
        <nav class="kese-menu">
          <button type="button" onClick={() => kese.go({ page: "budget" })}><Icon name="target" /><span>{t.pages.budget}<small>{t.more.budgetText}</small></span><Icon name="chevron-right" /></button>
          <button type="button" onClick={() => kese.go({ page: "devices" })}><Icon name="radio-tower" /><span>{t.pages.devices}<small>{state?.text ?? t.more.devicesText}</small></span><Icon name="chevron-right" /></button>
          {PARTS.map((p) => (
            <button type="button" key={p} onClick={() => kese.go({ page: "more", id: p })}><Icon name={PART_ICON[p]} /><span>{t.more.parts[p][0]}<small>{t.more.parts[p][1]}</small></span><Icon name="chevron-right" /></button>
          ))}
        </nav>
        <p class="kese-hint">{t.more.disclaimer}</p>
      </div>
    );
  }
  const Part = { recurring: Recurring, categories: Categories, rates: Rates, import: ImportExport, settings: Settings }[part];
  return (
    <div class="kese-page is-reading">
      <header class="kese-page-head">
        <Button icon="arrow-left" kind="ghost" label={t.words.back} onClick={() => kese.go({ page: "more" })} />
        <h1>{t.more.parts[part][0]}</h1>
      </header>
      <Part />
    </div>
  );
}

function Recurring() {
  const kese = useKese();
  const { book } = kese.store;
  const all = [...book.rules.values()].map((rule) => ({ rule, next: nextDay(rule, kese.today) })).sort((a, b) => ((a.next ?? "9") < (b.next ?? "9") ? -1 : 1));
  const row = ({ rule, next }: (typeof all)[number]) => {
    const category = book.categories.get(rule.category);
    return (
      <button type="button" key={rule.id} class="kese-row" onClick={() => openEntry(kese, {}, undefined, rule)}>
        <span class="kese-bubble" data-color={rule.sum.type === "income" ? "in" : book.groupOf(rule.category).color}><Icon name={category?.icon || "repeat"} /></span>
        <span class="kese-row-text">
          <span class="kese-row-title">{rule.payee || category?.name || t.types[rule.sum.type]}</span>
          <small>{rule.step > 1 ? t.more.everyNth(rule.step, rule.every) : t.entry.every[rule.every](1)} · {book.accounts.get(rule.sum.account)?.name ?? t.words.gone} · {next ? t.more.next(formatDay(next, kese.dates, { day: "numeric", month: "short" })) : t.more.ended}</small>
        </span>
        <span class={cls("kese-row-value", rule.sum.type === "income" && "is-in")}><Money value={rule.sum.type === "expense" ? -rule.sum.amount : rule.sum.amount} plus={rule.sum.type === "income"} currency={rule.sum.currency} /></span>
      </button>
    );
  };
  if (!all.length) return <Empty icon="repeat" title={t.more.noRules} text={t.more.noRulesText}><Button kind="main" icon="plus" onClick={() => openEntry(kese)}>{t.entry.title}</Button></Empty>;
  return (
    <>
      <p class="kese-say">{t.more.rulesText}</p>
      <Section>{all.filter((x) => x.next).map(row)}</Section>
      {all.some((x) => !x.next) && <Section title={t.more.ended}>{all.filter((x) => !x.next).map(row)}</Section>}
    </>
  );
}

function Categories() {
  const kese = useKese();
  const { book } = kese.store;
  const all = [...book.categories.values()];
  const chips = (list: typeof all, kind: "income" | "expense") => (
    <div class="kese-pick is-small">
      {list.map((c) => <button type="button" key={c.id} class={cls("kese-cat", c.archived && "is-archived")} data-color={kind === "income" ? "in" : book.groupOf(c.id).color} onClick={() => categoryForm(kese, c, kind)}><Icon name={c.icon} /><span>{c.name}</span></button>)}
    </div>
  );
  return (
    <>
      <div class="kese-pills">
        <Button icon="plus" onClick={() => categoryForm(kese, undefined, "expense")}>{t.forms.newCategory}</Button>
        <Button icon="plus" onClick={() => categoryForm(kese, undefined, "income")}>{t.forms.newIncome}</Button>
        <Button icon="plus" onClick={() => groupForm(kese)}>{t.forms.newGroup}</Button>
      </div>
      {[...book.groups.values()].map((g) => (
        <Section key={g.id} title={<><i class="kese-group-dot" data-color={g.color} />{g.name}</>} action={<Button icon="pencil" kind="ghost" label={t.forms.editGroup} onClick={() => groupForm(kese, g)} />}>
          {chips(all.filter((c) => c.kind === "expense" && c.group === g.id && !c.archived), "expense")}
        </Section>
      ))}
      {all.some((c) => c.kind === "expense" && !c.archived && !book.groups.has(c.group)) && <Section title={t.words.noGroup}>{chips(all.filter((c) => c.kind === "expense" && !c.archived && !book.groups.has(c.group)), "expense")}</Section>}
      <Section title={t.words.income}>{chips(all.filter((c) => c.kind === "income" && !c.archived), "income")}</Section>
      {all.some((c) => c.archived) && <Section title={t.accounts.archived(all.filter((c) => c.archived).length)}>{chips(all.filter((c) => c.archived), "expense")}</Section>}
    </>
  );
}

function Rates() {
  const kese = useKese();
  const { book } = kese.store;
  const used = new Set([...book.accounts.values()].map((a) => a.currency));
  for (const r of book.rates.values()) if (r.to === book.currency) used.add(r.from);
  used.delete(book.currency);
  const [more, setMore] = useState("");
  const list = [...used, ...(isCurrency(more) && more !== book.currency && !used.has(more) ? [more] : [])];
  return (
    <>
      <p class="kese-say">{t.more.ratesText(book.currency)}</p>
      {list.map((c) => <RateRow key={c} from={c} />)}
      <Field label={t.more.addRate}><CurrencySelect value={more} onChange={setMore} /></Field>
    </>
  );
}
function RateRow({ from }: { from: string }) {
  const kese = useKese();
  const { book } = kese.store;
  const id = `rate:${from}-${book.currency}`;
  const saved = book.rates.get(id);
  const [text, setText] = useState(saved?.rate ?? "");
  const plain = text.trim().replace(",", ".");
  return (
    <form class="kese-rate" onSubmit={(e) => { e.preventDefault(); if (isRate(plain)) kese.change([{ id, set: { rate: plain, day: kese.today, del: false } }], t.entry.saved); }}>
      <button type="submit" hidden />
      <span>1 {from} =</span>
      <Text value={text} inputMode="decimal" placeholder="0.00" aria-label={t.more.rateOf(from)} onChange={setText} />
      <span>{book.currency}</span>
      <Button kind={isRate(plain) && plain !== saved?.rate ? "main" : "plain"} disabled={!isRate(plain) || plain === saved?.rate} onClick={() => kese.change([{ id, set: { rate: plain, day: kese.today, del: false } }], t.entry.saved)}>{t.words.save}</Button>
      <small>{saved?.day ? t.more.rateFrom(formatDay(saved.day, kese.dates)) : t.more.noRate}</small>
      {saved && <Button icon="x" kind="ghost" label={t.words.delete} onClick={() => { setText(""); kese.change([{ id, set: { del: true } }], t.entry.deleted); }} />}
    </form>
  );
}

function ImportExport() {
  const kese = useKese();
  const input = useRef<HTMLInputElement>(null);
  const { book } = kese.store;
  const read = async (file: File | undefined) => {
    if (!file) return;
    const rows = parseCsv(decodeText(await file.arrayBuffer()));
    if (rows.length < 2 || rows[0].length < 2) return kese.notify(t.importing.noTable);
    kese.sheet((close) => <ImportForm rows={rows} name={file.name} close={close} />, { wide: true });
  };
  return (
    <>
      <Section title={t.importing.title}>
        <p class="kese-say">{t.importing.text}</p>
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
        <Button kind="main" icon="file-up" onClick={() => input.current?.click()}>{t.importing.choose}</Button>
      </Section>
      <Section title={t.exporting.title}>
        <p class="kese-say">{t.exporting.text(kese.local.folder)}</p>
        <Button icon="file-down" disabled={!book.txs.length} onClick={() => void exportAll(kese)}>{t.exporting.run(book.txs.length)}</Button>
      </Section>
    </>
  );
}
export async function exportAll(kese: Kese): Promise<void> {
  try {
    const path = await kese.saveFile(`${kese.today} transactions.csv`, exportCsv(kese.store.book, kese.numbers));
    kese.notify(t.exporting.done(path));
  } catch (e) {
    kese.notify(t.exporting.failed((e as Error).message));
  }
}

function ImportForm({ rows, name, close }: { rows: string[][]; name: string; close: () => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const [header, ...body] = rows;
  const [columns, setColumns] = useState<(Column | "")[]>(() => guessColumns(header));
  const dates = body.map((r) => r[columns.indexOf("date")] ?? "");
  const [order, setOrder] = useState<DateOrder>(() => guessOrder(dates, kese.numbers));
  const [account, setAccount] = useState(book.usable.accounts().find((a) => a.kind === "bank")?.id ?? book.usable.accounts()[0]?.id ?? "");
  const amounts = body.map((r) => r[columns.indexOf("amount")] ?? "").filter(Boolean);
  const [spending, setSpending] = useState(() => amounts.length > 0 && !amounts.some((a) => /^[(\-−]/.test(a.trim())));
  const options: ImportOptions = { columns, order, account, positiveIsSpending: spending, locale: kese.numbers };
  const ready = columns.includes("date") && (columns.includes("amount") || columns.includes("out") || columns.includes("in"));
  const plan = ready ? planImport(book, body, options) : null;
  const run = () => {
    if (!plan) return;
    kese.change(plan.edits, t.importing.done(plan.added));
    close();
  };
  return (
    <div class="kese-form">
      <SheetHead title={t.importing.heading(name)} close={close} />
      <div class="kese-table-wrap">
        <table class="kese-table is-import">
          <thead>
            <tr>
              {header.map((h, i) => (
                <th key={i}>
                  <span>{h}</span>
                  <Select value={columns[i]} aria-label={t.importing.columnFor(h)} onChange={(v) => setColumns(columns.map((c, j) => (j === i ? (v as Column) : c === v ? "" : c)))}>
                    <option value="">{t.importing.ignore}</option>
                    {COLUMNS.map((c) => <option key={c} value={c}>{t.importing.columns[c]}</option>)}
                  </Select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{body.slice(0, 4).map((r, i) => <tr key={i}>{header.map((_, j) => <td key={j} class={cls(!columns[j] && "is-ignored")}>{r[j]}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div class="kese-two">
        <Field label={t.importing.account} hint={columns.includes("account") ? t.importing.accountHint : undefined}>
          <Select value={account} onChange={setAccount}>{book.usable.accounts().map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</Select>
        </Field>
        <Field label={t.importing.order}>
          <Select value={order} onChange={(v) => setOrder(v as DateOrder)}>
            <option value="dmy">31.12.2026</option>
            <option value="mdy">12/31/2026</option>
            <option value="ymd">2026-12-31</option>
          </Select>
        </Field>
      </div>
      {columns.includes("amount") && !columns.includes("type") && <Switch on={spending} onChange={setSpending} label={t.importing.positive} hint={t.importing.positiveHint} />}
      {!plan ? <p class="kese-warning"><Icon name="triangle-alert" />{t.importing.needs}</p> : (
        <div class="kese-plan">
          <p><strong>{t.importing.adds(plan.added)}</strong> {plan.already > 0 && t.importing.already(plan.already)}</p>
          {plan.newAccounts.length > 0 && <p>{t.importing.newAccounts(plan.newAccounts.join(", "))}</p>}
          {plan.newCategories.length > 0 && <p>{t.importing.newCategories(plan.newCategories.join(", "))}</p>}
          {plan.skipped.length > 0 && (
            <details>
              <summary>{t.importing.skipped(plan.skipped.length)}</summary>
              <ul>{plan.skipped.slice(0, 50).map((s) => <li key={s.row}>{t.importing.row(s.row, s.why)}</li>)}</ul>
            </details>
          )}
        </div>
      )}
      <footer class="kese-actions">
        <Button onClick={close}>{t.words.cancel}</Button>
        <Button kind="main" disabled={!plan?.added} onClick={run}>{t.importing.run(plan?.added ?? 0)}</Button>
      </footer>
    </div>
  );
}

function Settings() {
  const kese = useKese();
  const { book, records } = kese.store;
  const [folder, setFolder] = useState(kese.local.folder);
  const [next, setNext] = useState(book.currency);
  return (
    <>
      <Section title={t.settings.shared}>
        <Field label={t.settings.currency} hint={t.settings.currencyHint}>
          <CurrencySelect value={next} first={[book.currency]} onChange={(c) => {
            setNext(c);
            if (!isCurrency(c) || c === book.currency) return;
            confirm(kese, { title: t.settings.changeCurrency(c), text: t.settings.changeCurrencyText, yes: t.settings.change, run: () => kese.change([{ id: "set:main", set: { currency: c } }], t.entry.saved) });
          }} />
        </Field>
        <Switch on={book.spread} onChange={(spread) => kese.change([{ id: "set:main", set: { spread } }])} label={t.settings.spread} hint={t.settings.spreadHint} />
        <Field label={t.settings.remind}>
          <Select value={String(book.remind)} onChange={(v) => kese.change([{ id: "set:main", set: { remind: Number(v) } }])}>
            {[0, 1, 2, 3, 5, 7, 10, 14].map((n) => <option key={n} value={n}>{t.settings.remindDays(n)}</option>)}
          </Select>
        </Field>
      </Section>
      <Section title={t.settings.here}>
        <Field label={t.settings.language} hint={t.settings.languageHint}>
          <Select value={kese.local.language} onChange={(language) => void kese.setLocal({ language: language as Language })}>
            <option value="">{t.settings.sameLanguage}</option>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </Select>
        </Field>
        <Field label={t.settings.numbers} hint={`${money(123456789, book.currency || "TRY", kese.numbers)}`}>
          <Select value={kese.local.numbers} onChange={(numbers) => void kese.setLocal({ numbers })}>
            <option value="">{t.settings.system}</option>
            <option value="tr">1.234.567,89</option>
            <option value="en">1,234,567.89</option>
            <option value="fr">1 234 567,89</option>
            <option value="de-CH">1’234’567.89</option>
            <option value="en-IN">12,34,567.89</option>
          </Select>
        </Field>
        <Field label={t.settings.folder} hint={t.settings.folderHint}>
          <span class="kese-together">
            <Text value={folder} onChange={setFolder} />
            <Button disabled={!folder.trim() || folder === kese.local.folder} onClick={() => void kese.setLocal({ folder: folder.trim() })}>{t.settings.move}</Button>
          </span>
        </Field>
        <p class="kese-hint">{t.settings.files(records.all.size, kese.store.device)}</p>
      </Section>
    </>
  );
}

/** What is wrong with the data files. Shown on every page. */
export function Problems() {
  const kese = useKese();
  const { problems } = kese.files;
  const odd = kese.store.book.odd();
  if (!problems.length && !odd.length) return null;
  return (
    <div class="kese-problems" role="alert">
      {problems.map((p) => (
        <div key={p.file + p.what}>
          <Icon name="triangle-alert" />
          <p><strong>{t.problems[p.what][0]}</strong> {t.problems[p.what][1](p.file, p.lines ?? [], p.message ?? "")}</p>
          {p.what === "gone" && <Button onClick={() => void kese.files.restore()}>{t.problems.restore}</Button>}
        </div>
      ))}
      {odd.length > 0 && <div><Icon name="triangle-alert" /><p><strong>{t.problems.odd(odd.length)}</strong> {t.problems.oddText}</p><Button onClick={() => openEntry(kese, {}, odd[0])}>{t.words.show}</Button></div>}
    </div>
  );
}
