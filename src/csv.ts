import { Account, Book, Category } from "./book";
import { Day, isDay } from "./dates";
import { decimalSign, isCurrency, parseAmount, plainAmount } from "./money";
import { canonical, hashText, Json, short } from "./records";
import { isId, isSum, MAX_PARTS, Sum, TxType } from "./schema";
import { Edit, newKey } from "./store";
import { t } from "./strings";

export const COLUMNS = ["date", "type", "amount", "out", "in", "currency", "account", "toAccount", "toAmount", "toCurrency", "category", "group", "payee", "note", "tags", "parts", "id"] as const;
export type Column = (typeof COLUMNS)[number];

/** Splits a table into rows. Knows quotes, and finds out what separates the columns. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\ufeff/, "").replace(/^sep=(.)\r?\n/i, "");
  const first = text.slice(0, 5000).replace(/"[^"]*"/g, "").split(/\r?\n/).find((l) => l.trim()) ?? "";
  const separator = [";", "\t", ",", "|"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    [row, cell] = [[], ""];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) [quoted, cell] = [true, ""];
    else if (c === separator) [cell] = ["", row.push(cell)];
    else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/** Files from banks are often not in UTF-8. */
export function decodeText(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1254").decode(data);
  }
}

const NAMES: Record<Column, RegExp> = {
  id: /^(kese )?id$/,
  toAmount: /^to amount|amount received/,
  toCurrency: /^to currency/,
  toAccount: /^to( account)?$|transfer (to|account)|hedef hesap/,
  date: /date|tarih|^day$|gün|datum|fecha/,
  type: /^type$|^tür|^tip$|işlem türü/,
  out: /withdraw|debit|money out|paid out|^out$|^spent|expense|gider|borç|çıkan/,
  in: /deposit|credit|money in|paid in|^in$|income|gelir|alacak|giren/,
  amount: /amount|tutar|miktar|value|betrag|sum|importe/,
  currency: /currency|döviz|para birimi|^ccy$/,
  account: /account|hesap|^card$|^kart/,
  group: /group|grup/,
  category: /categor|kategori/,
  payee: /payee|merchant|description|açıklama|details|işyeri|name|narrative/,
  note: /note|memo|^not$|comment|reference/,
  tags: /tag|label|etiket/,
  parts: /instal|taksit/,
};

/** What each column probably is, from its name. */
export function guessColumns(header: string[]): (Column | "")[] {
  const taken = new Set<Column>();
  return header.map((h) => {
    const name = h.trim().toLocaleLowerCase("tr");
    const plain = h.trim().toLowerCase();
    const hit = (Object.keys(NAMES) as Column[]).find((c) => !taken.has(c) && (NAMES[c].test(plain) || NAMES[c].test(name)));
    if (hit) taken.add(hit);
    return hit ?? "";
  });
}

export type DateOrder = "ymd" | "dmy" | "mdy";

