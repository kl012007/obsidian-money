import type { Json } from "./records";
import { t } from "./strings";

/** Icons for the categories to start with. Their names are in the strings, by the same keys. */
const GROUPS: [group: string, categories: [string, string][]][] = [
  ["home", [["rent", "house"], ["bills", "lightbulb"], ["internet", "smartphone"], ["household", "sofa"]]],
  ["food", [["groceries", "shopping-basket"], ["restaurants", "utensils"], ["coffee", "coffee"]]],
  ["transport", [["transit", "bus"], ["car", "car"], ["fuel", "fuel"], ["travel", "plane"]]],
  ["shopping", [["clothes", "shirt"], ["electronics", "laptop"], ["gifts", "gift"]]],
  ["health", [["doctor", "heart-pulse"], ["sport", "dumbbell"], ["care", "sparkles"]]],
  ["free", [["fun", "clapperboard"], ["subscriptions", "receipt"], ["hobbies", "music"]]],
  ["family", [["children", "baby"], ["education", "graduation-cap"], ["pets", "paw-print"]]],
  ["money", [["fees", "percent"], ["taxes", "landmark"], ["other", "circle-dot"]]],
];
const INCOME: [string, string][] = [["salary", "briefcase"], ["freelance", "laptop"], ["interest", "trending-up"], ["gifted", "gift"], ["otherincome", "banknote"]];

/** The same ids on every device, so that two devices that were both set up have them only once after they are linked. */
export function defaults(): { id: string; set: { [field: string]: Json } }[] {
  const names = t.categories as Record<string, string>;
  const out: { id: string; set: { [field: string]: Json } }[] = [];
  let order = 0;
  GROUPS.forEach(([group, categories], i) => {
    out.push({ id: `grp:${group}`, set: { name: (t.groups as Record<string, string>)[group], color: i, order: i } });
    for (const [key, icon] of categories) out.push({ id: `cat:${key}`, set: { name: names[key], kind: "expense", group: `grp:${group}`, icon, order: order++, archived: false, carry: false } });
  });
  for (const [key, icon] of INCOME) out.push({ id: `cat:${key}`, set: { name: names[key], kind: "income", group: "", icon, order: order++, archived: false, carry: false } });
  return out;
}
