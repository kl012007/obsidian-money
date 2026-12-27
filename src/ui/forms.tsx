import { useState } from "preact/hooks";
import type { Account, Category, Group } from "../book";
import type { Kese } from "../context";
import { isDay } from "../dates";
import { CURRENCIES, decimalSign, isCurrency, money, parseAmount, plainAmount } from "../money";
import type { Json } from "../records";
import { AccountKind, KINDS } from "../schema";
import { newKey } from "../store";
import { language, t } from "../strings";
import { Button, cls, confirm, Field, Icon, Segments, Select, SheetHead, Switch, Text, useKese } from "./kit";

export function CurrencySelect({ value, onChange, first = [], disabled }: { value: string; onChange: (c: string) => void; first?: string[]; disabled?: boolean }) {
  const [free, setFree] = useState(false);
  const list = [...new Set([value, ...first, ...CURRENCIES])].filter(isCurrency);
  const names = (() => {
    try {
      return new Intl.DisplayNames(language, { type: "currency" });
    } catch {
      return null;
    }
  })();
  if (free) return <Text value={value} maxLength={3} placeholder="ABC" onChange={(v) => onChange(v.toUpperCase())} />;
  return (
    <Select value={value} disabled={disabled} onChange={(v) => (v === "?" ? (setFree(true), onChange("")) : onChange(v))}>
      {!value && <option value="">{t.forms.choose}</option>}
      {list.map((c) => <option key={c} value={c}>{c} – {names?.of(c) ?? c}</option>)}
      <option value="?">{t.forms.otherCurrency}</option>
    </Select>
  );
}

export function accountForm(kese: Kese, account?: Account, kind?: AccountKind): void {
  kese.sheet((close) => <AccountForm account={account} startKind={kind} close={close} />);
}

