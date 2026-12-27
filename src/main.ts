import { debounce, FileView, getLanguage, ItemView, Modal, normalizePath, Notice, Platform, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { h, render, VNode } from "preact";
import { upcoming } from "./cards";
import type { Kese, LocalSettings, Route } from "./context";
import { daysBetween, today } from "./dates";
import { Files } from "./files";
import { money } from "./money";
import { addDue } from "./recurring";
import { isDevice } from "./schema";
import { Edit, newKey, Store } from "./store";
import { language, speak, t } from "./strings";
import { Memory, PeerInfo, readMemory, Sync } from "./sync";
import { Main } from "./ui/app";
import { openEntry } from "./ui/entry";
import { Context } from "./ui/kit";
import { when } from "./ui/lists";
import { exportAll } from "./ui/more";

const VIEW = "kese-view";
const LINK = "lan-link";

/** The part of LAN Link's API that is used here. See github.com/kl012007/obsidian-lan-link */
interface LanLink {
  version: number;
  open(): void;
  channel(id: string): {
    send(data: unknown, to?: string): void;
    onMessage(cb: (data: unknown, from?: PeerInfo) => void): () => void;
    /** Came with LAN Link 0.4.0. */
    onPeers?(cb: (peers: PeerInfo[]) => void): () => void;
  };
}
interface Plugins {
  plugins: Record<string, { api?: LanLink } | undefined>;
  manifests: Record<string, unknown>;
}

export default class KesePlugin extends Plugin implements Kese {
  store!: Store;
  files!: Files;
  sync!: Sync;
  memory!: Memory;
  local: LocalSettings = { folder: "Money", numbers: "", language: "" };
  today = today();
  ready = false;
  private listeners = new Set<() => void>();
  private channel: ReturnType<LanLink["channel"]> | null = null;
  private lanLink: LanLink | null = null;
  private detach: (() => void)[] = [];
  private asked = new Set<string>();
  private sheets = new Set<Modal>();

  async onload(): Promise<void> {
    this.local = { ...this.local, ...((await this.loadData()) as Partial<LocalSettings> | null) };
    speak(this.local.language);
    // These belong to this vault on this device. Plugin settings get copied along with a vault, and these must not.
    const saved = this.app.loadLocalStorage("kese-device") as unknown;
    const device = isDevice(saved) ? saved : newKey(8);
    this.app.saveLocalStorage("kese-device", device);
    this.memory = readMemory(this.app.loadLocalStorage("kese-sync"));
    this.store = new Store(device);
    this.files = new Files(this.app.vault.adapter, this.local.folder, this.store, () => this.changed());

    this.registerView(VIEW, (leaf) => new KeseView(leaf, this));
    this.addRibbonIcon("wallet", t.name, () => void this.open());
    this.addCommand({ id: "open", name: t.commands.open, callback: () => void this.open() });
    this.addCommand({ id: "add", name: t.commands.add, icon: "plus", callback: () => this.add() });
    this.addCommand({ id: "devices", name: t.commands.devices, callback: () => this.go({ page: "devices" }) });
    this.addCommand({ id: "export", name: t.commands.export, callback: () => void exportAll(this) });
    // For a shortcut on the home screen: obsidian://kese opens the window to add something. It never saves by itself.
    this.registerObsidianProtocolHandler("kese", () => this.add());
    this.addSettingTab(new Tab(this.app, this));

    this.app.workspace.onLayoutReady(() => void this.start());
  }

  private async start(): Promise<void> {
    await this.files.load();
    this.store.onChange((changes, origin) => {
      if (origin !== "file") this.files.save(changes);
      this.changed();
    });
    const write = () => this.app.saveLocalStorage("kese-sync", this.memory);
    const remember = debounce(write, 500);
    const decided = () => JSON.stringify([this.memory.role, Object.keys(this.memory.approved), this.memory.hub?.peer, this.memory.hub?.state]);
    let before = decided();
    this.sync = new Sync(
      this.store,
      this.memory,
      (data, to) => {
        if (!this.channel) throw new Error("Not connected");
        this.channel.send(data, to);
      },
      () => this.deviceName,
      () => {
        // What a person decided about devices must not get lost if the app is closed right after.
        if (before !== (before = decided())) write();
        remember();
        this.announce();
        this.changed();
      }
    );
    this.ready = true;
    this.newDay();
    this.changed();
    this.attach();
    this.registerEvent(this.app.workspace.on("lan-link:ready" as "quit", () => this.attach()));
    this.registerInterval(window.setInterval(() => this.tick(), 1000));

    const refresh = debounce(() => void this.files.refresh(), 800, true);
    const touched = (file: TAbstractFile, from?: string) => {
      if (this.files.concerns(file.path) || (from && this.files.concerns(from))) refresh();
    };
    this.registerEvent(this.app.vault.on("create", (f) => touched(f)));
    this.registerEvent(this.app.vault.on("modify", (f) => touched(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => touched(f)));
    this.registerEvent(
      this.app.vault.on("rename", (f, from) => {
        if (from !== this.files.folder) return touched(f, from);
        this.files.folder = this.local.folder = f.path;
        void this.saveData(this.local);
        this.changed();
      })
    );
    this.registerDomEvent(document, "visibilitychange", () => document.hidden ? void this.files.flush() : this.newDay());
  }

  onunload(): void {
    this.detach.forEach((run) => run());
    this.sheets.forEach((s) => s.close());
    if (this.ready) void this.files.stop();
  }

  private tick(): void {
    if (today() !== this.today) this.newDay();
    // LAN Link can be turned on, off or updated at any time.
    const api = (this.app as unknown as { plugins: Plugins }).plugins.plugins[LINK]?.api ?? null;
    if (api !== this.lanLink) this.attach();
    this.sync.tick();
  }

  /** Repeating entries and reminders, once a day and when Obsidian opens. */
  private newDay(): void {
    if (!this.ready) return;
    this.today = today();
    if (!this.store.book.currency) return;
    const added = addDue(this.store, this.today);
    if (added.length) new Notice(t.notices.recurring(added.length));
    const { book } = this.store;
    if (book.remind && this.app.loadLocalStorage("kese-reminded") !== this.today) {
      const soon = upcoming(book, this.today).filter((u) => u.what === "due" && daysBetween(this.today, u.day) <= book.remind);
      if (soon.length) this.app.saveLocalStorage("kese-reminded", this.today);
      for (const u of soon) {
        const text = t.cards.remind(u.card.account.name, money(u.value, u.card.account.currency, this.numbers), when(daysBetween(this.today, u.day)).toLocaleLowerCase(language));
        const notice = new Notice(text, 15_000);
        notice.messageEl.addEventListener("click", () => this.go({ page: "accounts", id: u.card.account.id }));
      }
    }
    this.changed();
  }

  // LAN Link

  get link(): Kese["link"] {
    const all = (this.app as unknown as { plugins: Plugins }).plugins;
    if (!all.plugins[LINK]?.api) return all.manifests[LINK] ? "off" : "missing";
    return this.channel ? "ready" : "old";
  }
  get deviceName(): string {
    return (this.app.loadLocalStorage("lan-link-device-name") as string | null) ?? (Platform.isIosApp ? "iPhone" : Platform.isAndroidApp ? "Android" : t.name);
  }
  openLink(): void {
    this.lanLink?.open();
  }

  private attach(): void {
    this.detach.forEach((run) => run());
    [this.detach, this.channel] = [[], null];
    this.lanLink = (this.app as unknown as { plugins: Plugins }).plugins.plugins[LINK]?.api ?? null;
    if (this.lanLink?.version === 1) {
      const channel = this.lanLink.channel(this.manifest.id);
      if (channel.onPeers) {
        this.channel = channel;
        this.detach = [channel.onMessage((data, from) => this.sync.receive(data, from)), channel.onPeers((peers) => this.sync.setPeers(peers))];
      }
    }
    if (!this.channel) this.sync.setPeers([]);
    this.changed();
  }

  /** Someone asks to be let in while the hub is doing something else. */
  private announce(): void {
    for (const [id, r] of this.sync.requests) {
      if (this.asked.has(id + r.code)) continue;
      this.asked.add(id + r.code);
      const notice = new Notice(t.notices.asks(r.name), 15_000);
      notice.messageEl.addEventListener("click", () => this.go({ page: "devices" }));
    }
  }

  // For the screens

  get numbers(): string {
    return this.local.numbers || navigator.language || getLanguage();
  }
  get dates(): string {
    if (language === "tr") return "tr";
    return /^en-(US|CA|PH)$|^en$/.test(navigator.language) && !this.local.numbers ? "en-US" : "en-GB";
  }
  get isPhone(): boolean {
    return Platform.isPhone;
  }

  subscribe(run: () => void): () => void {
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  }
  private frame = 0;
  changed(): void {
    if (this.frame) return;
    this.frame = window.setTimeout(() => {
      this.frame = 0;
      this.listeners.forEach((run) => run());
    });
  }

  change(edits: Edit[], message?: string): void {
    let undo: () => void;
    try {
      undo = this.store.edit(edits);
    } catch (e) {
      new Notice((e as Error).message, 0);
      throw e;
    }
    addDue(this.store, this.today);
    if (message) this.notify(message, undo);
  }

  private undoable: Notice | null = null;
  notify(message: string, undo?: () => void): void {
    const content = document.createDocumentFragment();
    content.append(message);
    const notice = new Notice(content, undo ? 7000 : 4000);
    if (!undo) return;
    // Only the last thing can be taken back, so that nothing is pulled out from under something newer.
    this.undoable?.hide();
    this.undoable = notice;
    notice.messageEl.addClass("kese-toast");
    notice.messageEl.createEl("button", { text: t.notices.undo }).addEventListener("click", () => {
      undo();
      notice.hide();
      new Notice(t.notices.undone);
    });
  }

  sheet(view: (close: () => void) => VNode, options: { wide?: boolean; label?: string } = {}): void {
    const modal = new Modal(this.app);
    modal.modalEl.addClass("kese-sheet", "kese-theme");
    if (options.wide) modal.modalEl.addClass("is-wide");
    if (options.label) modal.modalEl.addClass(`is-${options.label}`);
    modal.onOpen = () => {
      this.sheets.add(modal);
      render(h(Context.Provider, { value: this as Kese, children: view(() => modal.close()) }), modal.contentEl);
      // On a phone this would bring up the keyboard, over half of the window.
      const first = modal.contentEl.querySelector<HTMLElement>("[data-autofocus]:not([data-autofocus=false])");
      const focus = () => (first && (!this.isPhone || options.label === "entry") ? first : modal.contentEl).focus();
      modal.contentEl.tabIndex = -1;
      focus();
      window.setTimeout(focus); // Obsidian moves it to the window itself after this
    };
    modal.onClose = () => {
      this.sheets.delete(modal);
      render(null, modal.contentEl);
    };
    modal.open();
  }

  private add(): void {
    if (!this.ready) return void new Notice(t.notices.notReady);
    if (!this.store.book.currency) return void this.open();
    openEntry(this);
  }

  go(route: Route): void {
    void this.open(route);
  }
  async open(route?: Route): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getLeaf(workspace.getMostRecentLeaf()?.view instanceof FileView ? "tab" : false);
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (route && leaf.view instanceof KeseView) leaf.view.go(route);
  }

  async setLocal(set: Partial<LocalSettings>): Promise<void> {
    if (set.folder !== undefined) {
      const to = normalizePath(set.folder);
      try {
        await this.files.flush();
        const old = this.app.vault.getAbstractFileByPath(this.files.folder);
        const { adapter } = this.app.vault;
        if (await adapter.exists(to)) throw new Error(t.settings.folderExists(to));
        const parent = to.split("/").slice(0, -1).join("/");
        if (parent && !(await adapter.exists(parent))) await adapter.mkdir(parent);
        // The "rename" event then changes the setting.
        if (old) await this.app.fileManager.renameFile(old, to);
        else this.files.folder = this.local.folder = to;
        this.notify(t.settings.moved);
      } catch (e) {
        this.notify(t.settings.moveFailed((e as Error).message));
      }
    }
    if (set.numbers !== undefined) this.local.numbers = set.numbers;
    if (set.language !== undefined) speak((this.local.language = set.language));
    await this.saveData(this.local);
    this.changed();
  }

  async saveFile(name: string, text: string): Promise<string> {
    const { vault } = this.app;
    const folder = `${this.local.folder}/Exports`;
    let path = "";
    for (const part of folder.split("/")) {
      path = path ? `${path}/${part}` : part;
      if (!(await vault.adapter.exists(path))) await vault.createFolder(path);
    }
    const dot = name.lastIndexOf(".");
    for (let n = 1; ; n++) {
      const at = `${folder}/${name.slice(0, dot)}${n > 1 ? ` ${n}` : ""}${name.slice(dot)}`;
      if (await vault.adapter.exists(at)) continue;
      const file: TFile = await vault.create(at, text);
      return file.path;
    }
  }
}

class KeseView extends ItemView {
  private route: Route = { page: "overview" };
  navigation = true;

  constructor(leaf: WorkspaceLeaf, private plugin: KesePlugin) {
    super(leaf);
  }
  getViewType(): string {
    return VIEW;
  }
  getDisplayText(): string {
    return t.name;
  }
  getIcon(): string {
    return "wallet";
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), page: this.route.page, id: this.route.id };
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const { page, id } = (state ?? {}) as { page?: unknown; id?: unknown };
    if (typeof page === "string" && page in t.pages) this.route = { page: page as Route["page"], id: typeof id === "string" ? id : undefined };
    await super.setState(state, result);
    this.draw();
  }

  go(route: Route): void {
    this.route = route;
    this.draw();
    this.app.workspace.requestSaveLayout();
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("kese-view", "kese-theme");
    this.register(this.plugin.subscribe(() => !this.drawn && this.draw()));
    this.draw();
  }
  async onClose(): Promise<void> {
    render(null, this.contentEl);
  }

  private drawn = false;
  private draw(): void {
    if (!this.plugin.ready) return;
    this.drawn = true;
    render(h(Main, { kese: this.plugin, route: this.route, go: (r: Route) => this.go(r) }), this.contentEl);
  }
}

class Tab extends PluginSettingTab {
  constructor(app: KesePlugin["app"], private plugin: KesePlugin) {
    super(app, plugin);
  }
  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl).setName(t.name).setDesc(t.settings.tab).addButton((b) =>
      b.setButtonText(t.settings.open).setCta().onClick(() => {
        (this.app as unknown as { setting: { close(): void } }).setting.close();
        this.plugin.go({ page: "more", id: "settings" });
      })
    );
  }
}
