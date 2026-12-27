import { useMemo, useRef, useState } from "preact/hooks";
import type { Account, Book, Category, Rule, Tx } from "../book";
import type { Kese } from "../context";
import { addDays, Day, formatDay, isDay, monthOf } from "../dates";
import { convert, CURRENCIES, decimals, decimalSign, isCurrency, money, parseAmount, plainAmount } from "../money";
import type { Json } from "../records";
import { daysOf } from "../recurring";
import { Frequency, FREQUENCIES, MAX_PARTS, Sum } from "../schema";
import { newKey } from "../store";
import { t } from "../strings";
import { Swatch } from "./cardface";
import { Button, cls, Field, Icon, Money, Segments, Select, SheetHead, Text, useChanges, useKese } from "./kit";
import { categoryForm } from "./forms";

type Kind = "expense" | "income" | "transfer";
export interface Preset {
  kind?: Kind;
  account?: string;
  to?: string;
  amount?: number;
}

/** Opens the window to add something, or to change it. */
export function openEntry(kese: Kese, preset: Preset = {}, tx?: Tx, rule?: Rule): void {
  kese.sheet((close) => <Entry close={close} preset={preset} tx={tx} rule={rule} />, { label: "entry" });
}

/** The account used most in the last entries. */
function usualAccount(book: Book): string {
  const count = new Map<string, number>();
  for (const { sum } of book.txs.slice(0, 30)) if (sum.type === "expense") count.set(sum.account, (count.get(sum.account) ?? 0) + 1);
  const usable = book.usable.accounts();
  return usable.sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0))[0]?.id ?? "";
}
function byUse(book: Book, kind: Category["kind"]): Category[] {
  const count = new Map<string, number>();
  for (const { category } of book.txs.slice(0, 300)) count.set(category, (count.get(category) ?? 0) + 1);
  return book.usable.categories(kind).sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0));
}

