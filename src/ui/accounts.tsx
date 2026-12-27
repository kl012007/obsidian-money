import { useMemo, useState } from "preact/hooks";
import type { Account } from "../book";
import { CardStatus, Item, readCard, State, Statement } from "../cards";
import { addDays, addMonths, Day, dayIn, daysBetween, formatDay, formatMonth, monthOf, monthsFrom } from "../dates";
import { money } from "../money";
import { AccountKind } from "../schema";
import { percentText, t } from "../strings";
import { CardFace, Swatch } from "./cardface";
import { Figure, Line } from "./charts";
import { openEntry } from "./entry";
import { accountForm, correctionForm } from "./forms";
import { Apart, Button, cls, Empty, Icon, Money, Section, useKese } from "./kit";
import { TxDays, TxRow, when } from "./lists";

export function Accounts() {
  const kese = useKese();
  const { book, version } = kese.store;
  const list = [...book.accounts.values()].filter((a) => !a.archived);
  const old = [...book.accounts.values()].filter((a) => a.archived);
  const cards = useMemo(() => list.filter((a) => a.kind === "card").map((a) => readCard(book, a, kese.today)), [version, kese.today]);
  const debt = book.total(cards.map((c) => ({ value: c.debt, currency: c.account.currency })));
  const have = book.total(list.filter((a) => a.kind === "cash" || a.kind === "bank").map((a) => ({ value: book.balance(a.id, kese.today), currency: a.currency })));
  const row = (a: Account) => {
    const balance = book.balance(a.id, kese.today);
    const main = a.currency !== book.currency ? book.inMain(balance, a.currency) : null;
    const debits = list.filter((d) => d.kind === "debit" && book.purse(d.id) === a.id);
    return (
      <button type="button" key={a.id} class="kese-account" onClick={() => kese.go({ page: "accounts", id: a.id })}>
        <span class={cls("kese-account-icon", `is-${a.kind}`)} data-card={a.color}><Icon name={ICONS[a.kind]} /></span>
        <span class="kese-row-text">
          <span class="kese-row-title">{a.name}</span>
          <small>{a.kind === "debit" ? t.accounts.linkedTo(book.accounts.get(book.purse(a.id))?.name ?? "?") : debits.length ? t.accounts.withCards(debits.map((d) => d.name).join(", ")) : t.kinds[a.kind]}</small>
        </span>
        {a.kind !== "debit" && (
          <span class="kese-row-value">
            <Money value={balance} currency={a.currency} />
            {main !== null && <small>≈ {money(main, book.currency, kese.numbers, { round: true })}</small>}
          </span>
        )}
      </button>
    );
  };
  return (
    <div class="kese-page">
      <header class="kese-page-head">
        <h1>{t.pages.accounts}</h1>
        <div class="kese-page-tools"><Button icon="plus" onClick={() => accountForm(kese)}>{t.forms.newAccount}</Button></div>
      </header>
      {!book.accounts.size && <Empty icon="wallet" title={t.overview.noAccounts} text={t.overview.noAccountsText} />}
      <div class="kese-totals">
        {list.length > 0 && <div><span>{t.accounts.have}</span><Money value={have.value} currency={book.currency} class="kese-big" /><Apart apart={have.apart} short /></div>}
        {cards.length > 0 && <div><span>{t.accounts.owe}</span><Money value={debt.value} currency={book.currency} class="kese-big" /><Apart apart={debt.apart} short /></div>}
      </div>
      {cards.length > 0 && (
        <Section title={t.accounts.cards}>
          <div class="kese-cards is-wrap">
            {cards.map((c) => (
              <div key={c.account.id}>
                <CardFace card={c} onClick={() => kese.go({ page: "accounts", id: c.account.id })} />
                <CardLine card={c} />
              </div>
            ))}
          </div>
        </Section>
      )}
      {(["bank", "cash"] as AccountKind[]).map((kind) => {
        const some = list.filter((a) => a.kind === kind || (kind === "bank" && a.kind === "debit")).sort((a, b) => Number(a.kind === "debit") - Number(b.kind === "debit"));
        return some.length > 0 && <Section key={kind} title={t.accounts.groups[kind]}>{some.map(row)}</Section>;
      })}
      {old.length > 0 && <details class="kese-old"><summary>{t.accounts.archived(old.length)}</summary>{old.map(row)}</details>}
    </div>
  );
}

