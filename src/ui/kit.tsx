import { setIcon } from "obsidian";
import { ComponentChildren, createContext, JSX, RefObject } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Totals } from "../book";
import type { Kese } from "../context";
import { money, moneyParts } from "../money";
import { t } from "../strings";

export const Context = createContext<Kese>(null as unknown as Kese);
export const useKese = (): Kese => useContext(Context);

/** Draws again whenever something changed. Used once at the top of each window. */
export function useChanges(kese: Kese): void {
  const [, set] = useState(0);
  useEffect(() => kese.subscribe(() => set((n) => n + 1)), [kese]);
}

export const cls = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");

export function Icon({ name, class: extra }: { name: string; class?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    ref.current.replaceChildren();
    setIcon(ref.current, name || "circle");
    if (!ref.current.firstChild) setIcon(ref.current, "circle");
  }, [name]);
  return <span ref={ref} class={cls("kese-icon", extra)} aria-hidden="true" />;
}

/** An amount with small decimals. */
export function Money({ value, currency, plus, round, class: extra }: { value: number; currency: string; plus?: boolean; round?: boolean; class?: string }) {
  const { numbers } = useKese();
  const p = moneyParts(value, currency, numbers, { plus, round });
  const symbol = <span class="kese-symbol">{p.symbol}</span>;
  return (
    <span class={cls("kese-money", p.symbol.length > 1 && "is-code", extra)}>
      {p.sign && <span class="kese-sign">{p.sign}</span>}
      {p.symbolFirst && symbol}
      {p.whole}
      {p.fraction && <span class="kese-fraction">{p.fraction}</span>}
      {!p.symbolFirst && symbol}
    </span>
  );
}

/** Says what isn't in a sum because there is no rate for it. */
export function Apart({ apart, short }: { apart: Totals["apart"]; short?: boolean }) {
  const kese = useKese();
  if (!apart.size) return null;
  const list = [...apart].map(([c, v]) => money(v, c, kese.numbers)).join(", ");
  return (
    <button type="button" class="kese-apart" onClick={() => kese.go({ page: "more", id: "rates" })}>
      <Icon name="coins" />
      <span>{short ? t.money.apartShort(list) : t.money.apart(list)}</span>
    </button>
  );
}

type ButtonProps = { onClick: () => void; children?: ComponentChildren; icon?: string; kind?: "main" | "plain" | "danger" | "ghost"; disabled?: boolean; label?: string; class?: string };
export function Button({ onClick, children, icon, kind = "plain", disabled, label, class: extra }: ButtonProps) {
  return (
    <button type="button" class={cls("kese-button", `is-${kind}`, !children && "is-icon", extra)} onClick={onClick} disabled={disabled} aria-label={label}>
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  const at = options.findIndex(([v]) => v === value);
  return (
    <div class="kese-segments" role="radiogroup" aria-label={label} style={{ "--n": options.length, "--at": Math.max(0, at) }}>
      <span class="kese-segments-mark" hidden={at < 0} />
      {options.map(([v, text]) => (
        <button type="button" key={v} role="radio" aria-checked={v === value} class={cls(v === value && "is-on")} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, error, children, row }: { label: string; hint?: ComponentChildren; error?: string; children: ComponentChildren; row?: boolean }) {
  return (
    <label class={cls("kese-field", row && "is-row", error && "is-wrong")}>
      <span class="kese-field-name">{label}</span>
      {children}
      {(error || hint) && <span class="kese-field-hint">{error || hint}</span>}
    </label>
  );
}

type TextProps = { value: string; onChange: (v: string) => void; type?: "text" | "number" | "date" | "month"; inputMode?: "decimal" | "numeric"; class?: string; maxLength?: number; placeholder?: string; min?: number; max?: number; onFocus?: () => void; onBlur?: () => void; "aria-label"?: string; "data-autofocus"?: boolean };
export function Text({ value, onChange, ...rest }: TextProps) {
  const all = { autocomplete: "off", type: "text", ...rest, value, onInput: (e: Event) => onChange((e.currentTarget as HTMLInputElement).value) } as JSX.IntrinsicElements["input"];
  return <input {...all} />;
}

export function Select({ value, onChange, children, disabled, "aria-label": label }: { value: string; onChange: (v: string) => void; children: ComponentChildren; disabled?: boolean; "aria-label"?: string }) {
  return (
    <span class="kese-select">
      <select aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {children}
      </select>
      <Icon name="chevron-down" />
    </span>
  );
}

export function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (on: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" class="kese-switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span class="kese-switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      <span class={cls("kese-switch-knob", on && "is-on")} />
    </button>
  );
}

/** A share of a whole. `mark` is where it should be by now. */
export function Meter({ part, tone, color, mark, label }: { part: number; tone?: "ok" | "warn" | "bad"; color?: number; mark?: number; label: string }) {
  return (
    <span class={cls("kese-meter", tone && `is-${tone}`)} data-color={color} role="img" aria-label={label}>
      <span style={{ width: `${Math.min(100, Math.max(part > 0 ? 1.5 : 0, part * 100))}%` }} />
      {mark !== undefined && <i style={{ left: `${mark * 100}%` }} />}
    </span>
  );
}

export function Section({ title, action, children, class: extra }: { title?: ComponentChildren; action?: ComponentChildren; children: ComponentChildren; class?: string }) {
  return (
    <section class={cls("kese-section", extra)}>
      {(title || action) && (
        <header>
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Empty({ icon, title, text, children }: { icon: string; title: string; text?: string; children?: ComponentChildren }) {
  return (
    <div class="kese-empty">
      <Icon name={icon} />
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

/** The width of something, for drawings that have to fit. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, set] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    set(ref.current.clientWidth);
    const watch = new ResizeObserver(([entry]) => set(Math.round(entry.contentRect.width)));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return width;
}

/** The top of a window, with the way out. */
export function SheetHead({ title, close, children }: { title: string; close: () => void; children?: ComponentChildren }) {
  return (
    <header class="kese-sheet-head">
      <h2>{title}</h2>
      {children}
      <button type="button" class="kese-close" aria-label={t.words.close} onClick={close}>
        <Icon name="x" />
      </button>
    </header>
  );
}

export function confirm(kese: Kese, options: { title: string; text: string; yes: string; danger?: boolean; run: () => void }): void {
  kese.sheet((close) => (
    <div class="kese-form">
      <SheetHead title={options.title} close={close} />
      <p class="kese-say">{options.text}</p>
      <footer class="kese-actions">
        <Button onClick={close}>{t.words.cancel}</Button>
        <Button kind={options.danger ? "danger" : "main"} onClick={() => (close(), options.run())}>
          {options.yes}
        </Button>
      </footer>
    </div>
  ));
}