function Entry({ close, preset, tx, rule }: { close: () => void; preset: Preset; tx?: Tx; rule?: Rule }) {
  const kese = useKese();
  useChanges(kese);
  const { book } = kese.store;
  const old = tx ?? rule;
  const sign = decimalSign(kese.numbers);
  const first = old?.sum;
  const isNew = !old;

  const [kind, setKind] = useState<Kind>(first ? (first.type === "refund" || first.type === "adjust" ? "expense" : first.type) : (preset.kind ?? "expense"));
  const [refund, setRefund] = useState(first?.type === "refund");
  const [account, setAccount] = useState(first?.account ?? preset.account ?? usualAccount(book));
  const [to, setTo] = useState(first?.to ?? preset.to ?? "");
  const own = (id: string): Account | undefined => book.accounts.get(book.purse(id));
  const currency = own(account)?.currency ?? book.currency;
  const [paidIn, setPaidIn] = useState(first?.paid?.currency ?? "");
  const paying = paidIn || currency;
  const start = first ? (first.paid ? first.paid.amount : first.amount) : preset.amount;
  const [text, setText] = useState(start ? plainAmount(Math.abs(start), first?.paid?.currency ?? currency, sign) : "");
  const [second, setSecond] = useState(first?.paid ? plainAmount(first.amount, currency, sign) : first?.toAmount ? plainAmount(first.toAmount, first.toCurrency!, sign) : "");
  const [category, setCategory] = useState(old?.category ?? "");
  const [date, setDate] = useState<Day>(tx?.date ?? rule?.start ?? kese.today);
  const [payee, setPayee] = useState(old?.payee ?? "");
  const [note, setNote] = useState(old?.note ?? "");
  const [tags, setTags] = useState(old?.tags.join(", ") ?? "");
  const [parts, setParts] = useState(first?.parts ?? 1);
  const [every, setEvery] = useState<Frequency | "">(rule?.every ?? "");
  const [step, setStep] = useState(rule?.step ?? 1);
  const [end, setEnd] = useState<Day | "">(rule?.end ?? "");
  const [more, setMore] = useState(!isNew || !kese.isPhone);
  const [all, setAll] = useState(false);
  const [typing, setTyping] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  const accounts = [...book.usable.accounts(), ...[first?.account, first?.to].flatMap((id) => (id && book.accounts.get(id)?.archived ? [book.accounts.get(id)!] : []))];
  const isCard = own(account)?.kind === "card";
  const target = own(to);
  const crossing = kind === "transfer" && !!target && target.currency !== currency;
  const foreign = paying !== currency && kind !== "transfer";
  const secondCurrency = crossing ? target.currency : currency;

  const parsed = parseAmount(text, foreign ? paying : currency, kese.numbers);
  const value = "value" in parsed ? parsed.value : 0;
  // A rate that was entered before saves typing the second amount.
  const guess = useMemo(() => {
    if (!value || !(crossing || foreign)) return "";
    const [from, into] = crossing ? [currency, target.currency] : [paying, currency];
    const rate = book.rate(from, into);
    return rate ? plainAmount(convert(value, from, into, rate), into, sign) : "";
  }, [value, crossing, foreign, currency, paying, target?.currency]);
  const other = parseAmount(second || guess, secondCurrency, kese.numbers);
  const otherValue = "value" in other ? other.value : 0;

  const adjust = first?.type === "adjust";
  const problem =
    !own(account) ? t.entry.chooseAccount :
    "problem" in parsed ? (parsed.problem === "empty" ? "" : t.entry.problems[parsed.problem](decimals(foreign ? paying : currency))) :
    value <= 0 && !adjust ? t.entry.aboveZero :
    kind === "transfer" && !target ? t.entry.chooseTarget :
    kind === "transfer" && target?.id === own(account)?.id ? t.entry.sameAccount :
    (crossing || foreign) && otherValue <= 0 ? t.entry.otherAmount(secondCurrency) :
    !isDay(date) ? t.entry.badDate : null;

  const list = byUse(book, kind === "income" ? "income" : "expense");
  const shown = all || list.length <= 8 ? list : list.slice(0, 7);
  if (category && !shown.some((c) => c.id === category)) {
    const c = book.categories.get(category);
    if (c && c.kind === (kind === "income" ? "income" : "expense")) shown.splice(-1, 1, c);
  }
  const known = useMemo(() => {
    if (!payee.trim()) return [];
    const seen = new Map<string, Tx>();
    for (const x of book.txs) {
      if (seen.size > 3) break;
      if (x.payee && x.payee !== payee && !seen.has(x.payee) && x.payee.toLocaleLowerCase().includes(payee.trim().toLocaleLowerCase())) seen.set(x.payee, x);
    }
    return [...seen.values()];
  }, [payee]);

  const sum = (): Sum => {
    if (adjust) return { ...first!, amount: first!.amount < 0 ? -Math.abs(value) : Math.abs(value) };
    const s: Sum = { type: kind === "expense" && refund ? "refund" : kind, amount: foreign ? otherValue : value, currency, account };
    if (foreign) s.paid = { amount: value, currency: paying };
    if (kind === "transfer") {
      s.to = to;
      if (crossing) [s.toAmount, s.toCurrency] = [otherValue, target.currency];
    }
    if (kind === "expense" && !refund && isCard && parts > 1) s.parts = parts;
    return s;
  };
  const save = (again = false) => {
    if (problem !== null) return;
    const set = {
      sum: sum() as unknown as Json,
      category: kind === "transfer" || adjust ? "" : category,
      payee: payee.trim().slice(0, 200),
      note: note.trim().slice(0, 2000),
      tags: [...new Set(tags.split(/[,#]/).map((x) => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 20),
    };
    if (rule || every) {
      const same = rule && rule.every === every && rule.step === step && rule.start === date;
      // With new days, only those from tomorrow on count, so that this month's rent isn't added twice.
      const since = !rule ? date : same ? rule.since : date > kese.today ? date : addDays(kese.today, 1);
      kese.change([{ id: rule?.id ?? `rule:${newKey()}`, set: { ...set, every: every || "month", step, start: date, end, since } }], rule ? t.entry.saved : t.entry.repeatAdded);
    } else {
      kese.change([{ id: tx?.id ?? `tx:${newKey()}`, set: { ...set, date } }], tx ? t.entry.saved : t.entry.added(money(sum().amount, currency, kese.numbers)));
    }
    if (!again) return close();
    setText("");
    setSecond("");
    setPayee("");
    setNote("");
    setParts(1);
    amountRef.current?.focus();
  };
  const remove = () => {
    close();
    if (tx) kese.change([{ id: tx.id, set: { del: true } }], t.entry.deleted);
    else if (rule) kese.change([{ id: rule.id, set: { del: true, end: kese.today } }], t.entry.ruleDeleted);
  };
  const press = (key: string) => {
    if (key === "back") setText((x) => x.slice(0, -1));
    else setText((x) => (x.length < 24 ? x + key : x));
  };
  const past = every && date <= kese.today && !rule ? daysOf({ every, step, start: date, end, since: date }, kese.today).length : 0;
  const showsSum = value > 0 && (/[+\-]/.test(text.slice(1)) || /[.,]\d{3}$/.test(text));

  return (
    <div class={cls("kese-entry", kese.isPhone && "has-keypad", `is-${kind}`)} onKeyDown={(e) => {
      if (e.key !== "Enter" || (e.target as HTMLElement).tagName === "BUTTON" || (e.target as HTMLElement).tagName === "TEXTAREA") return;
      e.preventDefault();
      save(e.shiftKey);
    }}>
      <SheetHead title={rule ? t.entry.changeRule : tx ? (adjust ? t.types.adjust : t.entry.change) : t.entry.title} close={close}>
        {!isNew && <Button icon="trash-2" kind="ghost" label={t.words.delete} onClick={remove} />}
      </SheetHead>
      {!adjust && (
        <Segments<Kind> label={t.entry.kind} value={kind} onChange={(k) => { setKind(k); setCategory(""); setPaidIn(""); setSecond(""); }} options={[["expense", t.entry.spend], ["income", t.entry.income], ["transfer", t.entry.transfer]]} />
      )}

      <div class="kese-amount">
        <div class="kese-amount-line" style={{ "--size": Math.max(0.5, Math.min(1, 9 / Math.max(1, text.length))) }}>
          <input
            ref={amountRef}
            autofocus
            data-autofocus
            type="text"
            inputMode={kese.isPhone ? "none" : "decimal"}
            autocomplete="off"
            aria-label={t.entry.amount}
            placeholder={`0${decimals(paying) ? `${sign}${"0".repeat(decimals(paying))}` : ""}`}
            value={text}
            onFocus={() => setTyping(false)}
            onInput={(e) => setText(e.currentTarget.value)}
          />
          {kind === "transfer" || adjust ? <span class="kese-currency">{currency}</span> : (
            <span class="kese-currency is-choice">
              {paying}
              <select aria-label={t.entry.paidIn} value={paying} onChange={(e) => setPaidIn(e.currentTarget.value === currency ? "" : e.currentTarget.value)}>
                {[...new Set([currency, book.currency, ...[...book.accounts.values()].map((a) => a.currency), ...CURRENCIES])].filter(isCurrency).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <Icon name="chevron-down" />
            </span>
          )}
        </div>
        <p class={cls("kese-amount-note", problem && text && "is-wrong")} aria-live="polite">
          {problem && text ? problem : showsSum ? <>= <Money value={value} currency={paying} /></> : parts > 1 && value > 0 && isCard && kind === "expense" ? t.entry.perPart(parts, money(Math.floor(value / parts), paying, kese.numbers)) : "\u00a0"}
        </p>
      </div>

      {(crossing || foreign) && (
        <Field row label={crossing ? t.entry.arrives : t.entry.charged(own(account)?.name ?? "")}>
          <span class="kese-with-unit">
            <Text value={second} placeholder={guess || "0"} inputMode="decimal" onChange={setSecond} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />
            <span>{secondCurrency}</span>
          </span>
        </Field>
      )}

      <Accounts label={kind === "transfer" ? t.entry.from : kind === "income" ? t.entry.into : t.entry.with} list={accounts} value={account} onChange={(id) => { setAccount(id); if (kind === "transfer" && id === to) setTo(""); }} disabled={adjust} />
      {kind === "transfer" && <Accounts label={t.entry.to} list={accounts.filter((a) => own(a.id)?.id !== own(account)?.id && a.kind !== "debit")} value={to} onChange={setTo} />}

      {kind !== "transfer" && !adjust && (
        <div class="kese-pick" role="radiogroup" aria-label={t.words.category}>
          {shown.map((c) => (
            <button type="button" key={c.id} role="radio" aria-checked={c.id === category} class={cls("kese-cat", c.id === category && "is-on")} data-color={kind === "income" ? "in" : book.groupOf(c.id).color} onClick={() => setCategory(c.id === category ? "" : c.id)}>
              <Icon name={c.icon} />
              <span>{c.name}</span>
            </button>
          ))}
          {!all && list.length > shown.length && (
            <button type="button" class="kese-cat is-more" onClick={() => setAll(true)}>
              <Icon name="ellipsis" />
              <span>{t.entry.allCategories(list.length)}</span>
            </button>
          )}
          {(all || list.length < 8) && (
            <button type="button" class="kese-cat is-more" onClick={() => categoryForm(kese, undefined, kind === "income" ? "income" : "expense", setCategory)}>
              <Icon name="plus" />
              <span>{t.entry.newCategory}</span>
            </button>
          )}
        </div>
      )}

      <div class="kese-quick">
        <span class="kese-pill is-date">
          <Icon name="calendar" />
          {date === kese.today ? t.words.today : date === addDays(kese.today, -1) ? t.words.yesterday : isDay(date) ? formatDay(date, kese.dates, { day: "numeric", month: "short", ...(monthOf(date).slice(0, 4) !== kese.today.slice(0, 4) ? { year: "numeric" } : {}) }) : "–"}
          <input type="date" aria-label={rule || every ? t.entry.firstDay : t.words.date} value={date} onInput={(e) => e.currentTarget.value && setDate(e.currentTarget.value)} />
        </span>
        {kind === "expense" && isCard && !refund && !adjust && (
          <span class={cls("kese-pill is-choice", parts > 1 && "is-on")}>
            <Icon name="layers" />
            {parts > 1 ? t.entry.parts(parts) : t.entry.noParts}
            <select aria-label={t.entry.instalments} value={String(parts)} onChange={(e) => setParts(Number(e.currentTarget.value))}>
              <option value="1">{t.entry.noParts}</option>
              {Array.from({ length: MAX_PARTS - 1 }, (_, i) => i + 2).filter((n) => n <= 12 || n % 6 === 0 || n === parts).map((n) => <option key={n} value={n}>{t.entry.parts(n)}</option>)}
            </select>
          </span>
        )}
        {kind === "expense" && !adjust && (
          <button type="button" class={cls("kese-pill", refund && "is-on")} aria-pressed={refund} onClick={() => { setRefund(!refund); setParts(1); }}>
            <Icon name="undo-2" />
            {t.entry.refund}
          </button>
        )}
        {!more && (
          <button type="button" class="kese-pill" onClick={() => setMore(true)}>
            <Icon name="pencil-line" />
            {t.entry.details}
          </button>
        )}
      </div>

      {more && (
        <div class="kese-more-fields" onFocusCapture={() => setTyping(true)} onBlurCapture={() => setTyping(false)}>
          <Field label={kind === "income" ? t.entry.fromWhom : t.entry.payee}>
            <Text value={payee} maxLength={200} onChange={setPayee} />
          </Field>
          {known.length > 0 && (
            <div class="kese-known">
              {known.map((x) => (
                <button type="button" key={x.payee} class="kese-pill" onMouseDown={(e) => e.preventDefault()} onClick={() => { setPayee(x.payee); if (!category && book.categories.get(x.category)?.kind === (kind === "income" ? "income" : "expense")) setCategory(x.category); }}>
                  {x.payee}
                </button>
              ))}
            </div>
          )}
          <Field label={t.words.note}>
            <Text value={note} maxLength={2000} onChange={setNote} />
          </Field>
          <Field label={t.words.tags} hint={undefined}>
            <Text value={tags} placeholder={t.entry.tagsHint} onChange={setTags} />
          </Field>
          {(isNew || rule) && (
            <div class="kese-field">
              <span class="kese-field-name">{t.entry.repeat}</span>
              <span class="kese-together">
                <Select aria-label={t.entry.repeat} value={every} onChange={(v) => setEvery(v as Frequency | "")}>
                  {!rule && <option value="">{t.entry.never}</option>}
                  {FREQUENCIES.map((f) => <option key={f} value={f}>{t.entry.every[f](step)}</option>)}
                </Select>
                {every && (
                  <Select aria-label={t.entry.step} value={String(step)} onChange={(v) => setStep(Number(v))}>
                    {[1, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n === 1 ? t.entry.eachTime : t.entry.eachNth(n)}</option>)}
                  </Select>
                )}
              </span>
              {every && (
                <span class="kese-together">
                  <span class="kese-field-hint">{t.entry.until}</span>
                  <input type="date" aria-label={t.entry.until} value={end} onInput={(e) => setEnd(e.currentTarget.value)} />
                </span>
              )}
              {past > 1 && <span class="kese-field-hint">{t.entry.pastCount(past)}</span>}
            </div>
          )}
        </div>
      )}

      {kese.isPhone && !typing ? (
        <div class="kese-keys">
          {["1", "2", "3", "back", "4", "5", "6", "+", "7", "8", "9", "save", sign, "0", "-"].map((k) => (
            <button type="button"
              key={k}
              class={cls(k === "save" && "is-save", ["back", "+", "-"].includes(k) && "is-soft")}
              disabled={k === "save" && problem !== null}
              aria-label={k === "back" ? t.entry.backspace : k === "save" ? t.words.save : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (k === "save" ? save() : press(k))}
            >
              {k === "back" ? <Icon name="delete" /> : k === "save" ? <Icon name="check" /> : k === "-" ? "−" : k}
            </button>
          ))}
        </div>
      ) : (
        <footer class="kese-actions">
          {isNew && !kese.isPhone && <Button onClick={() => save(true)} disabled={problem !== null}>{t.entry.saveMore}</Button>}
          <Button kind="main" onClick={() => save()} disabled={problem !== null}>{t.words.save}</Button>
        </footer>
      )}
    </div>
  );
}

function Accounts({ label, list, value, onChange, disabled }: { label: string; list: Account[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const kese = useKese();
  return (
    <div class="kese-accounts-pick">
      <span class="kese-field-name">{label}</span>
      <div role="radiogroup" aria-label={label}>
        {list.map((a) => (
          <button type="button" key={a.id} role="radio" aria-checked={a.id === value} disabled={disabled} class={cls(a.id === value && "is-on")} onClick={() => onChange(a.id)}
            ref={(el) => { if (el && a.id === value && !el.dataset.seen) { el.dataset.seen = "1"; el.scrollIntoView?.({ block: "nearest", inline: "nearest" }); } }}>
            <Swatch account={a} />
            {a.name}
          </button>
        ))}
        {!list.length && <span class="kese-field-hint">{t.entry.noOther}</span>}
      </div>
      {kese.store.book.accounts.get(value)?.kind === "debit" && <small>{t.entry.debitFrom(kese.store.book.accounts.get(kese.store.book.purse(value))?.name ?? "")}</small>}
    </div>
  );
}
