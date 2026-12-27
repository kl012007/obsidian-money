import { isDay, isMonth } from "./dates";
import { isCurrency, isRate, MAX_AMOUNT } from "./money";
import { Change, Json, MAX_COUNT, Stamp } from "./records";

/** What may be in a record. Used for everything that is read from a file or comes from another device. */

export const TYPES = ["expense", "income", "refund", "transfer", "adjust"] as const;
export type TxType = (typeof TYPES)[number];
export const KINDS = ["cash", "bank", "debit", "card"] as const;
export type AccountKind = (typeof KINDS)[number];
export const FREQUENCIES = ["day", "week", "month", "year"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** Kept in one field, because an amount without its currency and account means nothing. */
export interface Sum {
  type: TxType;
  /** Above zero, except for a balance correction. */
  amount: number;
  currency: string;
  account: string;
  /** The account a transfer goes to, and what arrives there if its currency is different. */
  to?: string;
  toAmount?: number;
  toCurrency?: string;
  /** In how many instalments, on a credit card. */
  parts?: number;
  /** What was paid in another currency than the account's. */
  paid?: { amount: number; currency: string };
}

export const MAX_PARTS = 48;
const MAX_CHANGE = 12_000;
const ID = /^(tx|acc|cat|grp|rule):[a-z0-9-]{1,60}$|^bud:[a-z0-9-]{1,60}:\d{4}-\d{2}$|^rate:[A-Z]{3}-[A-Z]{3}$|^set:main$/;
const LATER_ID = /^[a-z]{2,10}:[A-Za-z0-9:-]{1,80}$/;
const DEVICE = /^[a-z0-9]{1,16}$/;
const FIELD = /^[a-z][A-Za-z0-9]{0,29}$/;

type Check = (x: Json) => boolean;
const text = (max: number): Check => (x) => typeof x === "string" && x.length <= max;
const flag: Check = (x) => typeof x === "boolean";
const whole = (min: number, max: number): Check => (x) => Number.isSafeInteger(x) && (x as number) >= min && (x as number) <= max;
const one = (list: readonly string[]): Check => (x) => list.includes(x as string);
const ref = (type: string): Check => (x) => x === "" || (typeof x === "string" && x.startsWith(`${type}:`) && ID.test(x));
const orEmpty = (check: (x: unknown) => boolean): Check => (x) => x === "" || check(x);
const plain = (x: unknown): x is { [k: string]: Json } => !!x && typeof x === "object" && !Array.isArray(x);
const only = (x: object, keys: string[]) => Object.keys(x).every((k) => keys.includes(k));
const amount = whole(1, MAX_AMOUNT);
const signed = whole(-MAX_AMOUNT, MAX_AMOUNT);

export function isSum(x: unknown): x is Sum {
  if (!plain(x) || !only(x, ["type", "amount", "currency", "account", "to", "toAmount", "toCurrency", "parts", "paid"])) return false;
  const { type, to, toAmount, toCurrency, parts, paid } = x;
  if (!TYPES.includes(type as TxType) || !isCurrency(x.currency) || !x.account || !ref("acc")(x.account)) return false;
  if (!(type === "adjust" ? signed : amount)(x.amount)) return false;
  if (type === "transfer" ? !to || !ref("acc")(to) || to === x.account : to !== undefined) return false;
  if ((toAmount === undefined) !== (toCurrency === undefined)) return false;
  if (toAmount !== undefined && (type !== "transfer" || !amount(toAmount) || !isCurrency(toCurrency))) return false;
  if (parts !== undefined && (type !== "expense" || !whole(2, MAX_PARTS)(parts))) return false;
  return paid === undefined || (plain(paid) && only(paid, ["amount", "currency"]) && amount(paid.amount) && isCurrency(paid.currency));
}

const entry: Record<string, Check> = {
  sum: isSum,
  category: ref("cat"),
  payee: text(200),
  note: text(2000),
  tags: (x) => Array.isArray(x) && x.length <= 20 && x.every(text(40)),
};
const FIELDS: Record<string, Record<string, Check>> = {
  tx: { ...entry, date: isDay, rule: ref("rule") },
  rule: { ...entry, every: one(FREQUENCIES), step: whole(1, 60), start: isDay, end: orEmpty(isDay), since: isDay },
  acc: {
    name: text(60),
    kind: one(KINDS),
    currency: isCurrency,
    opening: (x) => plain(x) && only(x, ["amount", "date"]) && signed(x.amount) && isDay(x.date),
    linked: ref("acc"),
    color: whole(0, 7),
    order: whole(-1e6, 1e6),
    archived: flag,
    limit: whole(0, MAX_AMOUNT),
    statementDay: whole(1, 31),
    due: (x) => plain(x) && only(x, ["after", "day"]) && Object.keys(x).length === 1 && (x.after !== undefined ? whole(1, 60)(x.after) : whole(1, 31)(x.day)),
    minimum: whole(0, 10_000),
    cutoff: one(["this", "next"]),
    last4: (x) => typeof x === "string" && /^\d{0,4}$/.test(x),
  },
  cat: { name: text(60), kind: one(["expense", "income"]), group: ref("grp"), icon: (x) => typeof x === "string" && /^[a-z0-9-]{0,40}$/.test(x), order: whole(-1e6, 1e6), archived: flag, carry: flag },
  grp: { name: text(60), color: whole(0, 7), order: whole(-1e6, 1e6) },
  bud: { amount: (x) => x === null || whole(0, MAX_AMOUNT)(x), currency: isCurrency },
  rate: { rate: isRate, day: isDay },
  set: { currency: isCurrency, spread: flag, remind: whole(0, 30) },
};

/** Newer versions may know more fields. They are passed on as they are, within limits, so that nothing gets lost on the way. */
function harmless(x: Json, depth = 0): boolean {
  if (typeof x === "string") return x.length <= 2000;
  if (typeof x === "number") return Number.isFinite(x);
  if (x === null || typeof x === "boolean") return true;
  if (typeof x !== "object" || depth > 2) return false;
  const inside = Array.isArray(x) ? x : Object.values(x);
  return inside.length <= 40 && (Array.isArray(x) || Object.keys(x).every((k) => FIELD.test(k))) && inside.every((y) => harmless(y, depth + 1));
}

export const isDevice = (x: unknown): x is string => typeof x === "string" && DEVICE.test(x);
export const isId = (x: unknown): x is string => typeof x === "string" && (ID.test(x) || (LATER_ID.test(x) && !Object.hasOwn(FIELDS, x.split(":")[0])));
const isStamp = (x: unknown): x is Stamp => Array.isArray(x) && x.length === 2 && whole(0, MAX_COUNT)(x[0]) && isDevice(x[1]);

/** The change if everything about it is as it should be, otherwise null. Anything else that is in it is left out. */
export function readChange(x: unknown): Change | null {
  if (!plain(x) || !isId(x.id) || !isStamp(x.s) || !plain(x.set)) return null;
  const [type, , month] = x.id.split(":");
  if (type === "bud" && !isMonth(month)) return null;
  const known = Object.hasOwn(FIELDS, type) ? FIELDS[type] : {};
  const entries = Object.entries(x.set);
  // A change has to fit in one message to another device, whatever letters it is written in.
  if (!entries.length || entries.length > 40 || JSON.stringify(x.set).length > MAX_CHANGE) return null;
  for (const [field, value] of entries) {
    if (!FIELD.test(field) || field === "constructor") return null;
    const check = field === "del" ? flag : Object.hasOwn(known, field) ? known[field] : harmless;
    if (!check(value)) return null;
  }
  return { id: x.id, s: [x.s[0], x.s[1]], set: x.set };
}