function AccountForm({ account, startKind, close }: { account?: Account; startKind?: AccountKind; close: () => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const sign = decimalSign(kese.numbers);
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? startKind ?? "bank");
  const [name, setName] = useState(account?.name ?? "");
  const [currency, setCurrency] = useState(account?.currency ?? book.currency);
  const [opening, setOpening] = useState(account ? plainAmount(account.kind === "card" ? -account.opening.amount : account.opening.amount, account.currency, sign) : "");
  const [since, setSince] = useState(account?.opening.date === "1900-01-01" ? "" : (account?.opening.date ?? kese.today));
  const [linked, setLinked] = useState(account?.linked ?? "");
  const [color, setColor] = useState(account?.color ?? book.accounts.size % 8);
  const [limit, setLimit] = useState(account?.limit ? plainAmount(account.limit, account.currency, sign) : "");
  const [day, setDay] = useState(String(account?.statementDay ?? 1));
  const [dueKind, setDueKind] = useState<"after" | "day">(account && "day" in account.due ? "day" : "after");
  const [due, setDue] = useState(String(account ? ("day" in account.due ? account.due.day : account.due.after) : 10));
  const [minimum, setMinimum] = useState(String((account?.minimum ?? 2000) / 100));
  const [cutoff, setCutoff] = useState<"this" | "next">(account?.cutoff ?? "this");
  const [last4, setLast4] = useState(account?.last4 ?? "");

  const banks = [...book.accounts.values()].filter((a) => a.kind === "bank" && a.id !== account?.id && (!a.archived || a.id === linked));
  const uses = account ? book.txs.filter((x) => x.sum.account === account.id || x.sum.to === account.id).length : 0;
  const money0 = parseAmount(opening || "0", currency, kese.numbers);
  const max = parseAmount(limit || "0", currency, kese.numbers);
  const whole = (x: string, from: number, to: number) => (/^\d+$/.test(x) && +x >= from && +x <= to ? +x : null);
  const percent = Number(minimum.replace(",", "."));
  const card = kind === "card";
  const problem =
    !name.trim() ? "name" : !isCurrency(currency) ? "currency" : kind !== "debit" && !("value" in money0) ? "opening" : kind === "debit" && !banks.some((b) => b.id === linked) ? "linked" :
    card && (!("value" in max) || max.value < 0) ? "limit" : card && !whole(day, 1, 31) ? "day" : card && !whole(due, 1, dueKind === "day" ? 31 : 60) ? "due" : card && !(percent >= 0 && percent <= 100) ? "minimum" : null;

  const save = () => {
    if (problem) return;
    const debt = "value" in money0 ? money0.value : 0;
    const set: Record<string, Json> = {
      name: name.trim(),
      kind,
      currency: kind === "debit" ? (book.accounts.get(linked)?.currency ?? currency) : currency,
      opening: { amount: kind === "debit" ? 0 : card ? -debt || 0 : debt, date: isDay(since) ? since : "1900-01-01" },
      linked: kind === "debit" ? linked : "",
      color,
      last4: card || kind === "debit" ? last4 : "",
    };
    if (!account) Object.assign(set, { order: book.accounts.size, archived: false });
    if (card) Object.assign(set, { limit: "value" in max ? max.value : 0, statementDay: +day, due: dueKind === "day" ? { day: +due } : { after: +due }, minimum: Math.round(percent * 100), cutoff });
    kese.change([{ id: account?.id ?? `acc:${newKey()}`, set }], account ? t.forms.accountSaved : t.forms.accountAdded(name.trim()));
    close();
  };
  const remove = () => {
    close();
    if (uses || (account?.kind === "bank" && [...book.accounts.values()].some((a) => a.linked === account.id))) {
      kese.change([{ id: account!.id, set: { archived: true } }], t.forms.accountArchived);
    } else confirm(kese, { title: t.forms.deleteAccount(account!.name), text: t.forms.deleteAccountText, yes: t.words.delete, danger: true, run: () => { kese.change([{ id: account!.id, set: { del: true } }], t.forms.accountDeleted); kese.go({ page: "accounts" }); } });
  };

  return (
    <form class="kese-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <button type="submit" hidden />
      <SheetHead title={account ? t.forms.editAccount : t.forms.newAccount} close={close} />
      <Segments<AccountKind> label={t.forms.kind} value={kind} onChange={(k) => !account && setKind(k)} options={(account ? [account.kind] : KINDS).map((k) => [k, t.kinds[k]])} />
      <Field label={t.words.name}><Text value={name} maxLength={60} placeholder={t.forms.namePlaceholder[kind]} data-autofocus={!account} onChange={setName} /></Field>
      {kind === "debit" ? (
        <Field label={t.forms.linked} hint={banks.length ? t.forms.linkedHint : t.forms.needsBank}>
          <Select value={linked} onChange={setLinked}>
            <option value="">{t.forms.choose}</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
      ) : (
        <Field label={t.words.currency} hint={uses ? t.forms.currencyFixed : undefined}><CurrencySelect value={currency} disabled={uses > 0} first={[book.currency]} onChange={setCurrency} /></Field>
      )}
      {kind !== "debit" && (
        <div class="kese-two">
          <Field label={card ? t.forms.debtNow : t.forms.balanceNow} error={problem === "opening" ? t.forms.notAmount : ""}><Text value={opening} inputMode="decimal" placeholder="0" onChange={setOpening} /></Field>
          <Field label={t.forms.onDay}><input type="date" value={since} onInput={(e) => setSince(e.currentTarget.value)} /></Field>
        </div>
      )}
      {card && (
        <>
          <div class="kese-two">
            <Field label={t.cards.limit} error={problem === "limit" ? t.forms.notAmount : ""}><Text value={limit} inputMode="decimal" placeholder="0" onChange={setLimit} /></Field>
            <Field label={t.forms.last4}><Text value={last4} inputMode="numeric" maxLength={4} placeholder="1234" onChange={(v) => setLast4(v.replace(/\D/g, ""))} /></Field>
          </div>
          <div class="kese-two">
            <Field label={t.cards.statementDay} hint={+day > 28 ? t.forms.shortMonths : undefined}><Text type="number" min={1} max={31} value={day} onChange={setDay} /></Field>
            <Field label={t.cards.minimumPercent}><Text value={minimum} inputMode="decimal" onChange={setMinimum} /></Field>
          </div>
          <div class="kese-field">
            <span class="kese-field-name">{t.cards.dueDay}</span>
            <span class="kese-together">
              <Text class="is-short" type="number" min={1} max={60} aria-label={t.cards.dueDay} value={due} onChange={setDue} />
              <Select value={dueKind} onChange={(v) => setDueKind(v as "after" | "day")} aria-label={t.forms.dueKind}>
                <option value="after">{t.forms.daysAfter}</option>
                <option value="day">{t.forms.dayOfMonth}</option>
              </Select>
            </span>
          </div>
          <Switch label={t.forms.cutoff} hint={t.forms.cutoffHint} on={cutoff === "next"} onChange={(on) => setCutoff(on ? "next" : "this")} />
        </>
      )}
      <Colors value={color} onChange={setColor} cards label={t.words.color} />
      <footer class="kese-actions">
        {account && (account.archived ? <Button icon="archive-restore" onClick={() => { kese.change([{ id: account.id, set: { archived: false, del: false } }], t.forms.accountBack); close(); }}>{t.forms.bringBack}</Button> : <Button icon={uses ? "archive" : "trash-2"} onClick={remove}>{uses ? t.forms.archive : t.words.delete}</Button>)}
        <Button kind="main" disabled={!!problem} onClick={save}>{account ? t.words.save : t.words.add}</Button>
      </footer>
    </form>
  );
}

