"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dateTime, getJson, until } from "@/lib/hazards";
import { betterOnAll, odds, share, type Arrived, type Forecast, type Kind, type Scorecard, type Timing } from "@/lib/scorecard";
import Logo from "./Logo";
import { Bars, Head } from "./ui";
import ArrivalChart, { columns, HourAxis } from "./ArrivalChart";

const NASA = "#c67a2e";
const GUESS = "#5b8fc7";
const OURS = "#cf5a94";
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
  const test = card?.test;
  const fair = card?.arrived.filter((f) => f.guess_error_h !== null) ?? [];
  const [ours, theirs] = [fair.map((f) => f.guess_error_h!), fair.map((f) => f.error_h)];
  const [a, b] = [columns(theirs), columns(ours)];
  const reach = Math.max(1, ...[...a.keys(), ...b.keys()].map((c) => (c >= 0 ? c + 1 : -c)));
  const tall = (m: Map<number, number>) => Math.max(1, ...m.values());
  const past: (Forecast | Arrived)[] = card ? [...card.arrived, ...card.unrecorded].sort((x, y) => Date.parse(y.due) - Date.parse(x.due)) : [];
  const enough = past.length >= 20;

  return (
    <div className="report">
      <Link href="/" className="home" aria-label="Back to the globe"><Logo /></Link>
      <h1>How good are solar storm forecasts?</h1>
      <p>NASA’s forecasts of solar eruptions reaching Earth, checked against what arrived since January 2023.</p>
      {!card && <p className="hint">{failed ? "Can’t reach the server. Try again in a minute." : "Loading…"}</p>}
      {card && !enough && <p className="hint">There aren’t enough past forecasts here yet. They may still be downloading, so check back in a few minutes.</p>}
      {card && enough && (
        <>
          <ul className="figures">
            <li><b>{odds(share(card.direct))}</b>forecast direct hits had a recorded arrival</li>
            <li><b>{odds(share(card.glancing))}</b>forecast glancing blows had one</li>
            {nasa && <li><b>{hours(nasa.typical_h)}</b>typical miss on the arrival time</li>}
          </ul>

          <section>
            <Head title="Does it arrive?" note={`In a glancing blow, only the edge should brush past Earth. No recorded arrival doesn’t always mean a miss: a weak one can pass unnoticed, or never be linked to its eruption. The other way round, ${card.surprises.length} eruptions arrived without a forecast.`} />
            <ul className="outcomes">
              <Outcomes name="Direct hit" kind={card.direct} />
              <Outcomes name="Glancing blow" kind={card.glancing} />
            </ul>
          </section>

          {nasa && guess && (
            <section>
              <Head title="Is the time right?" note={`Each mark is one of the same ${fair.length} arrivals, in both charts. The lower chart shows how a simple guess would do: that every eruption takes the average travel time.`} />
              <ArrivalChart errors={theirs} reach={reach} tallest={tall(a)} color={NASA} label="NASA’s forecast" />
              <ArrivalChart errors={ours} reach={reach} tallest={tall(b)} color={GUESS} label="Average travel time" />
              <HourAxis reach={reach} />
              <details><summary>The numbers</summary><Compare rows={[["NASA", nasa], ["Average travel time", guess]]} /></details>
            </section>
          )}

          {test?.nasa && test.ours && test.guess && (
            <section>
              <h2>Can we do better?</h2>
              <p><b>{betterOnAll(test.ours, test.nasa) ? "So far, yes." : betterOnAll(test.nasa, test.ours) ? "Not yet." : "It’s close."}</b> Our small model learns from past eruptions. This is the typical miss since January 2025.</p>
              <Bars unit="hours" rows={[{ name: "NASA", value: test.nasa.typical_h, color: NASA }, { name: "Our model", value: test.ours.typical_h, color: OURS }, { name: "Average travel time", value: test.guess.typical_h, color: GUESS }]} />
              <p className="hint">{test.closer_than_guess && test.closer_than_guess.from_h > 0 && "The model clearly beats the average travel time. "}{test.closer_than_nasa && test.closer_than_nasa.from_h < 0 && test.closer_than_nasa.to_h < 0
                ? "NASA clearly beats the model."
                : test.closer_than_nasa && betterOnAll(test.nasa, test.ours) && "NASA did better on every measure, though its lead in average error could still be chance."}</p>
              <details><summary>The numbers</summary>
                <Compare rows={[["NASA", test.nasa], ["Our model", test.ours], ["Average travel time", test.guess]]} />
                <p className="hint">{test.nasa.count} arrivals, the same for all three.{test.closer_than_nasa && ` The average errors of NASA and the model differ by ${Math.abs(test.closer_than_nasa.closer_h).toFixed(1)} hours.`}</p>
              </details>
              <details><summary>How the model was tested</summary>
              <ul className="rules">
                <li>It uses only an eruption’s speed, direction and width.</li>
                <li>We chose the model’s design using forecasts from 2023 and 2024, then tested it on later ones. We fixed one flaw in the test itself and reran it, but never adjusted the model to the results. In the design years it looked level with NASA, which shows why the separate test matters.</li>
                <li>For each forecast, it learned only from eruptions that had already arrived. It never sees NASA’s arrival time.</li>
                <li>It says when an eruption would arrive, not whether it will.</li>
                <li>Since December 2026, it forecasts each new eruption before the outcome is known. {card.live.length === 0 ? "None of those have arrived yet." : `So far ${card.live.length} ${card.live.length === 1 ? "has" : "have"} arrived, and the model was closer than NASA on ${card.live.filter((l) => Math.abs(l.ours_h) < Math.abs(l.nasa_h)).length}.`}</li>
              </ul>
              </details>
            </section>
          )}

          <section>
            <h2>Latest forecasts</h2>
            <table className="past">
              <thead><tr><th scope="col">Forecast for</th><th scope="col">Type</th><th scope="col">What happened</th></tr></thead>
              <tbody>
                {card.waiting.map((f) => (
                  <tr key={f.id}><td title={dateTime(f.due)}>{day(f.due)}</td><td>{f.glancing ? "Glancing blow" : "Direct hit"}</td>
                    <td>{Date.parse(f.due) > now ? `Due ${until(f.due, now)}` : "Waiting for NASA’s report"}{f.ours_due && <small>Our model: {dateTime(f.ours_due)}</small>}</td></tr>
                ))}
                {past.slice(0, all ? undefined : 6).map((f) => (
                  <tr key={f.id}><td title={dateTime(f.due)}>{f.url ? <a href={f.url} target="_blank" rel="noreferrer">{day(f.due)}</a> : day(f.due)}</td>
                    <td>{f.glancing ? "Glancing blow" : "Direct hit"}</td>
                    <td className={"arrived" in f ? undefined : "none"} title={"arrived" in f ? `Arrived ${dateTime(f.arrived)}` : undefined}>{"arrived" in f ? off(f.error_h) : "No recorded arrival"}</td></tr>
                ))}
              </tbody>
            </table>
            {!all && past.length > 6 && <button className="go" onClick={() => setAll(true)}>Show all {past.length}, back to {day(past.at(-1)!.due)}</button>}
          </section>

          <section>
            <details><summary>Year by year</summary>
            <table>
              <thead><tr><th scope="col">Year</th><th scope="col">Arrivals</th><th scope="col">NASA typically off by</th><th scope="col">Within 12 hours</th></tr></thead>
              <tbody>{card.years.filter((y) => y.count).map((y) => (
                <tr key={y.year}><th scope="row">{y.year}</th><td>{y.count}</td><td>{hours(y.typical_h!)}</td><td>{percent(y.within_12h!)}</td></tr>
              ))}</tbody>
            </table>
            </details>
            <details><summary>How this is scored</summary>
            <ul className="rules">
              <li>NASA is judged on the last forecast it made before the arrival. Simulations it ran afterwards don’t count.</li>
              <li>One simulation can follow several eruptions. It counts as one forecast.</li>
              <li>NASA decides which eruption caused which arrival. If it misses links to arrivals far from their forecast, these results look better than they should.</li>
              <li>A forecast has three days after its time to get a recorded arrival.</li>
              <li>“Typically” is the middle result: half did better, half did worse.</li>
              <li>The average travel time uses only trips finished before each forecast was made. If a simulation followed several eruptions, it counts from the first.</li>
              <li>Older forecasts come from NASA’s archive, which NASA may have edited. Since December 2026, Heliowatch saves each one as it’s published.</li>
            </ul>
            </details>
          </section>
        </>
      )}
    </div>
  );
}
