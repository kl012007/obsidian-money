import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Kese, Page, Route } from "../context";
import { t } from "../strings";
import { AccountPage, Accounts } from "./accounts";
import { Activity } from "./activity";
import { BudgetPage } from "./budget";
import { Devices, syncState } from "./devices";
import { openEntry } from "./entry";
import { FlowPage } from "./flowpage";
import { cls, Context, Icon, useChanges, useWidth } from "./kit";
import { More, Problems } from "./more";
import { Overview } from "./overview";
import { Welcome } from "./welcome";

const ICON: Record<Page, string> = { overview: "wallet", activity: "receipt-text", accounts: "credit-card", budget: "target", flow: "waves", devices: "radio-tower", more: "menu" };
const RAIL: Page[] = ["overview", "activity", "accounts", "budget", "flow", "devices", "more"];
const TABS: Page[] = ["overview", "activity", "flow", "accounts", "more"];

export function Main({ kese, route, go }: { kese: Kese; route: Route; go: (r: Route) => void }) {
  useChanges(kese);
  const ref = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const narrow = width < 760;
  const place = `${route.page} ${route.id ?? ""}`;
  useLayoutEffect(() => void (scroller.current && (scroller.current.scrollTop = 0)), [place]);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const { book } = kese.store;
  const state = syncState(kese);
  const tab = (p: Page) => (p === route.page || (p === "more" && narrow && ["budget", "devices"].includes(route.page))) && !(p === "activity" && route.filter?.title);

  const inner = () => {
    if (!book.currency && route.page !== "devices") return <Welcome />;
    switch (route.page) {
      case "activity": return <Activity filter={route.filter ?? {}} onFilter={(filter) => go({ page: "activity", filter })} />;
      case "accounts": return route.id ? <AccountPage key={route.id} id={route.id} /> : <Accounts />;
      case "budget": return <BudgetPage />;
      case "flow": return <FlowPage />;
      case "devices": return <Devices />;
      case "more": return <More id={route.id} />;
      default: return <Overview />;
    }
  };
  const nav = (p: Page) => (
    <button type="button" key={p} class={cls(tab(p) && "is-on")} aria-current={tab(p) ? "page" : undefined} aria-label={t.pages[p]} onClick={() => go({ page: p })}>
      <span class="kese-nav-icon">
        <Icon name={ICON[p]} />
        {((p === "devices" && !narrow) || (p === "more" && narrow)) && state && state.tone !== "off" && <i class={`is-${state.tone}`} />}
      </span>
      <span>{narrow ? t.tabs[p] : t.pages[p]}</span>
    </button>
  );
  return (
    <Context.Provider value={kese}>
      <div class={cls("kese", narrow ? "is-narrow" : "is-wide", width > 1180 && "is-roomy", ready && "is-ready")} ref={ref}>
        {book.currency && !narrow && (
          <nav class="kese-rail">
            <span class="kese-logo"><Logo />Kese</span>
            <button type="button" class="kese-add" onClick={() => openEntry(kese)}><Icon name="plus" /><span>{t.entry.title}</span></button>
            {RAIL.map(nav)}
            {state && <button type="button" class={cls("kese-sync", `is-${state.tone}`)} onClick={() => go({ page: "devices" })}><i />{state.text}</button>}
          </nav>
        )}
        <main class="kese-scroll" ref={scroller}>
          <Problems />
          {width > 0 && inner()}
        </main>
        {book.currency && narrow && (
          <nav class="kese-tabs">
            {TABS.slice(0, 2).map(nav)}
            <button type="button" class="kese-add" aria-label={t.entry.title} onClick={() => openEntry(kese, route.page === "accounts" && route.id ? { account: route.id } : {})}><Icon name="plus" /></button>
            {TABS.slice(2, 4).map(nav)}
            {nav("more")}
          </nav>
        )}
      </div>
    </Context.Provider>
  );
}

/** A purse, drawn from the same eight-pointed star as the cards. */
export const Logo = () => (
  <svg class="kese-mark" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 1.5 15.1 4.4H19.6V8.9L22.5 12 19.6 15.1V19.6H15.1L12 22.5 8.9 19.6H4.4V15.1L1.5 12 4.4 8.9V4.4H8.9Z" />
    <circle cx="12" cy="12" r="3.6" />
  </svg>
);
