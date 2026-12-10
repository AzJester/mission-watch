import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { DroughtWeek } from '../../../shared/types';
import { count, utc, utcDay } from '../format';

/** The width of an element, kept current as the page is resized. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => setWidth(Math.floor(entries[0]?.contentRect.width ?? 0)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  // Flips to the left of the pointer near the right edge, so it never runs off the chart.
  const flip = x > width - 170;
  return (
    <div className="tip" style={{ left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined, top: Math.max(0, y - 8) }} role="status">
      {children}
    </div>
  );
}

function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="table-view">
      <summary>Show as a table</summary>
      <div className="table-scroll">
        <table>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {head.map((cell) => (
                <th key={cell} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (column === 0 ? <th key={column} scope="row">{cell}</th> : <td key={column}>{cell}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---- Planetary K index ------------------------------------------------------

function stormTone(kp: number): 'warning' | 'serious' | 'critical' | null {
  if (kp >= 8) return 'critical';
  if (kp >= 7) return 'serious';
  if (kp >= 5) return 'warning';
  return null;
}

/** Three-hourly K index as columns, with the line where a geomagnetic storm begins. */
export function KpChart({ series }: { series: { time: string; kp: number }[] }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const height = 150;
  const pad = { top: 14, right: 8, bottom: 22, left: 22 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const band = series.length > 0 ? plotW / series.length : 0;
  const barW = Math.max(1, Math.min(24, band - 2));
  const y = (kp: number) => pad.top + plotH - (Math.min(9, kp) / 9) * plotH;
  const days = series.map((point, index) => ({ point, index })).filter(({ point }) => point.time.slice(11, 13) === '00');
  // Skip day labels that would sit on top of each other on a narrow screen.
  const dayStep = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 52))));
  const stormy = series.some((point) => point.kp >= 5);
  const last = series[series.length - 1];
  const shown = hover !== null ? series[hover] : undefined;

  return (
    <figure className="chart">
      <figcaption>Planetary K index, every three hours, past week</figcaption>
      <div
        ref={ref}
        className="chart__plot"
        style={{ height }}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const index = Math.floor((event.clientX - box.left - pad.left) / (band || 1));
          setHover(index >= 0 && index < series.length ? index : null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`K index for the past week. Latest value ${last?.kp ?? 'unknown'}.`}>
            {[0, 3, 6, 9].map((tick) => (
              <g key={tick}>
                <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'axis' : 'grid'} />
                <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" className="tick">
                  {tick}
                </text>
              </g>
            ))}
            <line x1={pad.left} x2={width - pad.right} y1={y(5)} y2={y(5)} className="threshold" />
            <text x={width - pad.right} y={y(5) - 4} textAnchor="end" className="tick">
              Storm begins at 5
            </text>
            {series.map((point, index) => {
              const tone = stormTone(point.kp);
              const top = y(point.kp);
              const x = pad.left + index * band + (band - barW) / 2;
              const h = Math.max(1, pad.top + plotH - top);
              const r = Math.min(3, barW / 2, h);
              return (
                <path
                  key={point.time}
                  d={`M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`}
                  className={`bar${tone ? ` bar--${tone}` : ''}${hover === index ? ' is-hover' : ''}`}
                />
              );
            })}
            {days.filter((_, index) => index % dayStep === 0).map(({ point, index }) => (
              <text key={point.time} x={pad.left + index * band} y={height - 6} className="tick">
                {utcDay(point.time)}
              </text>
            ))}
          </svg>
        )}
        {shown && hover !== null && (
          <Tip x={pad.left + hover * band + band / 2} y={y(shown.kp)} width={width}>
            <strong>Kp {shown.kp.toFixed(2)}</strong>
            <span>{utc(shown.time)}</span>
          </Tip>
        )}
      </div>
      {stormy && (
        <ul className="legend">
          <li><i className="key key--fill" style={{ background: 'var(--series-1)' }} />Quiet to unsettled</li>
          <li><i className="key key--fill" style={{ background: 'var(--warning)' }} />Storm, Kp 5 to 6</li>
          <li><i className="key key--fill" style={{ background: 'var(--serious)' }} />Strong storm, Kp 7</li>
          <li><i className="key key--fill" style={{ background: 'var(--critical)' }} />Severe storm, Kp 8 to 9</li>
        </ul>
      )}
      <TableView caption="Planetary K index by time" head={['Time', 'Kp']} rows={[...series].reverse().map((point) => [utc(point.time), point.kp.toFixed(2)])} />
    </figure>
  );
}

// ---- Drought ----------------------------------------------------------------

const DROUGHT: { key: keyof Omit<DroughtWeek, 'mapDate'>; label: string; color: string }[] = [
  { key: 'd0', label: 'Abnormally dry or worse', color: 'var(--ramp-1)' },
  { key: 'd1', label: 'Moderate drought or worse', color: 'var(--ramp-2)' },
  { key: 'd2', label: 'Severe drought or worse', color: 'var(--ramp-3)' },
  { key: 'd3', label: 'Extreme drought or worse', color: 'var(--ramp-4)' },
  { key: 'd4', label: 'Exceptional drought', color: 'var(--ramp-5)' },
];