export const ICONS: Record<AccountKind, string> = { cash: "banknote", bank: "landmark", debit: "credit-card", card: "credit-card" };

/** What is next for a card, in one line. */
function CardLine({ card }: { card: CardStatus }) {
  const kese = useKese();
  const { last, open, account } = card;
  if (last && ["due", "partly", "overdue"].includes(last.state)) {
    const days = daysBetween(kese.today, last.due);
    return (
      <p class="kese-card-line">
        <StateBadge state={last.state} />
        <span>{t.cards.dueLine(money(last.left, account.currency, kese.numbers), when(days))}</span>
      </p>
    );
  }
  return <p class="kese-card-line"><StateBadge state={last?.state === "carried" ? "carried" : last?.state === "paid" ? "paid" : "none"} /><span>{t.cards.closesOn(formatDay(open.close, kese.dates, { day: "numeric", month: "short" }))}</span></p>;
}

const STATE_ICON: Record<State, string> = { none: "circle-check", due: "clock", partly: "circle-dashed", paid: "circle-check", carried: "corner-down-right", overdue: "triangle-alert" };
export const StateBadge = ({ state }: { state: State }) => <span class={cls("kese-badge", `is-${state}`)}><Icon name={STATE_ICON[state]} />{t.states[state]}</span>;

export function AccountPage({ id }: { id: string }) {
  const kese = useKese();
  const { book, version } = kese.store;
  const account = book.accounts.get(id);
  const [count, setCount] = useState(40);
  if (!account) return <div class="kese-page"><Back /><Empty icon="wallet" title={t.words.gone} /></div>;
  const txs = book.of(id).filter((tx) => account.kind !== "debit" || tx.sum.account === id || tx.sum.to === id);
  const real = book.accounts.get(book.purse(id))!;
  return (
    <div class="kese-page">
      <header class="kese-page-head">
        <Back />
        <h1><Swatch account={account} />{account.name}</h1>
        <div class="kese-page-tools">
          {account.kind !== "debit" && <Button icon="scale" onClick={() => correctionForm(kese, account)}>{t.forms.correctShort}</Button>}
          <Button icon="settings-2" label={t.forms.editAccount} onClick={() => accountForm(kese, account)} />
        </div>
      </header>
      {account.archived && <p class="kese-say">{t.accounts.isArchived}</p>}
      {account.kind === "card" ? <CardPage account={account} /> : (
        <div class="kese-hero is-account">
          <div class="kese-hero-text">
            <span>{account.kind === "debit" ? t.accounts.linkedTo(real.name) : t.accounts.balance}</span>
            <Money value={book.balance(id, kese.today)} currency={account.currency} class="kese-huge" />
          </div>
          <Balance account={real} />
        </div>
      )}
      <Section title={t.pages.activity}>
        {txs.length ? <TxDays txs={txs.slice(0, count)} account={real.id} /> : <Empty icon="receipt" title={t.activity.empty}><Button kind="main" icon="plus" onClick={() => openEntry(kese, { account: id })}>{t.entry.title}</Button></Empty>}
        {txs.length > count && <div class="kese-row-end"><Button onClick={() => setCount(count + 100)}>{t.words.showMore}</Button></div>}
      </Section>
      <span hidden>{version}</span>
    </div>
  );
}

const Back = () => {
  const kese = useKese();
  return <Button icon="arrow-left" kind="ghost" label={t.words.back} onClick={() => kese.go({ page: "accounts" })} />;
};

