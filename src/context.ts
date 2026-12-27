import type { App } from "obsidian";
import type { VNode } from "preact";
import type { Files } from "./files";
import type { Memory, Sync } from "./sync";
import type { Edit, Store } from "./store";
import type { Language } from "./strings";

export type Page = "overview" | "activity" | "accounts" | "budget" | "flow" | "devices" | "more";
export interface Filter {
  text?: string;
  type?: string;
  account?: string;
  /** "" is for transactions without one. */
  categories?: string[];
  from?: string;
  to?: string;
  /** What to call it, if it came from tapping something. */
  title?: string;
}
export interface Route {
  page: Page;
  /** An account's page, or a part of "more". */
  id?: string;
  filter?: Filter;
}

/** Settings of this vault on this device. */
export interface LocalSettings {
  folder: string;
  /** How numbers are written, such as "tr". Empty for the way this device does it. */
  numbers: string;
  language: Language;
}

/** What the screens get from the plugin. */
export interface Kese {
  readonly app: App;
  readonly store: Store;
  readonly files: Files;
  readonly sync: Sync;
  readonly local: LocalSettings;
  /** For amounts. */
  readonly numbers: string;
  /** For dates, which are in the language of the app. */
  readonly dates: string;
  readonly today: string;
  readonly isPhone: boolean;
  /** Whether LAN Link can be used, or why not. */
  readonly link: "ready" | "missing" | "old" | "off";
  readonly deviceName: string;
  openLink(): void;
  setLocal(set: Partial<LocalSettings>): Promise<void>;
  /** Runs when anything that is shown may have changed. */
  subscribe(run: () => void): () => void;
  /** Changes data and shows a message from which it can be undone. */
  change(edits: Edit[], message?: string): void;
  notify(message: string, undo?: () => void): void;
  /** A window over everything else. */
  sheet(render: (close: () => void) => VNode, options?: { wide?: boolean; label?: string }): void;
  go(route: Route): void;
  saveFile(name: string, text: string): Promise<string>;
  readonly memory: Memory;
}
