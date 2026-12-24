import {
  ago, cleanTitle, dateTime, describeChange, HAZARDS, measure, SEVERITY, severity, SOURCES,
  type Change, type EventDetail, type EventProperties, type Space, type Version,
} from "@/lib/hazards";
import Features from "./Features";
import SpaceList from "./SpaceList";
import Symbol from "./Symbol";
import { Choice, Head, Stats } from "./ui";

/** "4.4" crossed out, then "4.6": the old value stays visible. */
function ChangeText({ change }: { change: Change }) {
  if (change.field !== "magnitude" || change.before === null || change.after === null) return describeChange(change);
  return <>Magnitude <del>{change.before}</del> <ins>{change.after}</ins></>;
}

export type Tab = "strongest" | "revised";
const TABS = [["strongest", "On Earth", "Active storms and the strongest earthquakes"], ["revised", "Revised", "Agencies overwrite their reports. Every version is kept here."]] as const;

type ListProps = {
  notable: EventProperties[] | null;
  changes: Version[];
  space: Space | null;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onEruption: (id: string) => void;
  onAurora: () => void;
  onSignals: () => void;
  onReplay: () => void;
  period: string;
  now: number;
  onSelect: (key: string) => void;
};

export function Lists({ notable, changes, space, tab, onTab, period, now, onSelect, onEruption, onAurora, onSignals, onReplay }: ListProps) {
  return (
    <>
      <SpaceList space={space} now={now} onEruption={onEruption} />
      <section>
        <div className="head">
          <Choice label="Events" className="tabs" options={TABS} value={tab} onChange={onTab} />
          {tab === "strongest" && <span className="right">Past {period}</span>}
        </div>
        {tab === "strongest" ? (
          <>
            {!notable && <p className="hint">Loading…</p>}
            {notable?.length === 0 && <p className="hint">No active storms or earthquakes in this period.</p>}
            <ol>
              {notable?.map((e) => (
                <li key={e.key}>
                  <button className="row" onClick={() => onSelect(e.key)}>
                    {e.hazard === "earthquake"
                      ? <b title={severity(e.magnitude).label} style={{ color: severity(e.magnitude).color }}>{e.magnitude?.toFixed(1)}</b>
                      : <Symbol hazard={e.hazard} />}
                    <span>{cleanTitle(e.title)}</span>
                    <time dateTime={e.time}>{ago(e.time, now)}</time>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <>
            {changes.length === 0 && <p className="hint">No revisions caught yet.</p>}
            <ol>
              {changes.slice(0, 4).map((v) => (
                <li key={v.id}>
                  <button className="row" onClick={() => onSelect(`${v.source}/${v.source_id}`)}>
                    <Symbol hazard={v.hazard} color={v.hazard === "earthquake" ? severity(v.magnitude).color : undefined} />
                    <span className="revision"><span>{cleanTitle(v.title)}</span>{v.changes[0] && <small><ChangeText change={v.changes[0]} /></small>}</span>
                    <time dateTime={v.observed_at}>{ago(v.observed_at, now)}</time>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      <Features onAurora={onAurora} onSignals={onSignals} onReplay={onReplay} />
    </>
  );
}

/** Where a magnitude falls on the scale, in the same colors as the globe. */
function MagnitudeScale({ magnitude }: { magnitude: number }) {
  const at = (m: number) => `${(Math.min(9, Math.max(0, m)) / 9) * 100}%`;
  return (
    <div className="magnitudes" aria-hidden="true">
      {SEVERITY.map((s, i) => {
        const [from, to] = [Math.max(0, s.from), SEVERITY[i + 1]?.from ?? 9];
        return <i key={s.from} style={{ left: at(from), width: `calc(${((to - from) / 9) * 100}% - 2px)`, background: s.color, opacity: s === severity(magnitude) ? 1 : 0.3 }} />;
      })}
      <b style={{ left: at(magnitude) }} />
      {SEVERITY.slice(1).map((s) => <span key={s.from} style={{ left: at(s.from) }}>{s.from}</span>)}
    </div>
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
          <p className="kind"><Symbol hazard={latest.hazard} color={latest.hazard === "earthquake" ? severity(latest.magnitude).color : undefined} />{HAZARDS[latest.hazard]?.one ?? latest.hazard}
            {latest.listing === "withdrawn" ? ", withdrawn" : latest.closed_at ? ", over" : ""}</p>
          <h2>{cleanTitle(latest.title)}</h2>
          {size && (latest.hazard === "earthquake"
            ? <p className="headline" style={{ color: severity(latest.magnitude).color }}>{size}<small>{severity(latest.magnitude).label}</small></p>
            : <p className="headline">{size}</p>)}
          {latest.hazard === "earthquake" && latest.magnitude !== null && <MagnitudeScale magnitude={latest.magnitude} />}
          <Stats items={[
            ["Began", ago(latest.occurred_at, now), dateTime(latest.occurred_at)],
            latest.depth_km !== null && ["Depth", `${latest.depth_km.toFixed(1)} km`],
            latest.hazard !== "earthquake" && ["Last activity", ago(latest.last_activity_at, now), dateTime(latest.last_activity_at)],
            latest.alert_level && [latest.source === "usgs" ? "Impact alert" : "Alert level", <span key="alert" className="cap">{latest.alert_level}</span>],
            ["Source", detail.url ? <a key="url" href={detail.url} target="_blank" rel="noreferrer">{SOURCES[latest.source]}</a> : SOURCES[latest.source],
              latest.source !== "usgs" && `From ${latest.origin.replaceAll(",", ", ")}`],
          ]} />
          <Head title="How the report changed" right={detail.versions.length === 1 && "No revisions yet"} />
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
        </>
      )}
    </section>
  );
}
