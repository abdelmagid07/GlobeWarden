import Link from "next/link";

type Props = { onAurora: () => void; onSignals: () => void; onReplay: () => void };

/** The four things to explore, each shown by a picture taken from it. */
export default function Features({ onAurora, onSignals, onReplay }: Props) {
  const inside = (picture: string, name: string) => (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      <img src={`/features/${picture}.webp`} alt="" width={292} height={116} /><span>{name}</span>
    </>
  );
  return (
    <section>
      <h2 className="sr-only">Explore</h2>
      <ul className="features">
        <li><button onClick={onAurora}>{inside("aurora", "Aurora tonight")}</button></li>
        <li><button onClick={onSignals}>{inside("signals", "Spacecraft signals")}</button></li>
        <li><button onClick={onReplay}>{inside("storm", "2024 storm replay")}</button></li>
        <li><Link href="/scorecard">{inside("scorecard", "Forecast scorecard")}</Link></li>
      </ul>
    </section>
  );
}
