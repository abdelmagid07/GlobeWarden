"use client";

import { useEffect, useRef, useState } from "react";
import { ago, dateTime, until } from "@/lib/hazards";
import { marsTime, PLACES, type Mars, type Photo, type Rover } from "@/lib/mars";

/** What's on Mars: the rovers, and any eruptions heading there. */
export function MarsToday({ mars, now, onSelect }: { mars: Mars | null; now: number; onSelect: (name: string) => void }) {
  if (!mars) return null;
  const next = mars.arrivals.filter((a) => Date.parse(a.arrives) > now);
  return (
    <>
      {mars.rovers.length > 0 && (
        <section>
          <h2>Rovers at work</h2>
          <ol>{mars.rovers.map((r) => (
            <li key={r.name}>
              <button className="row rover" onClick={() => onSelect(r.name)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- NASA already serves small versions */}
                <img src={r.photos[0].small} alt="" loading="lazy" />
                <span>{r.name}<small>{PLACES[r.name]?.where}, {marsTime(now, r.lon)} there</small></span>
              </button>
            </li>
          ))}</ol>
        </section>
      )}
      <section>
        <h2>Heading for Mars</h2>
        {next.length === 0 ? <p className="hint">NASA expects no solar eruptions here.</p> : (
          <ol>{next.map((a) => (
            <li key={a.source_id} className="row plain">
              <span>Solar eruption<small>{a.glancing ? "Likely a glancing blow" : "Could hit directly"}</small></span>
              <time dateTime={a.arrives} title={`NASA predicts ${dateTime(a.arrives)}`}>{until(a.arrives, now)}</time>
            </li>
          ))}</ol>
        )}
      </section>
    </>
  );
}

function Route({ rover }: { rover: Rover }) {
  // Degrees of longitude shrink away from the equator. One degree on Mars is 59.3 km.
  const squash = Math.cos((rover.lat * Math.PI) / 180);
  const points = rover.route.map(([lon, lat]) => [lon * squash * 59.27, -lat * 59.27]);
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [wide, tall] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const size = Math.max(wide, tall * 1.5);
  const at = ([x, y]: number[]) => `${((x - left - wide / 2) / size) * 280 + 150},${((y - top - tall / 2) / size) * 280 + 100}`;
  const [first, last] = [at(points[0]).split(","), at(points.at(-1)!).split(",")];
  const bar = [1, 2, 5, 10].findLast((k) => (k / size) * 280 < 90) ?? 1;
  return (
    <svg className="route" viewBox="0 0 300 226" role="img" aria-label={`The route ${rover.name} has driven, ${rover.driven_km.toFixed(1)} km in all`}>
      <polyline points={points.map(at).join(" ")} fill="none" stroke="#c67a2e" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={first[0]} cy={first[1]} r="3" fill="#000" stroke="#98a2ad" />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill="#fff" />
      <path d={`M10 214v4h${(bar / size) * 280}v-4`} fill="none" stroke="#98a2ad" />
      <text x={(bar / size) * 280 + 17} y="220">{bar} km</text>
      <circle cx="196" cy="216" r="3" fill="#000" stroke="#98a2ad" />
      <text x="204" y="220">Landed</text>
      <circle cx="256" cy="216" r="3.5" fill="#fff" />
      <text x="264" y="220">Now</text>
    </svg>
  );
}

export function RoverPanel({ rover, now }: { rover: Rover; now: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const place = PLACES[rover.name];
  return (
    <>
      <h2>{rover.name}</h2>
      <p className="about">{place?.about}</p>
      <dl>
        <dt>Where</dt><dd>{place?.where}</dd>
        <dt>Time there</dt><dd>{marsTime(now, rover.lon)}</dd>
        <dt>Driven</dt><dd>{rover.driven_km.toFixed(1)} km since {place?.landed.slice(0, 4)}</dd>
        <dt>Mars days</dt><dd>{Math.max(rover.sol, rover.photos[0].sol).toLocaleString()}</dd>
      </dl>
      <section>
        <h2>Latest photos</h2>
        <ul className="photos">{rover.photos.map((p, i) => (
          <li key={p.large}><button onClick={() => setOpen(i)} aria-label={`Open photo from ${dateTime(p.taken)}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- NASA already serves small versions */}
            <img src={p.small} alt="" loading="lazy" />
          </button></li>
        ))}</ul>
        <p className="hint">Newest taken {ago(rover.photos[0].taken, now)}. {rover.name === "Curiosity" ? "Its navigation camera is black and white." : "Colors are straight from the camera."}</p>
      </section>
      <section>
        <h2>The drive so far</h2>
        <Route rover={rover} />
      </section>
      <p className="hint credit">Photos and positions: NASA/JPL-Caltech{rover.name === "Perseverance" && "/ASU/MSSS"}. Checked {ago(rover.checked_at, now)}.</p>
      {open !== null && <Viewer rover={rover} index={open} onMove={setOpen} />}
    </>
  );
}

function Viewer({ rover, index, onMove }: { rover: Rover; index: number; onMove: (index: number | null) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const photo: Photo = rover.photos[index];
  const step = (by: number) => onMove((index + by + rover.photos.length) % rover.photos.length);
  return (
    <dialog ref={box} className="viewer" aria-label={`Photo from ${rover.name}`} onClose={() => onMove(null)}
      onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}
      onKeyDown={(e) => {
        e.stopPropagation(); // Escape closes the photo, not the rover behind it
        if (e.key === "ArrowRight") step(1);
        if (e.key === "ArrowLeft") step(-1);
      }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- shown at full size */}
      <img key={photo.large} src={photo.large} alt={`Mars, seen by ${rover.name}’s ${photo.camera.toLowerCase()}`} />
      <div>
        <p>{rover.name}, {photo.camera}<small>{dateTime(photo.taken)}, Mars day {photo.sol.toLocaleString()}. NASA/JPL-Caltech</small></p>
        <button onClick={() => step(-1)}>Previous</button>
        <button onClick={() => step(1)}>Next</button>
        <button onClick={() => box.current?.close()}>Close</button>
      </div>
    </dialog>
  );
}
