import type { Kese } from "../context";
import { formatDay, today } from "../dates";
import { t } from "../strings";
import { Button, cls, confirm, Empty, Icon, Section, useKese } from "./kit";

function ago(at: number, kese: Kese): string {
  if (!at) return t.hub.never;
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 2) return t.hub.justNow;
  if (minutes < 60) return t.hub.minutesAgo(minutes);
  const time = new Intl.DateTimeFormat(kese.dates, { hour: "2-digit", minute: "2-digit" }).format(at);
  const day = today(new Date(at));
  return day === kese.today ? t.hub.todayAt(time) : `${formatDay(day, kese.dates)}, ${time}`;
}

/** A drawing of who is connected to whom. */
function Star({ hub, others }: { hub: string; others: { name: string; on: boolean }[] }) {
  const shown = others.slice(0, 6);
  return (
    <div class="kese-star" aria-hidden="true">
      <span class="kese-star-hub"><Icon name="monitor" />{hub}</span>
      <span class="kese-star-lines">{shown.map((o, i) => <i key={i} class={cls(o.on && "is-on")} />)}</span>
      <span class="kese-star-others">{shown.map((o, i) => <span key={i} class={cls(o.on && "is-on")}><Icon name="smartphone" />{o.name}</span>)}</span>
    </div>
  );
}

/** One line at the top of the app about syncing. */
export function syncState(kese: Kese): { text: string; tone: "ok" | "wait" | "off" | "bad" } | null {
  const { memory, sync } = kese;
  if (memory.role === "off") return null;
  if (memory.role === "hub") {
    if (sync.requests.size) return { text: t.hub.asks(sync.requests.size), tone: "wait" };
    const on = Object.keys(memory.approved).filter(sync.isLive).length;
    return { text: t.hub.connected(on), tone: on ? "ok" : "off" };
  }
  const { hub } = memory;
  if (!hub) return { text: t.hub.noHub, tone: "off" };
  const waiting = sync.pending(hub.peer);
  if (hub.state !== "linked") return { text: t.hub.states[hub.state](hub.name), tone: "bad" };
  if (!sync.isLive(hub.peer)) return { text: waiting ? t.hub.waiting(waiting) : t.hub.offline, tone: waiting ? "wait" : "off" };
  return waiting || sync.busy ? { text: t.hub.syncing, tone: "wait" } : { text: t.hub.inSync, tone: "ok" };
}

