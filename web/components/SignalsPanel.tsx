import Link from "next/link";
import type { CSSProperties } from "react";
import { ago } from "@/lib/hazards";
import { craftAbout, craftName, craftTarget, dishSize, distance, host, isLive, SIGNALS, type Contact, type Signals } from "@/lib/dsn";
import { AU_KM } from "@/lib/solar";
import { Head, Stats } from "./ui";

/** Which way a signal is going: blue arrives at Earth, amber leaves it, as in the view beside this. */
const Ways = ({ c }: { c: Contact }) => (
  <svg className="ways" viewBox="0 0 20 12" width="20" height="12" aria-hidden="true">
    <path d="M5 0V10M1.500 6.500L5 10.500L8.500 6.500" stroke="#8fd0ff" opacity={c.receiving ? 1 : 0.15} />
    <path d="M15 12V2M11.500 5.500L15 1.500L18.500 5.500" stroke="#ffc98a" opacity={c.sending ? 1 : 0.15} />
  </svg>
);
/** From a hundredth of a second to a day, each step ten times longer. */
const reach = (au: number) => Math.min(1, Math.max(0.02, (Math.log10((au * AU_KM) / LIGHT) + 2) / 6.94));

type Props = { target: string; signals: Signals | null; failed: boolean; now: number; onSelect: (target: string | null) => void };

const LIGHT = 299_792.458;
const far = (au: number) => {
  const km = au * AU_KM;
  return km < 1e6 ? `${(Math.round(km / 1000) * 1000).toLocaleString()} km` : `${km < 1e7 ? (km / 1e6).toFixed(1) : Math.round(km / 1e6).toLocaleString()} million km`;
};
function delay(au: number): string {
  const s = (au * AU_KM) / LIGHT;
  if (s < 90) return `${s < 10 ? s.toFixed(1) : Math.round(s)} sec`;
  return s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} hr ${Math.round((s % 3600) / 60)} min`;
}
const speed = (bits: number) =>
  bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} Mbit/s` : bits >= 1000 ? `${Math.round(bits / 1000)} kbit/s` : `${Math.round(bits)} bit/s`;
const doing = (c: Contact) => (c.sending && c.receiving ? "Talking both ways" : c.receiving ? "Calling home" : "Listening to Earth");

export default function SignalsPanel({ target, signals, failed, now, onSelect }: Props) {
  const live = isLive(signals, now);
  const all = [...(signals?.contacts ?? [])].sort((a, b) => (distance(b) ?? -1) - (distance(a) ?? -1));
  const chosen = target === SIGNALS ? null : all.find((c) => craftTarget(c) === target);
  if (target !== SIGNALS) {
    const [au, near] = chosen ? [distance(chosen), host(chosen, new Date(now))] : [null, null];
    return (
      <section className="detail">
        <button className="back" onClick={() => onSelect(SIGNALS)}>← Who’s talking</button>
        {!chosen ? <p className="hint">{signals ? "This spacecraft has finished talking to Earth for now." : "Loading…"}</p> : (
          <>
            <Head big title={craftName(chosen)} note={au === null ? undefined : near ? `It’s drawn beside ${near === "Moon" ? "the Moon" : near}, because worlds are shown far larger than life.` : "Its direction is real. Distances are squeezed to fit."} />
            <p className="headline">{live ? doing(chosen) : "Last heard from " + ago(signals!.at!, now)}</p>
            {craftAbout(chosen) && <p className="about">{craftAbout(chosen)}</p>}
            <Stats items={[
              au !== null && ["From Earth", far(au)],
              au !== null && ["Signal delay", delay(au)],
              near && ["Near", near === "Moon" ? "The Moon" : near],
              chosen.receiving && chosen.rate > 0 && ["Sending us", speed(chosen.rate)],
              ["Antenna", [...new Set(chosen.dishes.map((d) => d.station))].join(", "), `${[...new Set(chosen.dishes.map((d) => dishSize(d.dish)))].join(", ")} dish`],
            ]} />
          </>
        )}
      </section>
    );
  }
  return (
    <section className="detail">
      <button className="back" onClick={() => onSelect(null)}>← Solar system</button>
      <Head big title="Who’s talking" right={live && `${all.length} live now`} note={<>NASA’s Deep Space Network keeps in touch with distant spacecraft, using giant antennas in California, Spain and Australia. Times are how long each signal takes to cross, one way. Each step along a bar is ten times longer. <Link href="/about">Sources</Link></>} />
      {!signals && <p className="hint">{failed ? "Can’t reach the server. Trying again every minute." : "Loading…"}</p>}
      {signals && !live && <p className="hint">{signals.at ? `NASA’s antenna feed was last updated ${ago(signals.at, now)}, so this isn’t live.` : "NASA’s antenna feed isn’t available right now."}</p>}
      {live && all.length === 0 && <p className="hint">No spacecraft has a live signal at the moment.</p>}
      {live && all.length > 0 && (
        <>
          <ol className="contacts">{all.map((c) => {
            const au = distance(c);
            return (
              <li key={c.id}>
                <button className="signal" onClick={() => onSelect(craftTarget(c))}>
                  <Ways c={c} />
                  <span>{craftName(c)}<small>{[...new Set(c.dishes.map((d) => d.station))].join(", ")}<span className="sr-only">, {doing(c)}</span></small></span>
                  {au !== null && <time title="How long the signal takes, one way">{delay(au)}</time>}
                  {au !== null && <i style={{ "--reach": reach(au) } as CSSProperties} aria-hidden="true" />}
                </button>
              </li>
            );
          })}</ol>
          <p className="hint key"><i className="down" />To Earth<i className="up" />From Earth</p>
        </>
      )}
    </section>
  );
}
