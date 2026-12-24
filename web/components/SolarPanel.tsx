import { ago, dateTime, until, type Eruption, type Space } from "@/lib/hazards";
import { AU_KM, eruptionDistance, trueSpot, WORLDS } from "@/lib/solar";
import type { Mars } from "@/lib/mars";
import { pastRecord, type Scorecard } from "@/lib/scorecard";
import Link from "next/link";
import { MarsToday, RoverPanel } from "./MarsPanel";
import SpaceList from "./SpaceList";

type Props = {
  target: string | null;
  eruptions: Eruption[] | null;
  space: Space | null;
  card: Scorecard | null;
  mars: Mars | null;
  now: number;
  onSelect: (target: string | null) => void;
  onEarth: () => void;
};

const millions = (au: number) => `${Math.round((au * AU_KM) / 1e6).toLocaleString()} million km`;
/** How long light, and so any radio signal, takes to cross a distance. */
function lightTime(au: number) {
  const minutes = (au * AU_KM) / 299_792.458 / 60;
  return minutes < 60 ? `${minutes.toFixed(1)} min` : `${Math.floor(minutes / 60)} hr ${Math.round(minutes % 60)} min`;
}

export default function SolarPanel({ target, eruptions, space, card, mars, now, onSelect, onEarth }: Props) {
  const world = WORLDS.find((w) => w.name === target);
  const eruption = eruptions?.find((e) => e.id === target);
  const rover = mars?.rovers.find((r) => r.name === target);
  if (!target) {
    return (
      <>
        <SpaceList space={space} now={now} onEruption={onSelect} />
        <section>
          <h2>Visit</h2>
          <ul className="worlds">
            {WORLDS.map((w) => <li key={w.name}><button onClick={() => onSelect(w.name)}>{w.name}</button></li>)}
          </ul>
        </section>
      </>
    );
  }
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
            <dl>
              <dt>From the Sun</dt><dd>{millions(spot.length())}</dd>
              {world.name !== "Earth" && <><dt>From Earth</dt><dd>{millions(away)}</dd>
                <dt>Signal delay</dt><dd>{lightTime(away)} each way</dd></>}
              <dt>One orbit</dt><dd>{world.days < 700 ? `${Math.round(world.days)} days` : `${(world.days / 365.25).toFixed(world.days < 11000 ? 1 : 0)} years`}</dd>
            </dl>
            {world.name === "Mars" && <MarsToday mars={mars} now={now} onSelect={onSelect} />}
            {world.name === "Earth" && <button className="go" onClick={onEarth}>See what’s happening on Earth</button>}
          </>
        );
      })()}
      {eruption && (() => {
        const far = eruptionDistance(eruption, now);
        const due = eruption.arrives && Date.parse(eruption.arrives) > now;
        return (
          <>
            <h2>Solar eruption</h2>
            {eruption.arrives && <p className="headline">{due ? `Due ${until(eruption.arrives, now)}` : "Should have arrived"}</p>}
            <p className="about">A cloud of charged gas thrown off by the Sun. {eruption.arrives
              ? eruption.glancing ? "NASA expects its edge to brush past Earth." : "NASA expects it to hit Earth." : "It isn’t predicted to reach Earth."}</p>
            <dl>
              <dt>Left the Sun</dt><dd>{ago(eruption.left_sun, now)}</dd>
              {eruption.arrives && <><dt>NASA predicts</dt><dd>{dateTime(eruption.arrives)}</dd></>}
              <dt>Speed</dt><dd>{Math.round(eruption.speed).toLocaleString()} km/s, measured near the Sun</dd>
              {(due || !eruption.arrives) && <><dt>Travelled</dt><dd>About {millions(far)}{due && `, ${Math.round((far / earth.length()) * 100)}% of the way`}</dd></>}
              {eruption.url && <><dt>Source</dt><dd><a href={eruption.url} target="_blank" rel="noreferrer">NASA’s report</a></dd></>}
            </dl>
            {due && card && pastRecord(card, eruption.glancing) && (
              <p className="record">{pastRecord(card, eruption.glancing)} <Link href="/scorecard">See the record</Link></p>
            )}
            <p className="hint">Its position is an estimate. Nothing tracks an eruption for most of the trip.</p>
          </>
        );
      })()}
      {!world && !eruption && !rover && <p className="hint">{eruptions ? "NASA hasn’t published this eruption’s direction, so it can’t be placed here." : "Loading…"}</p>}
    </section>
  );
}
