import {
  ago, cleanTitle, dateTime, describeChange, HAZARDS, measure, SOURCES,
  type Change, type EventDetail, type EventProperties, type Version,
} from "@/lib/hazards";
import Symbol from "./Symbol";

/** "4.4" crossed out, then "4.6": the old value stays visible. */
function ChangeText({ change }: { change: Change }) {
  if (change.field !== "magnitude" || change.before === null || change.after === null) return describeChange(change);
  return <>Magnitude <del>{change.before}</del> <ins>{change.after}</ins></>;
}

type ListProps = {
  notable: EventProperties[] | null;
  changes: Version[];
  period: string;
  now: number;
  onSelect: (key: string) => void;
};

export function Lists({ notable, changes, period, now, onSelect }: ListProps) {
  return (
    <>
      <section>
        <h2>Most significant, past {period}</h2>
        {!notable && <p className="hint">Loading…</p>}
        {notable?.length === 0 && <p className="hint">No active storms or earthquakes in this period.</p>}
        <ol>
          {notable?.map((e) => (
            <li key={e.key}>
              <button className="row" onClick={() => onSelect(e.key)}>
                <b className="size">{e.hazard === "earthquake" ? e.magnitude?.toFixed(1) : <Symbol hazard={e.hazard} size={24} />}</b>
                <span className="what">{cleanTitle(e.title)}<small>{e.hazard === "earthquake" ? `Earthquake${e.depth_km === null ? "" : `, ${Math.round(e.depth_km)} km deep`}` : measure(e)}</small></span>
                <time dateTime={e.time}>{ago(e.time, now)}</time>
              </button>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h2>Revised by the agencies</h2>
        <p className="hint">Agencies overwrite their reports as they learn more. GlobeWarden keeps every version. Earthquakes under M2.5 aren’t listed here.</p>
        {changes.length === 0 && <p className="hint">No revisions caught yet.</p>}
        <ol>
          {changes.map((v) => (
            <li key={v.id}>
              <button className="row" onClick={() => onSelect(`${v.source}/${v.source_id}`)}>
                <Symbol hazard={v.hazard} />
                <span className="what">{v.changes[0] && <ChangeText change={v.changes[0]} />}
                  <small>{cleanTitle(v.title)}{v.changes.length > 1 && `, and ${v.changes.length - 1} more`}</small></span>
                <time dateTime={v.observed_at}>{ago(v.observed_at, now)}</time>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

type DetailProps = { detail: EventDetail | null; loading: boolean; now: number; onClose: () => void };

export function Detail({ detail, loading, now, onClose }: DetailProps) {
  const latest = detail?.versions[0];
  const size = latest && measure(latest);
  return (
    <section className="detail" aria-label="Event details">
      <button className="back" onClick={onClose} autoFocus>← All events</button>
      {!latest && <p className="hint">{loading ? "Loading…" : "Couldn’t load this event. Go back and try again."}</p>}
      {latest && (
        <>
          <p className="kind"><Symbol hazard={latest.hazard} />{HAZARDS[latest.hazard]?.one ?? latest.hazard}
            {latest.listing === "withdrawn" ? ", withdrawn" : latest.closed_at ? ", over" : ""}</p>
          <h2>{cleanTitle(latest.title)}</h2>
          {size && <p className="headline">{size}</p>}
          <dl>
            {latest.depth_km !== null && <><dt>Depth</dt><dd>{latest.depth_km.toFixed(1)} km</dd></>}
            <dt>Began</dt><dd>{dateTime(latest.occurred_at)}</dd>
            {latest.hazard !== "earthquake" && <><dt>Last activity</dt><dd>{dateTime(latest.last_activity_at)}</dd></>}
            {latest.alert_level && <><dt>Alert level</dt><dd className="cap">{latest.alert_level}</dd></>}
            <dt>Source</dt>
            <dd>{SOURCES[latest.source]}{latest.source !== "usgs" && `, from ${latest.origin.replaceAll(",", ", ")}`}
              {detail.url && <><br /><a href={detail.url} target="_blank" rel="noreferrer">Original report</a></>}</dd>
          </dl>
          <h3>How the report changed</h3>
          <ol className="ledger">
            {detail.versions.map((v, i) => (
              <li key={v.id}>
                <time dateTime={v.observed_at} title={dateTime(v.observed_at)}>{ago(v.observed_at, now)}</time>
                <div>
                  {v.changes.map((c) => <p key={c.field}><ChangeText change={c} /></p>)}
                  {v.changes.length === 0 && <p>{i < detail.versions.length - 1 ? "Details updated" : `First saved here${measure(v) ? ` at ${measure(v)}` : ""}`}</p>}
                </div>
              </li>
            ))}
          </ol>
          {detail.versions.length === 1 && <p className="hint">No revisions since.</p>}
        </>
      )}
    </section>
  );
}
