import type { Tx } from "../book";
import { addDays, Day, formatDay } from "../dates";
import { money } from "../money";
import { t } from "../strings";
import { cls, Icon, Money, useKese } from "./kit";
import { openEntry } from "./entry";

const ICON = { transfer: "arrow-right-left", adjust: "scale", refund: "undo-2", income: "arrow-down-left", expense: "arrow-up-right" };

/** One transaction. `account` is the one whose page it is on: then the amount is what happened to that account. */
export function TxRow({ tx, account, part }: { tx: Tx; account?: string; part?: { value: number; text: string } }) {
  const kese = useKese();
  const { book } = kese.store;
  const { sum } = tx;
  const category = book.categories.get(tx.category);
  const from = book.accounts.get(sum.account);
  const to = book.accounts.get(sum.to ?? "");
  const name = (a?: { name: string }) => a?.name || t.words.gone;
  const effect = account ? book.effect(tx, account) : sum.type === "expense" ? -sum.amount : sum.type === "transfer" ? 0 : sum.amount;
  const value = part ? -part.value : sum.type === "transfer" && !account ? sum.amount : (effect ?? sum.amount);
  const currency = account && effect !== null ? (book.accounts.get(account)?.currency ?? sum.currency) : sum.currency;
  const title = tx.payee || (sum.type === "transfer" ? (to?.kind === "card" ? t.activity.cardPayment : t.types.transfer) : sum.type === "adjust" ? t.types.adjust : category?.name || t.words.noCategory);
  const detail = [
    tx.payee && category?.name,
    sum.type === "refund" && t.types.refund,
    sum.type === "transfer" ? `${name(from)} → ${name(to)}` : !account && name(from),
    part?.text ?? (sum.parts && t.entry.parts(sum.parts)),
    sum.paid && money(sum.paid.amount, sum.paid.currency, kese.numbers),
    tx.note,
  ].filter(Boolean);
  const tone = sum.type === "transfer" && !account ? "is-flat" : value > 0 ? "is-in" : "";
  return (
    <button type="button" class="kese-row" onClick={() => openEntry(kese, {}, tx)}>
      <span class="kese-bubble" data-color={sum.type === "income" ? "in" : sum.type === "transfer" || sum.type === "adjust" ? -1 : book.groupOf(tx.category).color}>
        <Icon name={sum.type === "transfer" || sum.type === "adjust" ? ICON[sum.type] : category?.icon || ICON[sum.type]} />
      </span>
      <span class="kese-row-text">
        <span class="kese-row-title">
          {title}
          {tx.rule && <Icon name="repeat" />}
        </span>
        <small>{detail.join(" · ")}</small>
      </span>
      <span class={cls("kese-row-value", tone, effect === null && "is-odd")}>
        <Money value={value} currency={currency} plus={tone === "is-in"} />
        {tx.tags.length > 0 && <small>{tx.tags.map((x) => `#${x}`).join(" ")}</small>}
      </span>
    </button>
  );
}

export function dayName(day: Day, today: Day, locale: string): string {
  if (day === today) return t.words.today;
  if (day === addDays(today, -1)) return t.words.yesterday;
  if (day === addDays(today, 1)) return t.words.tomorrow;
  return formatDay(day, locale, { weekday: "short", day: "numeric", month: "long", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}

/** Transactions with a heading for each day. */
export function TxDays({ txs, account }: { txs: Tx[]; account?: string }) {
  const kese = useKese();
  const { book } = kese.store;
  const days = new Map<Day, Tx[]>();
  for (const tx of txs) {
    if (!days.has(tx.date)) days.set(tx.date, []);
    days.get(tx.date)!.push(tx);
  }
  return (
    <div class="kese-days">
      {[...days].map(([day, list]) => {
        const { value, apart } = book.total(list.filter((x) => x.sum.type === "expense" || x.sum.type === "refund").map((x) => ({ value: x.sum.type === "expense" ? -x.sum.amount : x.sum.amount, currency: x.sum.currency })));
        return (
          <section key={day}>
            <h3>
              {dayName(day, kese.today, kese.dates)}
              {!account && value !== 0 && apart.size === 0 && <Money value={value} currency={book.currency} />}
            </h3>
            {list.map((tx) => <TxRow key={tx.id} tx={tx} account={account} />)}
          </section>
        );
      })}
    </div>
  );
}

/** "in 3 days", "today", "2 days late". */
export const when = (days: number): string => (days === 0 ? t.words.today : days === 1 ? t.words.tomorrow : days > 0 ? t.words.inDays(days) : t.words.daysLate(-days));
