import { useMemo, useState } from "preact/hooks";
import type { Category } from "../book";
import { BudgetLine, budgetLines, budgetOf, sumsOf } from "../budget";
import type { Kese } from "../context";
import { addMonths, dayIn, formatMonth, Month, monthOf } from "../dates";
import { decimalSign, money, parseAmount, plainAmount } from "../money";
import { percentText, t } from "../strings";
import { categoryForm } from "./forms";
import { Apart, Button, cls, Field, Icon, Meter, Money, Section, SheetHead, Switch, Text, useKese } from "./kit";

export function MonthPicker({ month, onChange, max }: { month: Month; onChange: (m: Month) => void; max?: Month }) {
  const kese = useKese();
  const now = monthOf(kese.today);
  return (
    <div class="kese-months">
      <Button icon="chevron-left" label={t.words.previousMonth} onClick={() => onChange(addMonths(month, -1))} />
      <button type="button" class="kese-months-name" onClick={() => onChange(now)} title={month === now ? undefined : t.words.thisMonth}>
        {formatMonth(month, kese.dates, month.slice(0, 4) === now.slice(0, 4) ? { month: "long" } : { month: "short", year: "numeric" })}
      </button>
      <Button icon="chevron-right" label={t.words.nextMonth} disabled={!!max && month >= max} onClick={() => onChange(addMonths(month, 1))} />
    </div>
  );
}

export function BudgetRow({ line, month, edit }: { line: BudgetLine; month: Month; edit?: boolean }) {
  const kese = useKese();
  const { book } = kese.store;
  const category = book.categories.get(line.category)!;
  const income = category.kind === "income";
  const available = line.amount + line.carried;
  const part = available > 0 ? line.spent / available : line.spent > 0 ? 2 : 0;
  const now = monthOf(kese.today);
  const mark = month === now ? Number(kese.today.slice(8)) / Number(dayIn(month, 31).slice(8)) : undefined;
  const over = !income && line.left < 0;
  const tone = income ? "ok" : over ? "bad" : mark !== undefined && part < 0.98 && part > mark + 0.1 ? "warn" : undefined; // spent faster than the days go by
  const show = (v: number) => money(v, book.currency, kese.numbers, { round: true });
  const open = () => kese.go({ page: "activity", filter: { categories: [line.category], from: `${month}-01`, to: dayIn(month, 31), title: category.name } });
  return (
    <div class={cls("kese-budget", over && "is-over")}>
      <button type="button" class="kese-budget-main" onClick={open}>
        <span class="kese-bubble" data-color={income ? "in" : book.groupOf(line.category).color}><Icon name={category.icon} /></span>
        <span class="kese-budget-text">
          <span class="kese-budget-top">
            <span>{category.name}{category.carry && !income && <Icon name="repeat-1" />}</span>
            <span class="kese-budget-left">{over && <Icon name="triangle-alert" />}{income ? t.budget.received(show(line.spent)) : over ? t.budget.over(show(-line.left)) : t.budget.left(show(line.left))}</span>
          </span>
          <Meter part={part} tone={tone} color={tone ? undefined : book.groupOf(line.category).color} mark={mark} label={percentText(part)} />
          <small>
            {income ? t.budget.expected(show(line.amount)) : t.budget.spentOf(show(line.spent), show(line.amount))}
            {line.carried !== 0 && ` ${t.budget.carried(money(line.carried, book.currency, kese.numbers, { plus: true, round: true }))}`}
          </small>
        </span>
      </button>
      {edit && <Button icon="pencil" kind="ghost" label={t.budget.change(category.name)} onClick={() => budgetForm(kese, category, month)} />}
    </div>
  );
}

