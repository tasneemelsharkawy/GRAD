import { useEffect, useId, useRef, useState } from "react";
import { getLang, tr } from "../lib/i18n";
import "../styles/clinical.css";

/*
 * Small SVG charts in the MindScene style. Time always runs from left to right, in Arabic too, like the charts in
 * clinical software; labels, legends and tables follow the page's language. Each chart has a table with the same values.
 */
export type Point = { key: string; label: string; detail?: string; values: Record<string, number | null> };
export type Series = { key: string; label: string; color: 1 | 2 | 3 };

/** The drawing runs left to right; Arabic labels inside it still read right to left. */
const rtlText = (text: string) => (getLang() === "ar" ? `\u2067${text}\u2069` : text);

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

type ChartProps = { title: string; points: Point[]; series: Series[]; max?: number; kind?: "line" | "bar"; reference?: { value: number; label: string }; onSelect?: (key: string) => void };

export function Chart({ title, points, series, max: fixedMax, kind = "line", reference, onSelect }: ChartProps) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();
  const values = points.flatMap((p) => series.flatMap((s) => (p.values[s.key] == null ? [] : [p.values[s.key]!])));
  const top = fixedMax ?? Math.max(4, Math.ceil(Math.max(0, ...values) / 4) * 4);
  const height = kind === "bar" ? 170 : 220, left = 34, right = 14, up = 12, down = 26;
  const inner = width - left - right, plot = height - up - down;
  const step = inner / Math.max(1, kind === "bar" ? points.length : points.length - 1);
  const x = (i: number) => (kind === "bar" ? left + step * (i + 0.5) : points.length === 1 ? left + inner / 2 : left + step * i);
  const y = (v: number) => up + plot * (1 - v / top);
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(inner / 74)))); // thin out the date labels on phones
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f));
  const pick = (clientX: number, box: DOMRect) => {
    const at = clientX - box.left;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - at) < Math.abs(x(best) - at)) best = i; });
    setActive(best);
  };
  const shown = active != null ? points[active] : null;
  const barWidth = Math.min(24, step * 0.6);
  return (
    <figure className="ch" aria-labelledby={titleId}>
      <figcaption className="ch-head"><strong id={titleId}>{title}</strong>
        {(series.length > 1 || reference) && <span className="ch-legend">{series.length > 1 && series.map((s) => <span key={s.key}><i className={`ch-swatch is-${s.color}`} aria-hidden="true" />{s.label}</span>)}{reference && <span><i className="ch-swatch ch-swatch--dash" aria-hidden="true" />{reference.label}</span>}</span>}
      </figcaption>
      <div ref={ref} className="ch-plot" dir="ltr" tabIndex={0} role="group" aria-label={tr("{0}. Use the arrow keys to read the values.", [title])}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)}
        onClick={(e) => { if (onSelect) { pick(e.clientX, e.currentTarget.getBoundingClientRect()); if (shown) onSelect(shown.key); } }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setActive((a) => Math.min(points.length - 1, Math.max(0, a == null ? 0 : a + (e.key === "ArrowRight" ? 1 : -1)))); }
          if (e.key === "Enter" && shown) onSelect?.(shown.key);
        }}>
        <svg width={width} height={height} aria-hidden="true">
          {ticks.map((v) => <g key={v}><line className="ch-grid" x1={left} x2={width - right} y1={y(v)} y2={y(v)} /><text className="ch-tick" x={left - 8} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
          {points.map((p, i) => i % every === 0 && <text key={p.key} className="ch-tick" x={x(i)} y={height - 6} textAnchor={kind === "line" && points.length > 1 && i === 0 ? "start" : kind === "line" && points.length > 1 && i === points.length - 1 ? "end" : "middle"}>{rtlText(p.label)}</text>)}
          {reference && <><line className="ch-reference" x1={left} x2={width - right} y1={y(reference.value)} y2={y(reference.value)} /></>}
          {active != null && kind === "line" && <line className="ch-cursor" x1={x(active)} x2={x(active)} y1={up} y2={up + plot} />}
          {kind === "bar" && points.map((p, i) => { const v = p.values[series[0]!.key] ?? 0; const h = plot * (v / top); const r = Math.min(4, h); return v > 0 && <path key={p.key} className={`ch-bar is-${series[0]!.color}${active === i ? " is-active" : ""}`} d={`M${x(i) - barWidth / 2} ${up + plot}v${-(h - r)}q0 ${-r} ${r} ${-r}h${barWidth - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} />; })}
          {kind === "line" && series.map((s) => {
            // A session without a rating leaves a gap; the line is never drawn through missing data.
            const runs: string[][] = [[]];
            points.forEach((p, i) => { const v = p.values[s.key]; if (v == null) runs.push([]); else runs[runs.length - 1]!.push(`${x(i)},${y(v)}`); });
            return <g key={s.key} className={`ch-series is-${s.color}`}>
              {runs.filter((r) => r.length > 1).map((r, i) => <polyline key={i} points={r.join(" ")} />)}
              {points.map((p, i) => p.values[s.key] != null && <circle key={p.key} cx={x(i)} cy={y(p.values[s.key]!)} r={active === i ? 6 : 4.5} />)}
            </g>;
          })}
        </svg>
        <div className="ch-tip" role="status" style={shown ? { left: Math.min(width - 90, Math.max(90, x(active!))) } : undefined} hidden={!shown}>
          {shown && <div dir="auto"><strong>{shown.detail ?? shown.label}</strong>{series.map((s) => <span key={s.key}><i className={`ch-swatch is-${s.color}`} aria-hidden="true" />{s.label}<b>{shown.values[s.key] ?? "—"}</b></span>)}</div>}
        </div>
      </div>
      <details className="ch-table"><summary>{tr("Show as a table")}</summary>
        <div className="cl-scroll"><table><thead><tr><th scope="col">{tr("Date")}</th>{series.map((s) => <th key={s.key} scope="col">{s.label}</th>)}</tr></thead>
          <tbody>{points.map((p) => <tr key={p.key}><th scope="row">{p.detail ?? p.label}</th>{series.map((s) => <td key={s.key}>{p.values[s.key] ?? "—"}</td>)}</tr>)}</tbody></table></div>
      </details>
    </figure>
  );
}

/** A tiny trend without axes, for lists. The number beside it carries the value. */
export function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const point = (v: number, i: number) => `${3 + (i * 74) / (values.length - 1)},${25 - (v / 100) * 22}`;
  const last = point(values[values.length - 1]!, values.length - 1).split(",");
  return <svg className="ch-spark" width="80" height="28" viewBox="0 0 80 28" role="img" aria-label={label}><polyline points={values.map(point).join(" ")} /><circle cx={last[0]} cy={last[1]} r="3" /></svg>;
}
