import { describe, expect, it } from "vitest";
import { exportCsv, guessColumns, guessOrder, ImportOptions, parseCsv, planImport, readDate } from "../src/csv";
import { account, category, newStore, tx } from "./helpers";

const options = (header: string[], more: Partial<ImportOptions> = {}): ImportOptions => ({ columns: guessColumns(header), order: "dmy", account: "acc:bank", positiveIsSpending: false, locale: "en", ...more });

describe("reading tables", () => {
  it("knows quotes and separators", () => {
    expect(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi"""\r\n;\r\n"two\nlines";3')).toEqual([["a", "b"], ["x;1", 'say "hi"'], ["two\nlines", "3"]]);
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv('a\tb\n"1,5"\t2')).toEqual([["a", "b"], ["1,5", "2"]]);
  });
  it("recognises columns", () => {
    expect(guessColumns(["Tarih", "Açıklama", "Tutar", "Hesap", "Kategori", "foo"])).toEqual(["date", "payee", "amount", "account", "category", ""]);
    expect(guessColumns(["Date", "Description", "Debit", "Credit", "Balance"])).toEqual(["date", "payee", "out", "in", ""]);
  });
  it("reads dates in the order that fits", () => {
    expect(guessOrder(["01.02.2026", "25.02.2026"], "en-US")).toBe("dmy");
    expect(guessOrder(["01/02/2026", "02/25/2026"], "tr")).toBe("mdy");
    expect(guessOrder(["01/02/2026"], "en-US")).toBe("mdy");
    expect(guessOrder(["01/02/2026"], "tr")).toBe("dmy");
    expect(readDate("5.3.26", "dmy")).toBe("2026-03-05");
    expect(readDate("2026-03-05T10:00:00Z", "dmy")).toBe("2026-03-05");
    expect(readDate("31.02.2026", "dmy")).toBeNull();
  });
});

describe("import", () => {
  it("adds rows once, also if the file is imported again", () => {
    const s = newStore();
    account(s, "bank");
    category(s, "Food");
    const [header, ...rows] = parseCsv("Date;Description;Amount;Category\n01.03.2026;Shop;-12,50;food\n01.03.2026;Shop;-12,50;food\n02.03.2026;Pay;1.000,00;Salary\n40.03.2026;x;1;\n03.03.2026;x;abc;");
    const plan = planImport(s.book, rows, options(header));
    expect(plan).toMatchObject({ added: 3, already: 0, newCategories: ["Salary"] });
    expect(plan.skipped.map((x) => x.row)).toEqual([5, 6]);
    const undo = s.edit(plan.edits);
    expect(s.book.balance("acc:bank", "2026-04-01")).toBe(100_000 - 2_500);
    expect(planImport(s.book, rows, options(header))).toMatchObject({ added: 0, already: 3 });
    undo();
    expect(s.book.txs).toHaveLength(0);
    s.edit(planImport(s.book, rows, options(header)).edits);
    expect(s.book.txs).toHaveLength(3);
  });
  it("never puts an amount into an account of another currency", () => {
    const s = newStore();
    account(s, "bank");
    const [header, ...rows] = parseCsv("Date,Amount,Currency,Account\n01.03.2026,-5,USD,\n01.03.2026,-5,USD,Dollars\n01.03.2026,-5,TRY,");
    const plan = planImport(s.book, rows, options(header));
    expect(plan).toMatchObject({ added: 2, newAccounts: ["Dollars"], skipped: [{ row: 2 }] });
    s.edit(plan.edits);
    expect(s.book.odd()).toEqual([]);
  });
  it.each(["en", "tr"])("brings an export (%s) back into an empty vault", (locale) => {
    const s = newStore();
    account(s, "bank");
    account(s, "usd", { currency: "USD" });
    category(s, "food");
    category(s, "pay", "", "income");
    tx(s, "2026-01-01", { amount: 123456 }, { category: "cat:food", payee: '=HYPERLINK("x")', note: "a;b\n\"c\"", tags: ["x", "y"] });
    tx(s, "2026-01-02", { amount: 900, parts: 3 }, { category: "cat:food" });
    tx(s, "2026-01-02", { amount: 900, type: "refund" }, { category: "cat:food", payee: "-5 off" });
    tx(s, "2026-01-02", { amount: 900, type: "income" }, { category: "cat:pay" });
    tx(s, "2026-01-02", { amount: -900, type: "adjust" });
    tx(s, "2026-01-02", { amount: 4000, type: "transfer", to: "acc:usd", toAmount: 100, toCurrency: "USD" });
    const text = exportCsv(s.book, locale);
    expect(text).not.toMatch(/[;,"]=HYP/);
    const [header, ...rows] = parseCsv(text);
    const fresh = newStore();
    const plan = planImport(fresh.book, rows, options(header, { account: "", order: "ymd", locale }));
    expect(plan.skipped).toEqual([]);
    fresh.edit(plan.edits);
    // The order within a day can differ, as that is the order in which they were added.
    const sorted = (x: string) => parseCsv(x).map((r) => r.join("|")).sort();
    expect(sorted(exportCsv(fresh.book, locale))).toEqual(sorted(text));
  });
});