export function BudgetPage() {
  const kese = useKese();
  const { book, version } = kese.store;
  const [month, setMonth] = useState(monthOf(kese.today));
  const lines = useMemo(() => budgetLines(book, month), [version, month]);
  const sums = useMemo(() => sumsOf(book, month, month), [version, month]);
  const by = new Map(lines.map((l) => [l.category, l]));
  const expense = lines.filter((l) => book.categories.get(l.category)?.kind === "expense");
  const total = expense.reduce((a, l) => ({ amount: a.amount + l.amount + l.carried, spent: a.spent + l.spent }), { amount: 0, spent: 0 });
  const income = lines.filter((l) => book.categories.get(l.category)?.kind === "income").reduce((a, l) => a + l.amount, 0);
  const groups = [...book.groups.values(), { id: "", name: t.words.noGroup, color: -1, order: 0 }];
  const usable = [...book.categories.values()].filter((c) => !c.archived || by.has(c.id));

  const rest = (c: Category) => {
    const spent = sums[c.kind === "income" ? "in" : "out"].get(c.id) ?? 0;
    return (
      <button type="button" key={c.id} class="kese-unset" onClick={() => budgetForm(kese, c, month)}>
        <span class="kese-bubble" data-color={c.kind === "income" ? "in" : book.groupOf(c.id).color}><Icon name={c.icon} /></span>
        <span>{c.name}</span>
        {spent !== 0 && <Money value={spent} currency={book.currency} round />}
        <Icon name="plus" />
      </button>
    );
  };
  const block = (key: string, title: string, list: Category[]) => {
    if (!list.length) return null;
    const set = list.filter((c) => by.has(c.id));
    return (
      <Section key={key} title={title}>
        {set.map((c) => <BudgetRow key={c.id} line={by.get(c.id)!} month={month} edit />)}
        <div class="kese-unsets">{list.filter((c) => !by.has(c.id)).map(rest)}</div>
      </Section>
    );
  };
  const left = total.amount - total.spent;
  return (
    <div class="kese-page is-list">
      <header class="kese-page-head">
        <h1>{t.pages.budget}</h1>
        <div class="kese-page-tools"><MonthPicker month={month} onChange={setMonth} /></div>
      </header>
      {expense.length > 0 ? (
        <div class="kese-budget-total">
          <div>
            <span>{left < 0 ? t.budget.totalOver : t.budget.totalLeft}</span>
            <Money value={Math.abs(left)} currency={book.currency} round class="kese-big" />
          </div>
          <Meter part={total.amount > 0 ? total.spent / total.amount : 1} tone={left < 0 ? "bad" : undefined} label={t.budget.spentOf(String(total.spent), String(total.amount))} mark={month === monthOf(kese.today) ? Number(kese.today.slice(8)) / Number(dayIn(month, 31).slice(8)) : undefined} />
          <p>
            {t.budget.spentOf(money(total.spent, book.currency, kese.numbers, { round: true }), money(total.amount, book.currency, kese.numbers, { round: true }))}
            {income > 0 && ` · ${t.budget.planLeft(money(income - expense.reduce((a, l) => a + l.amount, 0), book.currency, kese.numbers, { round: true }))}`}
            {month === monthOf(kese.today) && ` · ${t.budget.markHint}`}
          </p>
          <Apart apart={sums.apart.out} short />
        </div>
      ) : (
        <p class="kese-say">{t.budget.start}</p>
      )}
      {groups.map((g) => block(g.id, g.name, usable.filter((c) => c.kind === "expense" && (book.groups.has(c.group) ? c.group : "") === g.id)))}
      {block("income", t.budget.income, usable.filter((c) => c.kind === "income"))}
      <div class="kese-row-end"><Button icon="plus" onClick={() => categoryForm(kese, undefined, "expense")}>{t.forms.newCategory}</Button></div>
    </div>
  );
}

function budgetForm(kese: Kese, category: Category, month: Month): void {
  kese.sheet((close) => <BudgetForm category={category} month={month} close={close} />);
}
function BudgetForm({ category, month, close }: { category: Category; month: Month; close: () => void }) {
  const kese = useKese();
  const { book } = kese.store;
  const now = budgetOf(book, category.id, month);
  const [text, setText] = useState(now === null ? "" : plainAmount(now, book.currency, decimalSign(kese.numbers)));
  const [carry, setCarry] = useState(category.carry);
  const parsed = parseAmount(text, book.currency, kese.numbers);
  const value = "value" in parsed && parsed.value >= 0 ? parsed.value : null;
  const past = [3, 2, 1].map((n) => addMonths(month, -n)).map((m) => sumsOf(book, m, m)[category.kind === "income" ? "in" : "out"].get(category.id) ?? 0);
  const average = Math.round(past.reduce((a, b) => a + b, 0) / 3);
  const id = `bud:${category.id.slice(4)}:${month}`;
  const save = (amount: number | null) => {
    kese.change([{ id, set: { amount, currency: book.currency, del: false } }, { id: category.id, set: { carry } }], t.entry.saved);
    close();
  };
  return (
    <form class="kese-form" onSubmit={(e) => (e.preventDefault(), value !== null && save(value))}>
      <button type="submit" hidden />
      <SheetHead title={category.name} close={close} />
      <Field label={category.kind === "income" ? t.budget.expectedPerMonth : t.budget.perMonth} hint={t.budget.from(formatMonth(month, kese.dates))}>
        <span class="kese-with-unit"><Text value={text} inputMode="decimal" data-autofocus placeholder="0" onChange={setText} /><span>{book.currency}</span></span>
      </Field>
      {average > 0 && <button type="button" class="kese-pill" onClick={() => setText(plainAmount(average, book.currency, decimalSign(kese.numbers)))}><Icon name="history" />{t.budget.average(money(average, book.currency, kese.numbers, { round: true }))}</button>}
      {category.kind === "expense" && <Switch on={carry} onChange={setCarry} label={t.budget.carry} hint={t.budget.carryHint} />}
      <footer class="kese-actions">
        {now !== null && <Button onClick={() => save(null)}>{t.budget.end}</Button>}
        <Button kind="main" disabled={value === null} onClick={() => value !== null && save(value)}>{t.words.save}</Button>
      </footer>
    </form>
  );
}