export function Colors({ value, onChange, label, cards }: { value: number; onChange: (n: number) => void; label: string; cards?: boolean }) {
  return (
    <div class="kese-field">
      <span class="kese-field-name">{label}</span>
      <div class={cls("kese-colors", cards && "is-cards")} role="radiogroup" aria-label={label}>
        {t.colors.map((name, i) => (
          <button key={name} type="button" role="radio" aria-checked={i === value} aria-label={name} class={cls(i === value && "is-on")} {...(cards ? { "data-card": i } : { "data-color": i })} onClick={() => onChange(i)} />
        ))}
      </div>
    </div>
  );
}

/** For when the real balance is another than the one worked out here. */
export function correctionForm(kese: Kese, account: Account): void {
  kese.sheet((close) => <Correction account={account} close={close} />);
}
function Correction({ account, close }: { account: Account; close: () => void }) {
  const kese = useKese();
  const [text, setText] = useState("");
  const card = account.kind === "card";
  const now = kese.store.book.balance(account.id, kese.today);
  const parsed = parseAmount(text, account.currency, kese.numbers);
  const real = "value" in parsed ? (card ? -parsed.value : parsed.value) : null;
  const difference = real === null ? 0 : real - now;
  const save = () => {
    if (!difference) return;
    kese.change([{ id: `tx:${newKey()}`, set: { sum: { type: "adjust", amount: difference, currency: account.currency, account: account.id }, date: kese.today, category: "", payee: "", note: "", tags: [] } }], t.forms.corrected);
    close();
  };
  return (
    <form class="kese-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <button type="submit" hidden />
      <SheetHead title={t.forms.correct} close={close} />
      <p class="kese-say">{t.forms.correctText(money(card ? -now : now, account.currency, kese.numbers), card)}</p>
      <Field label={card ? t.forms.realDebt : t.forms.realBalance} hint={difference ? t.forms.difference(money(difference, account.currency, kese.numbers, { plus: true })) : undefined}>
        <Text value={text} inputMode="decimal" data-autofocus onChange={setText} />
      </Field>
      <footer class="kese-actions"><Button kind="main" disabled={!difference} onClick={save}>{t.words.save}</Button></footer>
    </form>
  );
}

const ICONS = "shopping-basket utensils coffee pizza wine house lightbulb flame droplets wifi smartphone car bus train-front plane fuel bike heart-pulse pill dumbbell stethoscope shirt shopping-bag gift gamepad-2 clapperboard music book-open graduation-cap baby paw-print scissors wrench hammer laptop sofa receipt landmark percent banknote briefcase piggy-bank trending-up hand-coins building-2 globe ticket flower sparkles umbrella tent hand-heart circle-dot".split(" ");

