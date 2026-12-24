import { ago, dateTime, type Eruption, type Space } from "@/lib/hazards";
import { isSignals, SIGNALS, type Signals } from "@/lib/dsn";
import { AU_KM, eruptionDistance, trueSpot, WORLDS } from "@/lib/solar";
import type { Mars } from "@/lib/mars";
import { odds, share as arrives, type Scorecard } from "@/lib/scorecard";
import Link from "next/link";
import { onMoon, type SaturnMoons } from "@/lib/moons";
import { MarsToday, RoverPanel } from "./MarsPanel";
import { MoonPanel, PlanetMoons } from "./MoonsPanel";
import SignalsPanel from "./SignalsPanel";
import Features from "./Features";
import SpaceList from "./SpaceList";
import { Head, Lane, left, Stats } from "./ui";

type Props = {
  target: string | null;
  eruptions: Eruption[] | null;
  space: Space | null;
  card: Scorecard | null;
  mars: Mars | null;
  saturn: SaturnMoons | null;
  signals: Signals | null;
  signalsFailed: boolean;
  now: number;
  onSelect: (target: string | null) => void;
  onEarth: () => void;
  onReplay: () => void;
  onAurora: () => void;
};

const millions = (au: number) => `${Math.round((au * AU_KM) / 1e6).toLocaleString()} million km`;
/** How long light, and so any radio signal, takes to cross a distance. */
function lightTime(au: number) {
  const minutes = (au * AU_KM) / 299_792.458 / 60;
  return minutes < 60 ? `${minutes.toFixed(1)} min` : `${Math.floor(minutes / 60)} hr ${Math.round(minutes % 60)} min`;
}

export default function SolarPanel({ target, eruptions, space, card, mars, saturn, signals, signalsFailed, now, onSelect, onEarth, onReplay, onAurora }: Props) {
  const world = WORLDS.find((w) => w.name === target);
  const eruption = eruptions?.find((e) => e.id === target);
  const rover = mars?.rovers.find((r) => r.name === target);
  if (!target) {
    return (
      <>
        <SpaceList space={space} now={now} onEruption={onSelect} solar />
        <section>
          <h2>Visit</h2>
          <ul className="worlds">
            {WORLDS.map((w) => w.name).filter((n) => n !== "Earth").toSpliced(2, 0, "Moon").map((name) => (
              <li key={name}><button onClick={() => onSelect(name)}>
                <i style={{ backgroundImage: `url(/sky/${name.toLowerCase()}.webp)` }} className={name === "Saturn" ? "ringed" : undefined} />{name}
              </button></li>
            ))}
          </ul>
        </section>
        <Features onAurora={onAurora} onSignals={() => onSelect(SIGNALS)} onReplay={onReplay} />
      </>
    );
  }
  if (isSignals(target)) return <SignalsPanel target={target} signals={signals} failed={signalsFailed} now={now} onSelect={onSelect} />;
  if (onMoon(target)) return <MoonPanel target={target} now={now} onSelect={onSelect} />;
  const date = new Date(now);
  const earth = trueSpot(WORLDS[2].body, date);
  return (
    <section className="detail">
      <button className="back" onClick={() => onSelect(rover ? "Mars" : null)}>← {rover ? "Mars" : "Solar system"}</button>
      {rover && <RoverPanel key={rover.name} rover={rover} now={now} />}
      {world && (() => {
        const spot = trueSpot(world.body, date);
        const away = spot.distanceTo(earth);
        return (
          <>
            <h2>{world.name}</h2>
            <p className="about">{world.note}</p>
            <Stats items={[
              world.name !== "Earth" && ["From Earth", millions(away)],
              world.name !== "Earth" && ["Signal delay", lightTime(away)],
              ["From the Sun", millions(spot.length())],
              ["One orbit", world.days < 700 ? `${Math.round(world.days)} days` : `${(world.days / 365.25).toFixed(world.days < 11000 ? 1 : 0)} years`],
            ]} />
            {(world.name === "Jupiter" || world.name === "Saturn") && <PlanetMoons host={world.name} now={now} saturn={saturn} />}
            {world.name === "Mars" && <MarsToday mars={mars} now={now} onSelect={onSelect} />}
            {world.name === "Earth" && <button className="go" onClick={onEarth}>See what’s happening on Earth</button>}
          </>
        );
      })()}
      {eruption && (() => {
        const far = eruptionDistance(eruption, now);
        const record = eruption.glancing ? card?.glancing : card?.direct;
        const due = eruption.arrives && Date.parse(eruption.arrives) > now;
        return (
          <>
            <Head big title="Solar eruption" note="A cloud of charged gas thrown off by the Sun. Its position is an estimate, because nothing tracks an eruption for most of the trip." />
            {eruption.arrives && <p className="headline">{due ? `Due in ${left(eruption.arrives, now)}` : "Should have arrived"}</p>}
            <p className="about">{!eruption.arrives ? "Not predicted to reach Earth" : eruption.glancing ? "NASA expects its edge to brush past Earth" : "NASA expects it to hit Earth"}</p>
            {due && <Lane to="Earth" trips={[{ id: eruption.id, part: far / earth.length(), when: left(eruption.arrives!, now), glancing: eruption.glancing }]} />}
            <Stats items={[
              eruption.arrives && ["NASA predicts", dateTime(eruption.arrives)],
              eruption.arrives && eruption.ours && ["Our model", dateTime(eruption.ours)],
              ["Speed near the Sun", `${Math.round(eruption.speed).toLocaleString()} km/s`],
              (due || !eruption.arrives) && ["Travelled", millions(far)],
              ["Left the Sun", ago(eruption.left_sun, now), eruption.url && <a key="url" href={eruption.url} target="_blank" rel="noreferrer">NASA’s report</a>],
            ]} />
            {due && record?.timing && record.arrived + record.unrecorded >= 20 && (
              <Link href="/scorecard" className="track-record">
                <span><b>{odds(arrives(record))}</b> {eruption.glancing ? "glancing" : "direct"} forecasts had a recorded arrival</span>
                <span><b>{Math.round(record.timing.typical_h)} hours</b> typical miss when one did</span>
              </Link>
            )}
          </>
        );
      })()}
      {!world && !eruption && !rover && <p className="hint">{eruptions ? "NASA hasn’t published this eruption’s direction, so it can’t be placed here." : "Loading…"}</p>}
    </section>
  );
}