export function readDate(text: string, order: DateOrder): Day | null {
  const m = text.trim().match(/^(\d{1,4})[./\-\s](\d{1,2})[./\-\s](\d{1,4})(?:[T\s,].*)?$/) ?? text.trim().match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [a, b, c] = m.slice(1);
  let [y, mo, d] = a.length === 4 ? [a, b, c] : order === "mdy" ? [c, a, b] : [c, b, a];
  if (y.length === 2) y = `20${y}`;
  const day = `${y.padStart(4, "0")}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isDay(day) ? day : null;
}

/** The order that fits all dates. If several do, the one that this language uses. */
export function guessOrder(dates: string[], locale: string): DateOrder {
  const sample = dates.filter((d) => d.trim()).slice(0, 500);
  const fits = (["dmy", "mdy", "ymd"] as const).filter((o) => sample.every((d) => readDate(d, o)));
  const us = /^en(-US)?$/.test(locale) || locale === "en-CA";
  if (fits.length) return us && fits.includes("mdy") ? "mdy" : fits[0];
  return us ? "mdy" : "dmy";
}

export interface ImportOptions {
  columns: (Column | "")[];
  order: DateOrder;
  /** For rows that don't name one. */
  account: string;
  /** In a single amount column: whether amounts without a minus are spending. */
  positiveIsSpending: boolean;
  locale: string;
}
export interface ImportPlan {
  edits: Edit[];
  added: number;
  already: number;
  newCategories: string[];
  newAccounts: string[];
  skipped: { row: number; why: string }[];
}

const TYPE_WORDS: [RegExp, TxType][] = [
  [/^(refund|return|iade)/i, "refund"],
  [/^(transfer|virman|havale)/i, "transfer"],
  [/^(correction|adjust|düzeltme)/i, "adjust"],
  [/^(income|credit|deposit|gelir)/i, "income"],
  [/^(expense|debit|spending|payment|withdraw|gider|harcama)/i, "expense"],
];
const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
/** A leading ' was put there by the export, see `safe`. */
const clean = (s: string | undefined, max: number) => (s ?? "").trim().replace(/^'(?=[=+@\-\t])/, "").slice(0, max);

/** Works out what an import would do, without doing it. `rows` is without the heading. */
export function planImport(book: Book, rows: string[][], options: ImportOptions): ImportPlan {
  const plan: ImportPlan = { edits: [], added: 0, already: 0, newCategories: [], newAccounts: [], skipped: [] };
  const accounts = new Map<string, Pick<Account, "id" | "currency">>();
  const categories = new Map<string, string>();
  const times = new Map<string, number>();
  const home = book.accounts.get(options.account);

  const accountFor = (name: string, currency: string): Pick<Account, "id" | "currency"> | null => {
    if (!name) return home ?? null;
    const key = name.toLocaleLowerCase();
    const known = accounts.get(key) ?? [...book.accounts.values()].find((a) => same(a.name, name));
    if (known) return known;
    const made = { id: `acc:${newKey()}`, currency: isCurrency(currency) ? currency : (home?.currency ?? book.currency) };
    accounts.set(key, made);
    plan.newAccounts.push(name);
    plan.edits.push({ id: made.id, set: { name: name.slice(0, 60), kind: "bank", currency: made.currency, opening: { amount: 0, date: "1900-01-01" }, color: (book.accounts.size + accounts.size) % 8, order: 1000 + accounts.size, archived: false, linked: "" } });
    return made;
  };
  const categoryFor = (name: string, kind: Category["kind"], group: string): string => {
    if (!name) return "";
    const key = `${kind} ${name.toLocaleLowerCase()}`;
    const known = categories.get(key) ?? [...book.categories.values()].find((c) => c.kind === kind && same(c.name, name))?.id;
    if (known) return known;
    const id = `cat:${newKey()}`;
    categories.set(key, id);
    plan.newCategories.push(name);
    const inGroup = [...book.groups.values()].find((g) => same(g.name, group))?.id ?? "";
    plan.edits.push({ id, set: { name: name.slice(0, 60), kind, group: inGroup, icon: "", order: 1000 + categories.size, archived: false, carry: false } });
    return id;
  };

  rows.forEach((row, i) => {
    const get = (c: Column) => {
      const at = options.columns.indexOf(c);
      return at < 0 ? "" : (row[at] ?? "").trim();
    };
    const skip = (why: string) => void plan.skipped.push({ row: i + 2, why });
    const date = readDate(get("date"), options.order);
    if (!date) return skip(t.importing.badDate(get("date")));
    const currency = get("currency").toUpperCase();
    const account = accountFor(clean(get("account"), 60), currency);
    if (!account) return skip(t.importing.noAccount);
    if (currency && isCurrency(currency) && currency !== book.accounts.get(book.purse(account.id))?.currency && currency !== account.currency) return skip(t.importing.otherCurrency(currency));

    const read = (c: Column, of = account.currency) => {
      const text = get(c).replace(/^\((.*)\)$/, "-$1");
      const hit = parseAmount(text, of, options.locale);
      return "value" in hit ? hit.value : hit.problem === "empty" ? null : NaN;
    };
    const [amount, out, into] = [read("amount"), read("out"), read("in")];
    if ([amount, out, into].some(Number.isNaN)) return skip(t.importing.badAmount(get("amount") || get("out") || get("in")));
    let value = out ? -Math.abs(out) : into ? Math.abs(into) : amount;
    if (!value) return skip(t.importing.badAmount(get("amount")));
    const word = get("type");
    let type = TYPE_WORDS.find(([re]) => re.test(word))?.[1];
    if (!type) {
      if (!out && !into && options.positiveIsSpending) value = -value;
      type = value < 0 ? "expense" : "income";
    }
    const sum: Sum = { type, amount: type === "adjust" ? value : Math.abs(value), currency: account.currency, account: account.id };
    if (type === "transfer") {
      const to = get("toAccount") ? accountFor(clean(get("toAccount"), 60), get("toCurrency").toUpperCase()) : null;
      if (!to || to.id === account.id) return skip(t.importing.noTarget);
      sum.to = to.id;
      if (to.currency !== account.currency) {
        const arrives = read("toAmount", to.currency);
        if (!arrives) return skip(t.importing.noArrival);
        sum.toAmount = Math.abs(arrives);
        sum.toCurrency = to.currency;
      }
    }
    const parts = Number(get("parts"));
    if (type === "expense" && Number.isInteger(parts) && parts > 1 && parts <= MAX_PARTS) sum.parts = parts;
    if (!isSum(sum)) return skip(t.importing.badAmount(get("amount")));

    const payee = clean(get("payee"), 200);
    const note = clean(get("note"), 2000);
    const tags = [...new Set(get("tags").split(/[,;#]/).map((x) => clean(x, 40)).filter(Boolean))].slice(0, 20);
    // Made from what the row says, so that importing a file twice doesn't add anything twice.
    const content = canonical([date, sum.type, sum.amount, sum.currency, get("account").toLowerCase() || account.id, payee, note] as Json);
    const n = (times.get(content) ?? 0) + 1;
    times.set(content, n);
    const given = get("id");
    const id = isId(given) && given.startsWith("tx:") ? given : `tx:i-${short(hashText(content))}${n > 1 ? `-${n}` : ""}`;
    if (book.txById.has(id)) return void plan.already++;
    const category = type === "transfer" || type === "adjust" ? "" : categoryFor(clean(get("category"), 60), type === "income" ? "income" : "expense", get("group"));
    plan.edits.push({ id, set: { sum: sum as unknown as Json, date, category, payee, note, tags, del: false } });
    plan.added++;
  });
  return plan;
}

/** Text that a spreadsheet would run as a formula gets a ' in front. */
const safe = (s: string) => (/^[=+@\-\t]/.test(s) ? `'${s}` : s);
const quote = (s: string) => (/[",;\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

export function exportCsv(book: Book, locale: string, txs = book.txs): string {
  const sign = decimalSign(locale);
  const separator = sign === "," ? ";" : ",";
  const rows = txs.map((tx) => {
    const { type, amount, currency, account, to, toAmount, toCurrency, parts } = tx.sum;
    const category = book.categories.get(tx.category);
    return [
      tx.date,
      t.types[type],
      plainAmount(type === "expense" || type === "transfer" ? -amount : amount, currency, sign),
      currency,
      safe(book.accounts.get(account)?.name ?? ""),
      safe(book.accounts.get(to ?? "")?.name ?? ""),
      to ? plainAmount(toAmount ?? amount, toCurrency ?? currency, sign) : "",
      to ? (toCurrency ?? currency) : "",
      safe(category?.name ?? ""),
      safe(book.groupOf(tx.category).name),
      safe(tx.payee),
      safe(tx.note),
      safe(tx.tags.join(", ")),
      parts ? String(parts) : "",
      tx.id,
    ].map(quote).join(separator);
  });
  const header = ["Date", "Type", "Amount", "Currency", "Account", "To account", "To amount", "To currency", "Category", "Group", "Payee", "Note", "Tags", "Instalments", "Id"].join(separator);
  // Excel only reads it as UTF-8 with this mark at the start.
  return `\ufeff${[header, ...rows].join("\r\n")}\r\n`;
}
