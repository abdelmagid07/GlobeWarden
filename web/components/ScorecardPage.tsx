"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dateTime, getJson, until } from "@/lib/hazards";
import { odds, share, type Arrived, type Forecast, type Kind, type Scorecard, type Timing } from "@/lib/scorecard";
import ArrivalChart, { columns, HourAxis } from "./ArrivalChart";

const NASA = "#c67a2e";
const GUESS = "#5b8fc7";
const hours = (h: number) => `${Math.round(h)} hours`;
const percent = (p: number) => `${Math.round(p * 100)}%`;
const off = (e: number) => (Math.abs(e) < 1 ? "On time, within an hour" : `${Math.round(Math.abs(e))} hr ${e < 0 ? "late" : "early"}`);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

function Outcomes({ name, kind }: { name: string; kind: Kind }) {
  return (
    <li>
      <span>{name}</span>
      <div className="bar" aria-hidden="true">
        <i style={{ flexGrow: kind.arrived, background: NASA }} />
        <i style={{ flexGrow: kind.unrecorded, background: "#ffffff2e" }} />
      </div>
      <small>{kind.arrived} of {kind.arrived + kind.unrecorded} have a recorded arrival ({percent(share(kind))})</small>
    </li>
  );
}

function Compare({ rows }: { rows: [string, Timing][] }) {
  return (
    <table>
      <thead><tr><th scope="col">Forecast time from</th><th scope="col">Typically off by</th><th scope="col">Within 6 hours</th><th scope="col">Within 12 hours</th></tr></thead>
      <tbody>{rows.map(([name, t]) => (
        <tr key={name}><th scope="row">{name}</th><td>{hours(t.typical_h)}</td><td>{percent(t.within_6h)}</td><td>{percent(t.within_12h)}</td></tr>
      ))}</tbody>
    </table>
  );
}