/** Share of the area in each drought class or worse, week by week. Each band sits inside the one before it. */
export function DroughtChart({ weeks, area }: { weeks: DroughtWeek[]; area: string }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const height = 170;
  const pad = { top: 10, right: 10, bottom: 22, left: 34 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const top = Math.min(100, Math.max(20, Math.ceil(Math.max(...weeks.map((week) => week.d0), 1) / 20) * 20));
  const x = (index: number) => pad.left + (weeks.length > 1 ? (index / (weeks.length - 1)) * plotW : plotW / 2);
  const y = (value: number) => pad.top + plotH - (value / top) * plotH;
  const latest = weeks[weeks.length - 1];
  const shown = hover !== null ? weeks[hover] : undefined;
  const labelStep = Math.max(1, Math.ceil(weeks.length / Math.max(1, Math.floor(plotW / 60))));

  return (
    <figure className="chart">
      <figcaption>
        Share of the {area.toLowerCase()} in drought, by week
      </figcaption>
      <div
        ref={ref}
        className="chart__plot"
        style={{ height }}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - box.left - pad.left) / (plotW || 1);
          const index = Math.round(ratio * (weeks.length - 1));
          setHover(index >= 0 && index < weeks.length ? index : null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {width > 0 && weeks.length > 1 && (
          <svg width={width} height={height} role="img" aria-label={`Drought extent by week. ${latest ? `${latest.d1.toFixed(1)} percent in moderate drought or worse in the week of ${utcDay(latest.mapDate)}.` : ''}`}>
            {[0, top / 2, top].map((tick) => (
              <g key={tick}>
                <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'axis' : 'grid'} />
                <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" className="tick">
                  {tick}%
                </text>
              </g>
            ))}
            {DROUGHT.map((level) => (
              <path
                key={level.key}
                d={`M${x(0)},${y(0)} ${weeks.map((week, index) => `L${x(index)},${y(week[level.key])}`).join(' ')} L${x(weeks.length - 1)},${y(0)} Z`}
                fill={level.color}
                className="band"
              />
            ))}
            {weeks.map((week, index) =>
              index % labelStep === 0 ? (
                <text key={week.mapDate} x={x(index)} y={height - 6} textAnchor={index === 0 ? 'start' : 'middle'} className="tick">
                  {utcDay(week.mapDate)}
                </text>
              ) : null,
            )}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} className="crosshair" />}
          </svg>
        )}
        {shown && hover !== null && (
          <Tip x={x(hover)} y={pad.top} width={width}>
            <span>Week of {utcDay(shown.mapDate)}</span>
            {DROUGHT.map((level) => (
              <span key={level.key} className="tip__row">
                <i className="key key--line" style={{ background: level.color }} />
                <strong>{shown[level.key].toFixed(1)}%</strong> {level.label.replace(' or worse', '+')}
              </span>
            ))}
          </Tip>
        )}
      </div>
      <ul className="legend legend--values">
        {DROUGHT.map((level) => (
          <li key={level.key}>
            <i className="key key--fill" style={{ background: level.color }} />
            <span>{level.label}</span>
            <strong>{latest ? `${latest[level.key].toFixed(1)}%` : ''}</strong>
          </li>
        ))}
      </ul>
      <TableView
        caption="Percent of the area in each drought class or worse, by week"
        head={['Week of', 'Dry', 'Moderate', 'Severe', 'Extreme', 'Exceptional']}
        rows={[...weeks].reverse().map((week) => [utcDay(week.mapDate), `${week.d0}%`, `${week.d1}%`, `${week.d2}%`, `${week.d3}%`, `${week.d4}%`])}
      />
    </figure>
  );
}

// ---- Ranked bars ------------------------------------------------------------

/** A short ranked list drawn as bars, one colour, the value at the end of each bar. */
export function BarList({ caption, rows, unit }: { caption: string; rows: { label: string; value: number; detail?: string }[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map((row) => row.value));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return (
    <figure className="chart">
      <figcaption>{caption}</figcaption>
      <ol className="bars">
        {rows.map((row, index) => (
          <li key={row.label} className={hover === index ? 'is-hover' : ''} onPointerEnter={() => setHover(index)} onPointerLeave={() => setHover(null)} tabIndex={0} onFocus={() => setHover(index)} onBlur={() => setHover(null)}>
            <span className="bars__label">{row.label}</span>
            <span className="bars__track">
              <i style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%` }} />
            </span>
            <span className="bars__value">{count(row.value)}</span>
            {hover === index && (
              <span className="tip tip--row" role="status">
                <strong>
                  {row.value.toLocaleString('en-US')} {unit}
                </strong>
                <span>
                  {row.label}
                  {total > 0 ? `, ${((row.value / total) * 100).toFixed(0)}% of those listed` : ''}
                </span>
                {row.detail && <span>{row.detail}</span>}
              </span>
            )}
          </li>
        ))}
      </ol>
    </figure>
  );
}