/** Balance, or debt, at the end of each day or month. */
function series(kese: ReturnType<typeof useKese>, account: Account, sign: 1 | -1): { day: Day; value: number }[] {
  const { book } = kese.store;
  const first = book.of(account.id).at(-1)?.date ?? kese.today;
  const from = [monthOf(first), addMonths(monthOf(kese.today), -11)].sort()[1];
  const n = Math.max(15, daysBetween(first, kese.today) + 1);
  const days = n <= 100 ? Array.from({ length: n }, (_, i) => addDays(kese.today, i - n + 1)) : [...monthsFrom(from, addMonths(monthOf(kese.today), -1)).map((m) => dayIn(m, 31)), kese.today];
  return days.map((day) => ({ day, value: sign * book.balance(account.id, day, true) || 0 }));
}
function Balance({ account }: { account: Account }) {
  const kese = useKese();
  const data = useMemo(() => series(kese, account, 1), [kese.store.version, account.id, kese.today]);
  return <Line data={data} currency={account.currency} name={t.accounts.balance} height={150} axis={false} />;
}

function CardPage({ account }: { account: Account }) {
  const kese = useKese();
  const { book, version } = kese.store;
  const card = useMemo(() => readCard(book, account, kese.today), [version, account, kese.today]);
  const debt = useMemo(() => series(kese, account, -1), [version, account, kese.today]);
  const [shown, setShown] = useState<string | null>(null);
  const { last, open } = card;
  const show = (v: number) => money(v, account.currency, kese.numbers);
  const bank = book.usable.accounts().find((a) => a.kind === "bank" && a.currency === account.currency)?.id;
  const pay = (amount?: number) => openEntry(kese, { kind: "transfer", account: bank, to: account.id, amount });
  const pastDue = last && kese.today > last.due;
  const later = [...card.later];
  return (
    <>
      <div class="kese-card-page">
        <CardFace card={card} />
        <div class="kese-statement">
          {last && last.amount > 0 ? (
            <>
              <header>
                <span>{t.cards.statementOf(formatMonth(last.month, kese.dates, { month: "long" }))}</span>
                <StateBadge state={last.state} />
              </header>
              <Money value={last.left} currency={account.currency} class="kese-big" />
              <p>{last.left ? (pastDue && last.state === "overdue" ? t.cards.wasDue(formatDay(last.due, kese.dates), when(daysBetween(kese.today, last.due))) : t.cards.dueOn(formatDay(last.due, kese.dates), when(daysBetween(kese.today, last.due)))) : t.cards.allPaid(show(last.amount))}</p>
              <Meter2 statement={last} />
              <dl>
                <div><dt>{t.cards.closed(formatDay(last.close, kese.dates, { day: "numeric", month: "short" }))}</dt><dd>{show(last.amount)}</dd></div>
                <div><dt>{t.cards.paidSoFar}</dt><dd>{show(last.paid)}</dd></div>
                <div><dt>{t.cards.minimum(account.minimum / 100)}</dt><dd>{show(last.minimum)}</dd></div>
              </dl>
              {last.left > 0 && (
                <div class="kese-together">
                  <Button kind="main" onClick={() => pay(last.left)}>{t.cards.payAll}</Button>
                  {last.paid < last.minimum && last.minimum < last.left && <Button onClick={() => pay(last.minimum - last.paid)}>{t.cards.payMinimum}</Button>}
                </div>
              )}
            </>
          ) : (
            <>
              <header><span>{t.cards.nothingDue}</span><StateBadge state="none" /></header>
              <p>{last && last.amount < 0 ? t.cards.creditText(show(-last.amount)) : t.cards.nothingDueText}</p>
              {card.debt > 0 && <Button onClick={() => pay()}>{t.cards.payEarly}</Button>}
            </>
          )}
        </div>
      </div>
      <div class="kese-tiles3">
        <div><span>{t.cards.sinceStatement}</span><Money value={open.spent} currency={account.currency} class="kese-mid" /><small>{t.cards.closesOn(formatDay(open.close, kese.dates, { day: "numeric", month: "short" }))}</small></div>
        <div><span>{t.cards.expected}</span><Money value={Math.max(0, card.expected)} currency={account.currency} class="kese-mid" /><small>{t.cards.dueShort(formatDay(open.due, kese.dates, { day: "numeric", month: "short" }))}</small></div>
        <div><span>{t.cards.later}</span><Money value={card.laterTotal} currency={account.currency} class="kese-mid" /><small>{later.length ? t.cards.until(formatMonth(later.at(-1)![0], kese.dates)) : t.cards.noLater}</small></div>
      </div>
      <Section>
        <Figure title={t.cards.debtOverTime} head={[t.words.date, t.cards.debt]} rows={[...debt].reverse().map((d) => [formatDay(d.day, kese.dates), show(d.value)])}>
          <Line data={debt} currency={account.currency} name={t.cards.debt} tone="out" height={190} limit={account.limit > 0 && Math.max(...debt.map((d) => d.value)) > account.limit * 0.4 ? { value: account.limit, name: t.cards.limit } : undefined} />
        </Figure>
      </Section>
      <Section title={t.cards.statements}>
        <Period statement={open} account={account} title={t.cards.running} open={shown === "open"} onToggle={() => setShown(shown === "open" ? null : "open")} running />
        {card.history.slice(0, 24).map((s) => <Period key={s.month} statement={s} account={account} title={formatMonth(s.month, kese.dates)} open={shown === s.month} onToggle={() => setShown(shown === s.month ? null : s.month)} />)}
        {later.length > 0 && (
          <details class="kese-old">
            <summary>{t.cards.laterMonths(later.length)}</summary>
            {later.map(([month, items]) => <div key={month} class="kese-later"><h3>{formatMonth(month, kese.dates)}<Money value={items.reduce((a, x) => a + x.value, 0)} currency={account.currency} /></h3><Items items={items} account={account} /></div>)}
          </details>
        )}
      </Section>
    </>
  );
}

