import { useMemo } from "preact/hooks";
import type { Book } from "../book";
import { budgetLines, sumsOf, trend } from "../budget";
import { readCard, upcoming } from "../cards";
import { addDays, addMonths, Day, dayIn, daysBetween, formatDay, formatMonth, monthOf, monthsFrom } from "../dates";
import { money } from "../money";
import { planned } from "../recurring";
import { t } from "../strings";
import { Figure, Line, MonthColumns } from "./charts";
import { BudgetRow } from "./budget";
import { CardFace } from "./cardface";
import { openEntry } from "./entry";
import { Apart, Button, cls, Empty, Icon, Money, Section, useKese } from "./kit";
import { dayName, TxRow, when } from "./lists";
import { accountForm } from "./forms";

/** Everything owned, less everything owed, on a day. */
export const worth = (book: Book, day: Day) => book.total([...book.accounts.values()].filter((a) => a.kind !== "debit").map((a) => ({ value: book.balance(a.id, day, true), currency: a.currency })));

export function Overview() {
  const kese = useKese();
  const { book, version } = kese.store;
  const { today } = kese;
  const month = monthOf(today);
  const firstMonth = useMemo(() => book.txs.at(-1)?.date.slice(0, 7) ?? month, [version]);

  const now = useMemo(() => worth(book, today), [version, today]);
  const line = useMemo(() => {
    const from = firstMonth > addMonths(month, -11) ? firstMonth : addMonths(month, -11);
    const days = [...monthsFrom(from, addMonths(month, -1)).map((m) => dayIn(m, 31)), today];
    if (days.length < 3) {
      const start = addDays(today, -30);
      return Array.from({ length: 31 }, (_, i) => addDays(start, i)).map((day) => ({ day, value: worth(book, day).value }));
    }
    return days.map((day) => ({ day, value: worth(book, day).value }));
  }, [version, today]);
  const sums = useMemo(() => sumsOf(book, month, month), [version, month]);
  const months = useMemo(() => trend(book, addMonths(month, -5), month), [version, month]);
  const due = useMemo(() => upcoming(book, today), [version, today]);
  const cards = useMemo(() => book.usable.accounts().filter((a) => a.kind === "card").map((a) => readCard(book, a, today)), [version, today]);
  const budgets = useMemo(() => budgetLines(book, month).filter((l) => book.categories.get(l.category)?.kind === "expense"), [version, month]);
  const coming = useMemo(() => planned(book, today, 14).slice(0, 4), [version, today]);
  const left = sums.income - sums.spending;
  const before = line.length > 1 ? line.at(-2)!.value : now.value;
  const change = now.value - before;
  const worst = [...budgets].sort((a, b) => share(b) - share(a)).slice(0, 5);
  const apart = new Map([...sums.apart.in, ...sums.apart.out]);

  if (!book.accounts.size) {
    return (
      <div class="kese-page">
        <Empty icon="wallet" title={t.overview.noAccounts} text={t.overview.noAccountsText}><Button kind="main" icon="plus" onClick={() => accountForm(kese)}>{t.forms.newAccount}</Button></Empty>
      </div>
    );
  }
  return (
    <div class="kese-page kese-overview">
      <section class="kese-hero">
        <div class="kese-hero-text">
          <h1>{t.overview.worth}</h1>
          <Money value={now.value} currency={book.currency} class="kese-huge" />
          <p>
            {change !== 0 && (
              <span class={cls("kese-delta", change > 0 ? "is-up" : "is-down")}>
                <Icon name={change > 0 ? "trending-up" : "trending-down"} />
                {money(change, book.currency, kese.numbers, { plus: true, round: true })}
              </span>
            )}
            {change !== 0 && <span>{t.overview.since(formatMonth(addMonths(month, -1), kese.dates, { month: "long" }))}</span>}
          </p>
          <Apart apart={now.apart} />
        </div>
        {book.txs.length > 0 && <Line data={line} currency={book.currency} name={t.overview.worth} height={150} axis={false} />}
      </section>

      <div class="kese-column">
      <Section class="is-month" title={formatMonth(month, kese.dates, { month: "long" })} action={<button type="button" class="kese-link" onClick={() => kese.go({ page: "flow" })}>{t.overview.toFlow}<Icon name="arrow-right" /></button>}>
        <div class="kese-inout">
          <button type="button" onClick={() => kese.go({ page: "activity", filter: { type: "income", from: `${month}-01`, to: dayIn(month, 31) } })}>
            <span><i class="is-in" />{t.words.income}</span>
            <Money value={sums.income} currency={book.currency} round />
          </button>
          <button type="button" onClick={() => kese.go({ page: "activity", filter: { type: "expense", from: `${month}-01`, to: dayIn(month, 31) } })}>
            <span><i class="is-out" />{t.words.spending}</span>
            <Money value={sums.spending} currency={book.currency} round />
          </button>
          <div class={cls(left < 0 && "is-bad")}>
            <span>{left < 0 ? t.overview.overspent : t.overview.left}</span>
            <Money value={Math.abs(left)} currency={book.currency} round />
          </div>
        </div>
        <Apart apart={apart} short />
        {months.some((m) => m.income || m.spending) && <Figure
          legend={[{ name: t.words.income, tone: "in" }, { name: t.words.spending, tone: "out" }]}
          head={[t.words.month, t.words.income, t.words.spending]}
          rows={months.map((m) => [formatMonth(m.month, kese.dates), money(m.income, book.currency, kese.numbers), money(m.spending, book.currency, kese.numbers)])}
        >
          <MonthColumns data={months} currency={book.currency} now={month} onPick={(m) => kese.go({ page: "activity", filter: { from: `${m}-01`, to: dayIn(m, 31), title: formatMonth(m, kese.dates) } })} />
        </Figure>}
      </Section>
      <Section class="is-recent" title={t.overview.recent} action={<button type="button" class="kese-link" onClick={() => kese.go({ page: "activity" })}>{t.words.all}<Icon name="arrow-right" /></button>}>
        {book.txs.filter((x) => x.date <= today).slice(0, 7).map((tx) => <TxRow key={tx.id} tx={tx} />)}
        {!book.txs.length && <Empty icon="receipt" title={t.activity.empty} text={t.activity.emptyText}><Button kind="main" icon="plus" onClick={() => openEntry(kese)}>{t.entry.title}</Button></Empty>}
      </Section>
      </div>
      <div class="kese-column">
      {cards.length > 0 && (
        <Section class="is-cards" title={t.overview.cards} action={<button type="button" class="kese-link" onClick={() => kese.go({ page: "accounts" })}>{t.overview.allAccounts}<Icon name="arrow-right" /></button>}>
          <div class="kese-cards">{cards.map((c) => <CardFace key={c.account.id} card={c} small onClick={() => kese.go({ page: "accounts", id: c.account.id })} />)}</div>
          <ul class="kese-due">
            {due.slice(0, 4).map((u) => {
              const days = daysBetween(today, u.day);
              const tone = u.what === "due" ? (days < 0 ? "is-bad" : days <= book.remind ? "is-warn" : "") : "is-quiet";
              return (
                <li key={u.card.account.id + u.what}>
                  <button type="button" class={tone} onClick={() => kese.go({ page: "accounts", id: u.card.account.id })}>
                    <span class="kese-due-day">
                      <b>{Number(u.day.slice(8))}</b>
                      {formatDay(u.day, kese.dates, { month: "short" })}
                    </span>
                    <span class="kese-row-text">
                      <span>{u.what === "due" ? t.cards.payBy(u.card.account.name) : t.cards.closes(u.card.account.name)}</span>
                      <small>{tone === "is-bad" && <Icon name="triangle-alert" />}{when(days)}</small>
                    </span>
                    <Money value={u.value} currency={u.card.account.currency} />
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section class="is-budgets" title={t.pages.budget} action={<button type="button" class="kese-link" onClick={() => kese.go({ page: "budget" })}>{worst.length ? t.words.all : t.budget.set}<Icon name="arrow-right" /></button>}>
        {worst.length ? worst.map((l) => <BudgetRow key={l.category} line={l} month={month} />) : <p class="kese-say">{t.budget.none}</p>}
      </Section>
      {coming.length > 0 && (
        <Section class="is-coming" title={t.overview.coming} action={<button type="button" class="kese-link" onClick={() => kese.go({ page: "more", id: "recurring" })}>{t.words.all}<Icon name="arrow-right" /></button>}>
          <ul class="kese-coming">
            {coming.map(({ rule, day }) => (
              <li key={rule.id + day}>
                <span class="kese-bubble" data-color={rule.sum.type === "income" ? "in" : book.groupOf(rule.category).color}><Icon name={book.categories.get(rule.category)?.icon || "repeat"} /></span>
                <span class="kese-row-text"><span>{rule.payee || book.categories.get(rule.category)?.name || t.types[rule.sum.type]}</span><small>{dayName(day, today, kese.dates)}</small></span>
                <Money value={rule.sum.type === "expense" ? -rule.sum.amount : rule.sum.amount} plus={rule.sum.type === "income"} currency={rule.sum.currency} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      </div>
    </div>
  );
}

const share = (l: { spent: number; amount: number; carried: number }) => l.spent / Math.max(1, l.amount + l.carried);
