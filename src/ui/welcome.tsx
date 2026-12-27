import { useState } from "preact/hooks";
import { defaults } from "../defaults";
import { decimalSign, isCurrency, parseAmount } from "../money";
import type { Edit } from "../store";
import { newKey } from "../store";
import { t } from "../strings";
import { Logo } from "./app";
import { CurrencySelect } from "./forms";
import { Button, Field, Text, useKese } from "./kit";

/** What the region of this device pays with, as a first guess. */
export function guessCurrency(locale: string): string {
  const region = locale.split("-")[1]?.toUpperCase() ?? { tr: "TR", ja: "JP", ko: "KR", en: "US" }[locale] ?? "";
  const by: Record<string, string> = { TR: "TRY", US: "USD", GB: "GBP", JP: "JPY", KR: "KRW", CH: "CHF", IN: "INR", CA: "CAD", AU: "AUD", BR: "BRL", MX: "MXN", PL: "PLN", SE: "SEK", NO: "NOK", DK: "DKK", CZ: "CZK", CN: "CNY", RU: "RUB", AZ: "AZN" };
  return by[region] ?? "EUR";
}

export function Welcome() {
  const kese = useKese();
  const [currency, setCurrency] = useState(() => guessCurrency(navigator.language));
  const [cash, setCash] = useState("");
  const [bank, setBank] = useState("");
  const [bankName, setBankName] = useState("");
  const amount = (x: string) => {
    const p = parseAmount(x || "0", currency, kese.numbers);
    return "value" in p ? p.value : null;
  };
  const fine = isCurrency(currency) && amount(cash) !== null && amount(bank) !== null;
  const start = () => {
    if (!fine) return;
    kese.store.make(defaults());
    const account = (name: string, kind: string, value: number, color: number, order: number): Edit => ({ id: `acc:${newKey()}`, set: { name, kind, currency, opening: { amount: value, date: kese.today }, linked: "", color, order, archived: false, last4: "" } });
    kese.store.edit([
      { id: "set:main", set: { currency } },
      account(t.kinds.cash, "cash", amount(cash)!, 2, 0),
      ...(bankName.trim() || amount(bank) ? [account(bankName.trim().slice(0, 60) || t.kinds.bank, "bank", amount(bank)!, 0, 1)] : []),
    ]);
    kese.go({ page: "overview" });
  };
  const zero = `0${decimalSign(kese.numbers)}00`;
  return (
    <form class="kese-welcome" onSubmit={(e) => (e.preventDefault(), start())}>
      <button type="submit" hidden />
      <Logo />
      <h1>{t.welcome.title}</h1>
      <p>{t.welcome.text}</p>
      <Field label={t.welcome.currency} hint={t.welcome.currencyHint}><CurrencySelect value={currency} onChange={setCurrency} /></Field>
      <Field label={t.welcome.cash}><span class="kese-with-unit"><Text value={cash} inputMode="decimal" placeholder={zero} onChange={setCash} /><span>{currency}</span></span></Field>
      <div class="kese-two">
        <Field label={t.welcome.bankName}><Text value={bankName} maxLength={60} placeholder={t.forms.namePlaceholder.bank} onChange={setBankName} /></Field>
        <Field label={t.welcome.bank}><span class="kese-with-unit"><Text value={bank} inputMode="decimal" placeholder={zero} onChange={setBank} /><span>{currency}</span></span></Field>
      </div>
      <p class="kese-hint">{t.welcome.later}</p>
      <Button kind="main" disabled={!fine} onClick={start}>{t.welcome.start}</Button>
      <button type="button" class="kese-link" onClick={() => kese.go({ page: "devices" })}>{t.welcome.link}</button>
    </form>
  );
}