function Meter2({ statement: s }: { statement: Statement }) {
  const part = s.amount > 0 ? s.paid / s.amount : 1;
  return (
    <span class="kese-meter is-paid" role="img" aria-label={percentText(part)}>
      <span style={{ width: `${Math.min(100, part * 100)}%` }} />
      {s.minimum > 0 && s.minimum < s.amount && <i style={{ left: `${(s.minimum / s.amount) * 100}%` }} />}
    </span>
  );
}

function Items({ items, account }: { items: Item[]; account: Account }) {
  return (
    <>
      {items.map((x, i) =>
        x.tx ? <TxRow key={x.tx.id + (x.part ?? "")} tx={x.tx} account={account.id} part={x.part ? { value: x.value, text: t.cards.part(x.part, x.parts!) } : undefined} /> : (
          <div key={i} class="kese-row"><span class="kese-bubble" data-color={-1}><Icon name="flag" /></span><span class="kese-row-text"><span>{t.cards.opening}</span></span><span class="kese-row-value"><Money value={-x.value} currency={account.currency} /></span></div>
        )
      )}
    </>
  );
}

function Period({ statement: s, account, title, open, onToggle, running }: { statement: Statement; account: Account; title: string; open: boolean; onToggle: () => void; running?: boolean }) {
  const kese = useKese();
  const day = (d: Day) => formatDay(d, kese.dates, { day: "numeric", month: "short" });
  return (
    <div class={cls("kese-period", open && "is-open")}>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <span class="kese-row-text"><span class="kese-row-title">{title}</span><small>{day(s.from)} – {day(s.to)} · {t.cards.dueShort(day(s.due))}</small></span>
        {running ? <span class="kese-badge is-running">{t.cards.open}</span> : <StateBadge state={s.state} />}
        <Money value={running ? s.spent : s.amount} currency={account.currency} />
        <Icon name="chevron-down" />
      </button>
      {open && <div class="kese-period-items">{s.items.length ? <Items items={s.items} account={account} /> : <p class="kese-say">{t.cards.noItems}</p>}</div>}
    </div>
  );
}
