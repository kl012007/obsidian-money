import { afterEach, describe, expect, it } from "vitest";
import { defaults } from "../src/defaults";
import { formatDay } from "../src/dates";
import { moneyShort } from "../src/money";
import { language, percentText, speak, t } from "../src/strings";
import { setLanguage } from "./obsidian";

afterEach(() => (setLanguage("en"), speak("en")));

/** Every text and function, by where it is. */
function flat(x: unknown, at = ""): [string, unknown][] {
  if (typeof x !== "object" || x === null) return [[at, x]];
  return Object.entries(x).flatMap(([k, v]) => flat(v, at ? `${at}.${k}` : k));
}

describe("Turkish", () => {
  it("has everything that is said in English", () => {
    speak("en");
    const english = flat(t);
    speak("tr");
    const turkish = new Map(flat(t));
    expect([...turkish.keys()].sort()).toEqual(english.map(([k]) => k).sort());
    expect(english.filter(([k, v]) => typeof v !== typeof turkish.get(k) || (v !== "" && turkish.get(k) === ""))).toEqual([]);
  });
  it("uses every value that the English puts in", () => {
    speak("en");
    const english = flat(t).filter(([, v]) => typeof v === "function") as [string, (...a: unknown[]) => string][];
    speak("tr");
    const turkish = new Map(flat(t)) as Map<string, (...a: unknown[]) => string>;
    for (const [k, say] of english) {
      const values: unknown[] = k.startsWith("problems.") && !k.endsWith("odd") ? ["FILE", [71, 72], "WHY"] : k === "more.everyNth" ? [7, "day"] : k === "forms.correctText" ? ["NOW", true] : [];
      for (const given of values.length ? [values] : [["AAA", "BBB"], [7, 9]]) {
        // A name where a number belongs, or the other way round, is only for the other of the two.
        let en: string;
        try { en = String(say(...given)); } catch { continue; }
        const tr = String(turkish.get(k)!(...given));
        for (const v of given.flat().filter((v) => typeof v === "number" || /^[A-Z]{3,}$/.test(String(v)))) if (en.includes(String(v))) expect(tr, k).toContain(String(v));
      }
    }
  });
  it("follows Obsidian until another one is chosen", () => {
    setLanguage("tr");
    speak("");
    expect([language, t.words.save]).toEqual(["tr", "Kaydet"]);
    speak("en");
    expect(t.words.save).toBe("Save");
    setLanguage("de");
    speak(undefined);
    expect(t.words.save).toBe("Save");
  });
  it("writes short amounts, percentages and repeats the Turkish way", () => {
    expect([moneyShort(1250000, "TRY", "tr"), percentText(0.5)]).toEqual(["₺12,5K", "50%"]);
    speak("tr");
    expect([moneyShort(1250000, "TRY", "tr"), moneyShort(250000000, "TRY", "tr"), percentText(0.5)]).toEqual(["₺12,5 B", "₺2,5 Mn", "%50"]);
    expect([2, 3, 4, 6].map(t.entry.eachNth)).toEqual(["2'de bir", "3'te bir", "4'te bir", "6'da bir"]);
    expect([t.more.everyNth(2, "week"), t.words.inDays(1), formatDay("2026-08-04", "tr")]).toEqual(["2 haftada bir", "1 gün sonra", "4 Ağu 2026"]);
  });
  it("starts with Turkish categories under the same ids", () => {
    const english = defaults();
    speak("tr");
    const turkish = defaults();
    expect(turkish.map((c) => c.id)).toEqual(english.map((c) => c.id));
    expect(turkish.find((c) => c.id === "cat:rent")!.set.name).toBe("Kira");
    expect(turkish.every((c) => c.set.name)).toBe(true);
  });
});
