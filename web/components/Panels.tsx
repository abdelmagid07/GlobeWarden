import {
  ago, cleanTitle, dateTime, describeChange, HAZARDS, measure, SOURCES,
  type EventDetail, type Version,
} from "@/lib/hazards";

type ChangesProps = { changes: Version[]; now: number; loading: boolean; onSelect: (key: string) => void };

export function Changes({ changes, now, loading, onSelect }: ChangesProps) {
  return (
    <aside className="changes" aria-label="Latest changes">
      <h2>Latest changes</h2>
      <p className="hint">Agencies revise their reports. Usually the old version is replaced; here it’s kept.</p>
      {changes.length === 0 && <p className="hint">{loading ? "Loading…" : "No revisions caught yet."}</p>}
      <ol>
        {changes.map((v) => (
          <li key={v.id}>
            <button onClick={() => onSelect(`${v.source}/${v.source_id}`)}>
              <i style={{ background: HAZARDS[v.hazard]?.color }} />
              <span>
                <strong>{describeChange(v.changes[0])}</strong>
                <small>{cleanTitle(v.title)}</small>
                <small>{ago(v.observed_at, now)}</small>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}

type DetailProps = { detail: EventDetail | null; loading: boolean; now: number; onClose: () => void };

export function Detail({ detail, loading, now, onClose }: DetailProps) {
  const latest = detail?.versions[0];
  return (
    <aside className="detail" aria-label="Event details">
      <button className="close" onClick={onClose} aria-label="Close" autoFocus>×</button>
      {!latest && <p className="hint">{loading ? "Loading…" : "Couldn’t load this event. Close this and try again."}</p>}
      {latest && (
        <>
          <p className="tag"><i style={{ background: HAZARDS[latest.hazard]?.color }} />
            {HAZARDS[latest.hazard]?.label.replace(/s$/, "") ?? latest.hazard}
            {latest.listing === "withdrawn" ? " · withdrawn" : latest.closed_at ? " · over" : ""}</p>
          <h2>{cleanTitle(latest.title)}</h2>
          <dl>
            {measure(latest) && <><dt>{latest.hazard === "earthquake" ? "Magnitude" : latest.hazard === "storm" ? "Wind speed" : "Area"}</dt><dd>{measure(latest)}</dd></>}
            {latest.depth_km !== null && <><dt>Depth</dt><dd>{latest.depth_km.toFixed(1)} km</dd></>}
            <dt>Began</dt><dd>{dateTime(latest.occurred_at)}</dd>
            {latest.hazard !== "earthquake" && <><dt>Last activity</dt><dd>{dateTime(latest.last_activity_at)}</dd></>}
            {latest.alert_level && <><dt>Alert level</dt><dd className="cap">{latest.alert_level}</dd></>}
            <dt>Reported by</dt><dd>{SOURCES[latest.source]}{latest.source !== "usgs" && ` (from ${latest.origin.replaceAll(",", ", ")})`}</dd>
          </dl>
          {detail.url && <a href={detail.url} target="_blank" rel="noreferrer">Original report ↗</a>}
          <h3>How this report changed</h3>
          <ol className="history">
            {detail.versions.map((v) => (
              <li key={v.id}>
                <time dateTime={v.observed_at} title={dateTime(v.observed_at)}>{ago(v.observed_at, now)}</time>
                {v.changes.length > 0
                  ? v.changes.map((c) => <p key={c.field}>{describeChange(c)}</p>)
                  : <p>{v === detail.versions.at(-1) ? `First saved by GlobeWarden${measure(v) ? ` at ${v.hazard === "earthquake" ? `M ${v.magnitude}` : measure(v)}` : ""}` : "Details updated"}</p>}
              </li>
            ))}
          </ol>
          {detail.versions.length === 1 && <p className="hint">No revisions since then.</p>}
        </>
      )}
    </aside>
  );
}