export function Devices() {
  const kese = useKese();
  const { memory, sync } = kese;
  const approved = Object.entries(memory.approved);
  const problem = (peer: string) => {
    const p = sync.problem(peer);
    // The hub's own versions of this are at the top.
    if (!p || (memory.hub && p.what in t.hub.statesText)) return null;
    return <p class="kese-warning"><Icon name="triangle-alert" />{p.what === "refused-data" ? t.hub.refusedData(p.count) : p.what === "send" ? t.hub.sendFailed : t.hub.statesText[p.what]}</p>;
  };
  const link = kese.link;
  return (
    <div class="kese-page is-reading">
      <header class="kese-page-head">
        {!kese.store.book.currency && <Button icon="arrow-left" kind="ghost" label={t.words.back} onClick={() => kese.go({ page: "overview" })} />}
        <h1>{t.pages.devices}</h1>
        <div class="kese-page-tools">{link === "ready" && <Button icon="radio-tower" onClick={() => kese.openLink()}>{t.hub.openLink}</Button>}</div>
      </header>

      {link !== "ready" && (
        <div class="kese-notice">
          <Icon name={link === "old" ? "circle-arrow-up" : "unplug"} />
          <div>
            <strong>{t.hub.link[link][0]}</strong>
            <p>{t.hub.link[link][1]}</p>
          </div>
        </div>
      )}

      {memory.role === "off" && (
        <>
          <p class="kese-say">{t.hub.intro}</p>
          <div class="kese-choices">
            <button type="button" onClick={() => sync.setRole("hub")}>
              <Icon name="monitor" />
              <strong>{t.hub.beHub}</strong>
              <span>{t.hub.beHubText}</span>
            </button>
            <button type="button" onClick={() => sync.setRole("device")}>
              <Icon name="smartphone" />
              <strong>{t.hub.beDevice}</strong>
              <span>{t.hub.beDeviceText}</span>
            </button>
          </div>
        </>
      )}

      {memory.role === "hub" && (
        <>
          <Star hub={kese.deviceName} others={approved.map(([peer, a]) => ({ name: a.name, on: sync.isLive(peer) }))} />
          {[...sync.requests.values()].map((r) => (
            <div key={r.id} class="kese-request">
              <div>
                <strong>{t.hub.wants(r.name)}</strong>
                <p>{t.hub.wantsText}</p>
                {memory.approved[r.id] && <p class="kese-warning"><Icon name="triangle-alert" />{t.hub.otherVault}</p>}
              </div>
              <span class="kese-code">{r.code}</span>
              <div class="kese-together">
                <Button onClick={() => sync.decline(r.id)}>{t.hub.decline}</Button>
                <Button kind="main" onClick={() => sync.approve(r.id)}>{t.hub.approve}</Button>
              </div>
            </div>
          ))}
          <Section title={t.hub.devices}>
            {approved.map(([peer, a]) => {
              const pending = sync.pending(peer);
              return (
                <div key={peer} class="kese-device">
                  <span class={cls("kese-dot-state", sync.isLive(peer) && "is-on")} />
                  <span class="kese-row-text">
                    <span class="kese-row-title">{a.name}</span>
                    <small>{sync.isLive(peer) ? (pending ? t.hub.sending(pending) : t.hub.inSync) : pending ? t.hub.toSend(pending) : t.hub.offline} · {t.hub.last(ago(a.last, kese))}</small>
                    <small class="kese-finger">{t.hub.id(peer.slice(0, 11))}</small>
                    {problem(peer)}
                  </span>
                  <Button kind="ghost" onClick={() => confirm(kese, { title: t.hub.removeTitle(a.name), text: t.hub.removeText, yes: t.hub.remove, danger: true, run: () => sync.remove(peer) })}>{t.hub.remove}</Button>
                </div>
              );
            })}
            {!approved.length && !sync.requests.size && <Empty icon="smartphone" title={t.hub.noDevices} />}
          </Section>
          <ol class="kese-steps">{t.hub.hubSteps.map((s) => <li key={s}>{s}</li>)}</ol>
        </>
      )}

      {memory.role === "device" && (
        <>
          {memory.hub ? (
            <>
              <Star hub={memory.hub.name} others={[{ name: kese.deviceName, on: sync.isLive(memory.hub.peer) }]} />
              {memory.hub.state === "asking" ? (
                <div class="kese-request">
                  <div>
                    <strong>{sync.silent ? t.hub.silent(memory.hub.name) : t.hub.asking(memory.hub.name)}</strong>
                    <p>{sync.silent ? t.hub.silentText : t.hub.askingText}</p>
                  </div>
                  {sync.code && <span class="kese-code">{sync.code}</span>}
                </div>
              ) : memory.hub.state !== "linked" ? (
                <div class="kese-notice">
                  <Icon name="triangle-alert" />
                  <div>
                    <strong>{t.hub.states[memory.hub.state](memory.hub.name)}</strong>
                    <p>{t.hub.statesText[memory.hub.state]}</p>
                    {memory.hub.state !== "older" && memory.hub.state !== "newer" && <Button onClick={() => sync.askAgain()}>{t.hub.askAgain}</Button>}
                  </div>
                </div>
              ) : null}
              <Section title={t.hub.yourHub}>
                <div class="kese-device">
                  <span class={cls("kese-dot-state", sync.isLive(memory.hub.peer) && "is-on")} />
                  <span class="kese-row-text">
                    <span class="kese-row-title">{memory.hub.name}</span>
                    <small>{syncState(kese)?.text} · {t.hub.last(ago(memory.hub.last, kese))}</small>
                    <small class="kese-finger">{t.hub.id(memory.hub.peer.slice(0, 11))}</small>
                    {problem(memory.hub.peer)}
                  </span>
                  {sync.isLive(memory.hub.peer) && <Button icon="refresh-cw" kind="ghost" label={t.hub.syncNow} onClick={() => sync.now()} />}
                  <Button kind="ghost" onClick={() => confirm(kese, { title: t.hub.leaveTitle, text: t.hub.leaveText, yes: t.hub.leave, danger: true, run: () => sync.leaveHub() })}>{t.hub.leave}</Button>
                </div>
              </Section>
            </>
          ) : (
            <Section title={t.hub.choose}>
              <p class="kese-say">{t.hub.chooseText}</p>
              {sync.online.map((p) => (
                <button type="button" key={p.id} class="kese-device" onClick={() => confirm(kese, { title: t.hub.useTitle(p.name), text: t.hub.useText, yes: t.hub.use, run: () => sync.chooseHub(p.id) })}>
                  <span class="kese-dot-state is-on" />
                  <span class="kese-row-text"><span class="kese-row-title">{p.name}</span><small class="kese-finger">{t.hub.id(p.id.slice(0, 11))}</small></span>
                  <Icon name="chevron-right" />
                </button>
              ))}
              {!sync.online.length && link === "ready" && <Empty icon="radio-tower" title={t.hub.nobody} text={t.hub.nobodyText}><Button kind="main" onClick={() => kese.openLink()}>{t.hub.openLink}</Button></Empty>}
            </Section>
          )}
        </>
      )}
      {memory.role !== "off" && !(memory.role === "device" && memory.hub) && (
        <div class="kese-row-end">
          <Button kind="ghost" onClick={() => (approved.length ? confirm(kese, { title: t.hub.stopTitle, text: t.hub.stopText, yes: t.hub.stop, danger: true, run: () => { approved.forEach(([p]) => sync.remove(p)); sync.setRole("off"); } }) : sync.setRole("off"))}>{t.hub.stop}</Button>
        </div>
      )}
    </div>
  );
}