export default function ScorecardPage() {
  const [card, setCard] = useState<Scorecard | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    getJson<Scorecard>("/api/scorecard", controller.signal)
      .then((c) => { setNow(Date.now()); setCard(c); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  const { nasa, guess } = card?.versus ?? {};
  const fair = card?.arrived.filter((f) => f.guess_error_h !== null) ?? [];
  const [ours, theirs] = [fair.map((f) => f.guess_error_h!), fair.map((f) => f.error_h)];
  const [a, b] = [columns(theirs), columns(ours)];
  const reach = Math.max(1, ...[...a.keys(), ...b.keys()].map((c) => (c >= 0 ? c + 1 : -c)));
  const tall = (m: Map<number, number>) => Math.max(1, ...m.values());
  const past: (Forecast | Arrived)[] = card ? [...card.arrived, ...card.unrecorded].sort((x, y) => Date.parse(y.due) - Date.parse(x.due)) : [];
  const enough = past.length >= 20;

  return (
    <div className="report">
      <Link href="/" className="back">← Heliowatch</Link>
      <h1>How good are solar storm forecasts?</h1>
      <p>When the Sun throws a cloud of gas toward Earth, NASA simulates the trip to forecast whether it will arrive, and when. This page checks those forecasts, since January 2023, against what spacecraft near Earth recorded.</p>
      {!card && <p className="hint">{failed ? "Can’t reach the server. Try again in a minute." : "Loading…"}</p>}
      {card && !enough && <p className="hint">There aren’t enough past forecasts here yet. They may still be downloading, so check back in a few minutes.</p>}
      {card && enough && (
        <>
          <section>
            <h2>Does it arrive?</h2>
            <p>That depends on the forecast. About <b>{odds(share(card.direct))}</b> forecasts of a direct hit have a recorded arrival. For a glancing blow, where only the edge should brush past Earth, it’s about <b>{odds(share(card.glancing))}</b>.</p>
            <ul className="outcomes">
              <Outcomes name="Direct hit" kind={card.direct} />
              <Outcomes name="Glancing blow" kind={card.glancing} />
            </ul>
            <p className="hint">No recorded arrival doesn’t always mean it missed. A weak one can pass unnoticed, or never be linked to its eruption. The other way round, {card.surprises.length} eruptions arrived without a forecast.</p>
          </section>

          {nasa && guess && (
            <section>
              <h2>When it arrives, is the time right?</h2>
              <p>NASA’s time is typically off by <b>{hours(nasa.typical_h)}</b>. Assuming every eruption takes the average travel time would be off by <b>{hours(guess.typical_h)}</b>.</p>
              <ArrivalChart errors={theirs} reach={reach} tallest={tall(a)} color={NASA} label="NASA’s forecast" />
              <ArrivalChart errors={ours} reach={reach} tallest={tall(b)} color={GUESS} label="Average travel time" />
              <HourAxis reach={reach} />
              <p className="hint">Each mark is one of the same {fair.length} arrivals, in both charts.</p>
              <Compare rows={[["NASA", nasa], ["Average travel time", guess]]} />
            </section>
          )}

          <section>
            <h2>Year by year</h2>
            <table>
              <thead><tr><th scope="col">Year</th><th scope="col">Arrivals</th><th scope="col">NASA typically off by</th><th scope="col">Within 12 hours</th></tr></thead>
              <tbody>{card.years.filter((y) => y.count).map((y) => (
                <tr key={y.year}><th scope="row">{y.year}</th><td>{y.count}</td><td>{hours(y.typical_h!)}</td><td>{percent(y.within_12h!)}</td></tr>
              ))}</tbody>
            </table>
          </section>

          <section>
            <h2>Forecast by forecast</h2>
            <table className="past">
              <thead><tr><th scope="col">Forecast for</th><th scope="col">Type</th><th scope="col">What happened</th></tr></thead>
              <tbody>
                {card.waiting.map((f) => (
                  <tr key={f.id}><td title={dateTime(f.due)}>{day(f.due)}</td><td>{f.glancing ? "Glancing blow" : "Direct hit"}</td>
                    <td>{Date.parse(f.due) > now ? `Due ${until(f.due, now)}` : "Waiting for NASA’s report"}</td></tr>
                ))}
                {past.slice(0, all ? undefined : 12).map((f) => (
                  <tr key={f.id}><td title={dateTime(f.due)}>{f.url ? <a href={f.url} target="_blank" rel="noreferrer">{day(f.due)}</a> : day(f.due)}</td>
                    <td>{f.glancing ? "Glancing blow" : "Direct hit"}</td>
                    <td className={"arrived" in f ? undefined : "none"} title={"arrived" in f ? `Arrived ${dateTime(f.arrived)}` : undefined}>{"arrived" in f ? off(f.error_h) : "No recorded arrival"}</td></tr>
                ))}
              </tbody>
            </table>
            {!all && past.length > 12 && <button className="go" onClick={() => setAll(true)}>Show all {past.length}, back to {day(past.at(-1)!.due)}</button>}
          </section>

          <section>
            <h2>How this is scored</h2>
            <ul className="rules">
              <li>NASA is judged on the last forecast it made before the arrival. Simulations it ran afterwards don’t count.</li>
              <li>One simulation can follow several eruptions. It counts as one forecast.</li>
              <li>NASA decides which eruption caused which arrival. If it misses links to arrivals far from their forecast, these results look better than they should.</li>
              <li>A forecast has three days after its time to get a recorded arrival.</li>
              <li>“Typically” is the middle result: half did better, half did worse.</li>
              <li>The average travel time uses only trips finished before each forecast was made.</li>
              <li>Older forecasts come from NASA’s archive, which NASA may have edited. Since December 2026, Heliowatch saves each one as it’s published.</li>
            </ul>
            <p className="hint">Data: <a href="https://kauai.ccmc.gsfc.nasa.gov/DONKI/" target="_blank" rel="noreferrer">NASA DONKI</a>. Heliowatch isn’t affiliated with NASA.</p>
          </section>
        </>
      )}
    </div>
  );
}
