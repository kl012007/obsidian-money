import { t } from "./strings";

/** Amounts are whole numbers of the smallest unit (kuruş, cents), never fractions. */
export type Minor = number;

/** What fits in a transaction: far below where whole numbers stop being exact. */
export const MAX_AMOUNT = 1e13;

const NO_DECIMALS = new Set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" "));
const THREE_DECIMALS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));

/** From ISO 4217. Browsers know them too, but not all versions agree, and then devices would read amounts differently. */
export const decimals = (currency: string): number => (NO_DECIMALS.has(currency) ? 0 : THREE_DECIMALS.has(currency) ? 3 : 2);

export const isCurrency = (x: unknown): x is string => typeof x === "string" && /^[A-Z]{3}$/.test(x);

/** Offered first in lists; any other code can be typed. */
export const CURRENCIES =
  "TRY EUR USD GBP CHF JPY CNY INR KRW AED SAR QAR KWD BHD OMR JOD EGP MAD TND AZN GEL AMD KZT UZS RUB UAH BYN MDL PLN CZK HUF RON BGN RSD BAM MKD ALL SEK NOK DKK ISK CAD AUD NZD SGD HKD TWD THB MYR IDR PHP VND PKR BDT LKR NPR ILS IQD ZAR NGN KES GHS ETB TZS UGX MXN BRL ARS CLP COP PEN UYU".split(" ");

export interface Parsed {
  value: Minor;
}
export type ParseProblem = "empty" | "unclear" | "decimals" | "large";

/** What stands before the decimals in this language: "1,5" or "1.5". */
export function decimalSign(locale: string): "." | "," {
  try {
    return new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : ".";
  } catch {
    return ".";
  }
}

/**
 * Reads an amount as people type it: 1.234,56 and 1,234.56 and 1 234,56 and 1'234.56, also sums such as 12,50+3.
 * With one sign and three digits after it, as in 1.234, it means thousands, unless the currency has three decimals:
 * then the language decides.
 */
