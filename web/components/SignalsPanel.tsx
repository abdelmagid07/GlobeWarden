import { ago } from "@/lib/hazards";
import { craftAbout, craftName, craftTarget, dishSize, distance, host, isLive, SIGNALS, type Contact, type Signals } from "@/lib/dsn";
import { AU_KM } from "@/lib/solar";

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
  bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} megabits a second` : bits >= 1000 ? `${Math.round(bits / 1000)} kilobits a second` : `${Math.round(bits)} bits a second`;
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
            <h2>{craftName(chosen)}</h2>
            <p className="headline">{live ? doing(chosen) : "Last heard from " + ago(signals!.at!, now)}</p>
            {craftAbout(chosen) && <p className="about">{craftAbout(chosen)}</p>}
            <dl>
              {near && <><dt>Near</dt><dd>{near === "Moon" ? "The Moon" : near}</dd></>}
              {au !== null && <><dt>From Earth</dt><dd>{far(au)}</dd><dt>Signal delay</dt><dd>{delay(au)} each way</dd></>}
              {chosen.receiving && chosen.rate > 0 && <><dt>Sending us</dt><dd>{speed(chosen.rate)}</dd></>}
              <dt>Antenna</dt><dd>{chosen.dishes.map((d) => `${d.station}, ${dishSize(d.dish)} dish`).join("; ")}</dd>
            </dl>
            {au !== null && <p className="hint">{near ? `It’s drawn beside ${near === "Moon" ? "the Moon" : near}, because worlds are shown far larger than life.` : "Its direction is real. Distances are squeezed to fit."}</p>}
          </>
        )}
      </section>
    );
  }
  return (
    <section className="detail">
      <button className="back" onClick={() => onSelect(null)}>← Solar system</button>
      <h2>Who’s talking</h2>
      <p className="about">NASA’s Deep Space Network keeps in touch with distant spacecraft, using giant antennas in California, Spain and Australia.</p>
      {!signals && <p className="hint">{failed ? "Can’t reach the server. Trying again every minute." : "Loading…"}</p>}
      {signals && !live && <p className="hint">{signals.at ? `NASA’s antenna feed was last updated ${ago(signals.at, now)}, so this isn’t live.` : "NASA’s antenna feed isn’t available right now."}</p>}
      {live && all.length === 0 && <p className="hint">No spacecraft has a live signal at the moment.</p>}
      {live && all.length > 0 && (
        <>
          <ol className="contacts">{all.map((c) => {
            const au = distance(c);
            return (
              <li key={c.id}>
                <button className="row plain" onClick={() => onSelect(craftTarget(c))}>
                  <span>{craftName(c)}<small>{doing(c)}, through {[...new Set(c.dishes.map((d) => d.station))].join(" and ")}</small></span>
                  {au !== null && <time title="How long the signal takes, one way">{delay(au)}</time>}
                </button>
              </li>
            );
          })}</ol>
          <p className="hint key"><i className="down" />To Earth <i className="up" />From Earth. The time is how long each signal takes to cross.</p>
          <p className="hint credit">Contacts: NASA/JPL-Caltech, updated {ago(signals!.at!, now)}. Positions: JPL Horizons.</p>
        </>
      )}
    </section>
  );
}