export function categoryForm(kese: Kese, category: Category | undefined, kind: Category["kind"], done?: (id: string) => void): void {
  kese.sheet((close) => <CategoryForm category={category} startKind={kind} close={close} done={done} />);
}
function CategoryForm({ category, startKind, close, done }: { category?: Category; startKind: Category["kind"]; close: () => void; done?: (id: string) => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const kind = category?.kind ?? startKind;
  const [name, setName] = useState(category?.name ?? "");
  const [icon, setIcon] = useState(category?.icon || "circle-dot");
  const [group, setGroup] = useState(category?.group ?? [...book.groups.keys()][0] ?? "");
  const save = () => {
    if (!name.trim()) return;
    const id = category?.id ?? `cat:${newKey()}`;
    kese.change([{ id, set: { name: name.trim(), icon, kind, group: kind === "income" ? "" : group, ...(category ? {} : { order: book.categories.size, archived: false, carry: false }) } }], category ? t.entry.saved : undefined);
    done?.(id);
    close();
  };
  return (
    <form class="kese-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <button type="submit" hidden />
      <SheetHead title={category ? t.forms.editCategory : kind === "income" ? t.forms.newIncome : t.forms.newCategory} close={close} />
      <Field label={t.words.name}><Text value={name} maxLength={60} data-autofocus onChange={setName} /></Field>
      {kind === "expense" && (
        <Field label={t.words.group}>
          <span class="kese-together">
            <Select value={group} onChange={setGroup}>
              {[...book.groups.values()].map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              <option value="">{t.words.noGroup}</option>
            </Select>
            <Button icon="plus" label={t.forms.newGroup} onClick={() => groupForm(kese, undefined, setGroup)} />
          </span>
        </Field>
      )}
      <div class="kese-field">
        <span class="kese-field-name">{t.words.icon}</span>
        <div class="kese-icons" role="radiogroup" aria-label={t.words.icon} data-color={kind === "income" ? "in" : (book.groups.get(group)?.color ?? -1)}>
          {(ICONS.includes(icon) ? ICONS : [icon, ...ICONS]).map((i) => <button key={i} type="button" role="radio" aria-checked={i === icon} aria-label={i} class={cls(i === icon && "is-on")} onClick={() => setIcon(i)}><Icon name={i} /></button>)}
        </div>
      </div>
      <footer class="kese-actions">
        {category && <Button icon={category.archived ? "archive-restore" : "archive"} onClick={() => { kese.change([{ id: category.id, set: { archived: !category.archived } }], t.entry.saved); close(); }}>{category.archived ? t.forms.bringBack : t.forms.archive}</Button>}
        <Button kind="main" disabled={!name.trim()} onClick={save}>{category ? t.words.save : t.words.add}</Button>
      </footer>
    </form>
  );
}

export function groupForm(kese: Kese, group?: Group, done?: (id: string) => void): void {
  kese.sheet((close) => <GroupForm group={group} close={close} done={done} />);
}
function GroupForm({ group, close, done }: { group?: Group; close: () => void; done?: (id: string) => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const free = t.colors.findIndex((_, i) => ![...book.groups.values()].some((g) => g.color === i));
  const [name, setName] = useState(group?.name ?? "");
  const [color, setColor] = useState(group?.color ?? (free < 0 ? book.groups.size % 8 : free));
  const inside = [...book.categories.values()].some((c) => c.group === group?.id && !c.archived);
  const save = () => {
    if (!name.trim()) return;
    const id = group?.id ?? `grp:${newKey()}`;
    kese.change([{ id, set: { name: name.trim(), color, ...(group ? {} : { order: book.groups.size }) } }], group ? t.entry.saved : undefined);
    done?.(id);
    close();
  };
  return (
    <form class="kese-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <button type="submit" hidden />
      <SheetHead title={group ? t.forms.editGroup : t.forms.newGroup} close={close} />
      <Field label={t.words.name}><Text value={name} maxLength={60} data-autofocus onChange={setName} /></Field>
      <Colors value={color} onChange={setColor} label={t.words.color} />
      <footer class="kese-actions">
        {group && !inside && <Button icon="trash-2" onClick={() => { kese.change([{ id: group.id, set: { del: true } }], t.forms.groupDeleted); close(); }}>{t.words.delete}</Button>}
        <Button kind="main" disabled={!name.trim()} onClick={save}>{group ? t.words.save : t.words.add}</Button>
      </footer>
    </form>
  );
}