export function parseAmount(text: string, currency: string, locale = "en"): Parsed | { problem: ParseProblem } {
  const plain = text
    .replace(/[\s\u00a0\u202f\u2009'’_]/g, "")
    .replace(/[\u2212\u2013]/g, "-")
    .replace(/^([+-]?)[A-Z]{3}(?=[\d.,+-])/i, "$1")
    .replace(/(?<=[\d.,])[A-Z]{3}$/i, "")
    .replace(/\p{Sc}|TL$/giu, "");
  if (!plain) return { problem: "empty" };
  if (!/^[+-]?[\d.,]+([+-][\d.,]+)*$/.test(plain)) return { problem: "unclear" };
  let value = 0;
  for (const [, sign, number] of plain.matchAll(/([+-]?)([\d.,]+)/g)) {
    const one = parseNumber(number, decimals(currency), decimalSign(locale));
    if (typeof one !== "number") return one;
    value += sign === "-" ? -one : one;
  }
  return Math.abs(value) > MAX_AMOUNT ? { problem: "large" } : { value };
}

function parseNumber(s: string, places: number, local: "." | ","): Minor | { problem: ParseProblem } {
  const dots = s.split(".").length - 1;
  const commas = s.split(",").length - 1;
  let sign = ""; // what separates the decimals, if anything does
  if (dots && commas) {
    sign = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    if ((sign === "." ? dots : commas) > 1) return { problem: "unclear" };
  } else if (dots + commas === 1) {
    const used = dots ? "." : ",";
    const [before, after] = s.split(used);
    const thousands = after.length === 3 && /^[1-9]\d{0,2}$/.test(before) && (places !== 3 || used !== local);
    if (!thousands) sign = used;
  }
  const at = sign ? s.lastIndexOf(sign) : s.length;
  const whole = s.slice(0, at);
  const part = s.slice(at + 1);
  if (/[.,]/.test(whole) && !/^\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(whole)) return { problem: "unclear" };
  if (!/^\d*$/.test(part) || !/\d/.test(whole + part)) return { problem: "unclear" };
  if (part.replace(/0+$/, "").length > places) return { problem: "decimals" };
  const digits = whole.replace(/[.,]/g, "") + part.slice(0, places).padEnd(places, "0");
  return digits.replace(/^0+/, "").length > 14 ? { problem: "large" } : Number(digits);
}

const formats = new Map<string, Intl.NumberFormat>();
function format(locale: string, currency: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale} ${currency} ${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) {
    const all = { style: "currency", currency, currencyDisplay: "narrowSymbol", ...options } as const;
    try {
      f = new Intl.NumberFormat(locale, all);
    } catch {
      f = new Intl.NumberFormat("en", all);
    }
    formats.set(key, f);
  }
  return f;
}

export interface MoneyParts {
  /** "−", "+" or nothing. */
  sign: string;
  symbol: string;
  symbolFirst: boolean;
  whole: string;
  /** With its separator, such as ",50". */
  fraction: string;
}

/** In pieces, so that the decimals can be set smaller than the rest. */
export function moneyParts(value: Minor, currency: string, locale: string, options: { plus?: boolean; round?: boolean } = {}): MoneyParts {
  const places = options.round ? 0 : decimals(currency);
  const abs = Math.abs(value) / 10 ** decimals(currency); // only for showing
  const parts = format(locale, currency, { minimumFractionDigits: places, maximumFractionDigits: places }).formatToParts(abs);
  const pick = (...types: string[]) => parts.filter((p) => types.includes(p.type)).map((p) => p.value).join("");
  const at = (type: string) => parts.findIndex((p) => p.type === type);
  const zero = options.round && Math.round(abs) === 0;
  return {
    sign: value < 0 && !zero ? "−" : options.plus && value > 0 ? "+" : "",
    symbol: pick("currency"),
    symbolFirst: at("currency") < at("integer"),
    whole: pick("integer", "group"),
    fraction: pick("decimal", "fraction"),
  };
}

export function money(value: Minor, currency: string, locale: string, options?: { plus?: boolean; round?: boolean }): string {
  const p = moneyParts(value, currency, locale, options);
  const wide = /^\p{L}{2,}$/u.test(p.symbol) ? "\u00a0" : "";
  return p.symbolFirst ? `${p.sign}${p.symbol}${wide}${p.whole}${p.fraction}` : `${p.sign}${p.whole}${p.fraction}\u00a0${p.symbol}`;
}

/** Short, for charts: ₺12.5K. The letters are in the language of all other words, because "100 B" is a hundred thousand in Turkish. */
export function moneyShort(value: Minor, currency: string, locale: string): string {
  const x = Math.abs(value) / 10 ** decimals(currency);
  const step = x < 9_999.5 ? 0 : x < 999_500 ? 1 : x < 999_500_000 ? 2 : 3;
  const scaled = x / 1000 ** step;
  const text = new Intl.NumberFormat(locale, { maximumFractionDigits: step && scaled < 99.95 ? 1 : 0 }).format(scaled) + t.money.thousands[step];
  const p = moneyParts(0, currency, locale);
  const wide = /^\p{L}{2,}$/u.test(p.symbol) ? "\u00a0" : "";
  return (value < 0 && scaled >= 0.5 ? "−" : "") + (p.symbolFirst ? p.symbol + wide + text : `${text}\u00a0${p.symbol}`);
}

/** As plain text to edit or export: "1234.50", with the wanted decimal sign. */
export function plainAmount(value: Minor, currency: string, sign: "." | "," = "."): string {
  const places = decimals(currency);
  const digits = String(Math.abs(value)).padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}${sign}${digits.slice(-places)}` : digits;
  return value < 0 ? `-${text}` : text;
}

/** A rate as it was typed, such as "34.55". Kept as text, so that nothing is lost. */
export const isRate = (x: unknown): x is string => typeof x === "string" && /^\d{1,9}(\.\d{1,9})?$/.test(x) && Number(x) > 0;

/** `rate` says how much one whole unit of `from` is in `to`. Rounds halves away from zero. */
export function convert(value: Minor, from: string, to: string, rate: string): Minor {
  const [whole, part = ""] = rate.split(".");
  const up = BigInt(Math.abs(value)) * BigInt(whole + part) * 10n ** BigInt(decimals(to));
  const down = 10n ** BigInt(part.length + decimals(from));
  const result = Number((up * 2n + down) / (down * 2n));
  return value < 0 ? -result : result;
}

/** `value` × `percent`, where percent is in hundredths: 2000 is 20%. Rounds up, as banks do for minimum payments. */
export const percentUp = (value: Minor, hundredths: number): Minor => Number((BigInt(value) * BigInt(hundredths) + 9999n) / 10000n);

/** Splits an amount into parts that add up exactly. What doesn't divide goes to the first. */
export function split(value: Minor, parts: number): Minor[] {
  const each = Math.trunc(value / parts);
  return Array.from({ length: parts }, (_, i) => (i ? each : value - each * (parts - 1)));
}
