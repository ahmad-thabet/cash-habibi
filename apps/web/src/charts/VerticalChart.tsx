import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isPrivacyMask, PRIVACY_MASK } from '../money';
import { axisTickCount, linearScale, niceTicks, truncateLabel } from '@cash-habibi/core';
import { ChartShell } from './ChartShell';
import { bidi, chartSummaryText, useRtl } from './summary';
import { useWidth } from './useWidth';

const H = 240;
const PAD_T = 12;
const PAD_B = 26;
const PAD_AXIS = 56;
const PAD_END = 10;
const SERIES_FILL = ['fill-brand', 'fill-warn', 'fill-ok', 'fill-crit'];

export interface ChartSeries {
  name: string;
  values: (number | null)[];
}

interface VerticalChartProps {
  title: string;
  variant: 'line' | 'bar' | 'grouped-bar';
  /** Category labels, oldest first. */
  labels: string[];
  series: ChartSeries[];
  formatValue: (v: number) => string;
  /**
   * Value-axis tick label (#409). Pass a money-aware formatter when values are minor units;
   * defaults to a plain number, which only fits values already in display units.
   */
  formatTick?: (v: number) => string;
}

/**
 * Line, bar and grouped-bar charts (#342). Layout is computed in real pixels so the viewBox is
 * responsive; under 480px the value axis gets fewer ticks; over 12 buckets the canvas widens and
 * scrolls inside a focusable container instead of squeezing. In RTL the category axis mirrors
 * (oldest on the right) and value labels stay on the reading-start side.
 */
export function VerticalChart(props: VerticalChartProps) {
  const { t, i18n } = useTranslation();
  const rtl = useRtl();
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const { labels, series, formatValue } = props;
  const n = labels.length;

  const scrollable = n > 12;
  const W = Math.max(width, scrollable ? n * 48 : 0);

  const allVals = useMemo(
    () => series.flatMap((s) => s.values).filter((v): v is number => v !== null),
    [series],
  );
  const lo = allVals.length ? Math.min(0, ...allVals) : 0;
  const hi = allVals.length ? Math.max(...allVals) : 1;
  const ticks = niceTicks(lo, hi === lo ? hi + 1 : hi, axisTickCount(W || 800));
  const dMin = Math.min(lo, ticks[0] ?? lo);
  const dMax = Math.max(hi, ticks[ticks.length - 1] ?? hi);
  const y = linearScale(dMin, dMax, H - PAD_B, PAD_T);
  const y0 = Math.max(PAD_T, Math.min(H - PAD_B, y(0)));

  const fmtTick = useMemo(
    () => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }),
    [i18n.language],
  );
  const tickLabels = ticks.map((value) => ({
    value,
    label: isPrivacyMask() ? PRIVACY_MASK : (props.formatTick?.(value) ?? fmtTick.format(value)),
  }));
  // Keep long grouped amounts inside the SVG on either side of the plot.
  const widestTick = Math.max(0, ...tickLabels.map(({ label }) => Array.from(label).length));
  const axisPad = Math.max(PAD_AXIS, Math.min((W || 800) - PAD_END - 72, 12 + widestTick * 8));
  const plotLeft = rtl ? PAD_END : axisPad;
  const plotRight = rtl ? (W || 800) - axisPad : (W || 800) - PAD_END;
  const plotW = Math.max(1, plotRight - plotLeft);
  const slotW = n ? plotW / n : plotW;
  const cx = (i: number) => (rtl ? plotRight - slotW * (i + 0.5) : plotLeft + slotW * (i + 0.5));

  // Keyboard navigation: roving tabindex over data points; arrows move visually.
  const refs = useRef(new Map<string, SVGGElement>());
  const [active, setActive] = useState<{ s: number; i: number }>({ s: 0, i: 0 });
  const [focused, setFocused] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; lines: string[] } | null>(null);
  const key = (s: number, i: number) => `${s}:${i}`;
  const val = (s: number, i: number) => series[s]?.values[i] ?? null;
  const walkI = (s: number, from: number, step: number): number => {
    for (let i = from; i >= 0 && i < n; i += step) if (val(s, i) !== null) return i;
    return active.i;
  };
  const walkS = (from: number, step: number, i: number): number => {
    for (let s = from; s >= 0 && s < series.length; s += step) if (val(s, i) !== null) return s;
    return active.s;
  };
  const showTip = (s: number, i: number) => {
    const lines = series
      .filter((sr) => sr.values[i] !== null)
      .map((sr) =>
        series.length > 1
          ? `${sr.name}: ${bidi(formatValue(sr.values[i] ?? 0))}`
          : `${labels[i]}: ${bidi(formatValue(sr.values[i] ?? 0))}`,
      );
    setTip({ x: cx(i), y: y(val(s, i) ?? 0), lines });
  };
  const onPointKey = (e: React.KeyboardEvent, s: number, i: number) => {
    const stepI = rtl ? -1 : 1;
    let ns = s;
    let ni = i;
    switch (e.key) {
      case 'ArrowRight':
        ni = walkI(s, i + stepI, stepI);
        break;
      case 'ArrowLeft':
        ni = walkI(s, i - stepI, -stepI);
        break;
      case 'ArrowDown':
        ns = walkS(s + 1, 1, i);
        break;
      case 'ArrowUp':
        ns = walkS(s - 1, -1, i);
        break;
      case 'Home':
        ni = walkI(s, 0, 1);
        break;
      case 'End':
        ni = walkI(s, n - 1, -1);
        break;
      case 'Escape':
        setTip(null);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (ns !== s || ni !== i) {
      setActive({ s: ns, i: ni });
      refs.current.get(key(ns, ni))?.focus();
    }
  };

  const pointAria = (s: number, i: number) =>
    series.length > 1
      ? `${labels[i] ?? ''}, ${series[s]?.name ?? ''}: ${bidi(formatValue(val(s, i) ?? 0))}`
      : `${labels[i] ?? ''}: ${bidi(formatValue(val(s, i) ?? 0))}`;

  const pointProps = (s: number, i: number) => ({
    ref: (el: SVGGElement | null) => {
      if (el) refs.current.set(key(s, i), el);
      else refs.current.delete(key(s, i));
    },
    tabIndex: active.s === s && active.i === i ? 0 : -1,
    role: 'listitem' as const,
    'aria-label': pointAria(s, i),
    onFocus: () => {
      setActive({ s, i });
      setFocused(key(s, i));
      showTip(s, i);
    },
    onBlur: () => {
      setFocused(null);
      setTip(null);
    },
    onMouseEnter: () => showTip(s, i),
    onMouseLeave: () => setTip(null),
    onKeyDown: (e: React.KeyboardEvent) => onPointKey(e, s, i),
  });

  const barGeom = (s: number, i: number) => {
    const v = val(s, i) ?? 0;
    const count = props.variant === 'grouped-bar' ? series.length : 1;
    const groupW = Math.min(48, slotW * 0.8);
    const bw = Math.max(2, groupW / count - 2);
    const start = cx(i) - (count * (bw + 2) - 2) / 2;
    const x = start + s * (bw + 2);
    const top = Math.min(y(v), y0);
    return { x, y: top, width: bw, height: Math.max(1, Math.abs(y(v) - y0)) };
  };

  // 72px per label: 10-char ISO dates at 11px are wider than 56px and overlapped (#409).
  const stride = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 72))));

  const summaryPoints = labels.map((label, i) => ({
    label,
    value: series.every((s) => s.values[i] === null)
      ? null
      : series.reduce((a, s) => a + (s.values[i] ?? 0), 0),
  }));

  const svg = (
    <div className="relative" style={{ width: W || '100%' }}>
      <svg
        width={W || '100%'}
        height={H}
        viewBox={`0 0 ${W || 800} ${H}`}
        role="img"
        aria-label={`${props.title}. ${chartSummaryText(t, summaryPoints, formatValue)}`}
        className="block"
        style={{ direction: 'ltr' }}
      >
        {tickLabels.map(({ value: tv, label }) => (
          <g key={tv}>
            <line
              x1={plotLeft}
              x2={plotRight}
              y1={y(tv)}
              y2={y(tv)}
              className="stroke-edge"
              strokeWidth={0.5}
            />
            <text
              x={rtl ? plotRight + 6 : plotLeft - 6}
              y={y(tv)}
              textAnchor={rtl ? 'start' : 'end'}
              dominantBaseline="central"
              className="fill-dim"
              fontSize={11}
            >
              {label}
            </text>
          </g>
        ))}
        <line x1={plotLeft} x2={plotRight} y1={y0} y2={y0} className="stroke-dim" strokeWidth={1} />
        {labels.map((label, i) =>
          i % stride === 0 ? (
            <text
              key={i}
              x={cx(i)}
              y={H - 8}
              textAnchor="middle"
              className="fill-dim"
              fontSize={11}
            >
              {truncateLabel(label, 10)}
            </text>
          ) : null,
        )}
        <g role="list" aria-label={props.title}>
          {props.variant === 'line'
            ? series.map((sr, s) => {
                const pts = sr.values
                  .map((v, i) => ({ v, i }))
                  .filter((p): p is { v: number; i: number } => p.v !== null);
                const segs: { v: number; i: number }[][] = [];
                for (const p of pts) {
                  const last = segs[segs.length - 1];
                  if (last && last[last.length - 1]?.i === p.i - 1) last.push(p);
                  else segs.push([p]);
                }
                return (
                  <g key={s}>
                    {segs.map((seg, k) => (
                      <polyline
                        key={k}
                        fill="none"
                        className="stroke-brand"
                        strokeWidth={1.5}
                        points={seg.map((p) => `${cx(p.i)},${y(p.v)}`).join(' ')}
                      />
                    ))}
                    {pts.map((p) => (
                      <g key={p.i} {...pointProps(s, p.i)}>
                        <circle cx={cx(p.i)} cy={y(p.v)} r={12} fill="transparent" />
                        <circle cx={cx(p.i)} cy={y(p.v)} r={3.5} className={SERIES_FILL[s % 4]} />
                        {focused === key(s, p.i) ? (
                          <circle
                            cx={cx(p.i)}
                            cy={y(p.v)}
                            r={7}
                            fill="none"
                            className="stroke-brand"
                            strokeWidth={2}
                            pointerEvents="none"
                          />
                        ) : null}
                      </g>
                    ))}
                  </g>
                );
              })
            : series.map((sr, s) => (
                <g key={s}>
                  {sr.values.map((v, i) =>
                    v === null ? null : (
                      <g key={i} {...pointProps(s, i)}>
                        <rect {...barGeom(s, i)} className={SERIES_FILL[s % 4]} rx={1} />
                        {focused === key(s, i) ? (
                          <rect
                            x={barGeom(s, i).x - 2}
                            y={barGeom(s, i).y - 2}
                            width={barGeom(s, i).width + 4}
                            height={barGeom(s, i).height + 4}
                            fill="none"
                            className="stroke-brand"
                            strokeWidth={2}
                            pointerEvents="none"
                          />
                        ) : null}
                      </g>
                    ),
                  )}
                </g>
              ))}
        </g>
      </svg>
      {tip ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded border border-edge bg-panel px-2 py-1 text-xs text-sub shadow"
          style={{
            left: Math.max(48, Math.min((W || 800) - 48, tip.x)),
            top: Math.max(8, tip.y - 8),
          }}
        >
          {series.length > 1 ? <div className="font-medium text-fg">{labels[active.i]}</div> : null}
          {tip.lines.map((l, k) => (
            <div key={k}>{l}</div>
          ))}
        </div>
      ) : null}
    </div>
  );

  return (
    <ChartShell
      title={props.title}
      summary={chartSummaryText(t, summaryPoints, formatValue)}
      tableHeaders={[t('chartCategory'), ...series.map((s) => s.name)]}
      tableRows={labels.map((label, i) => [
        label,
        ...series.map((s) =>
          s.values[i] === null ? '—' : <bdi>{formatValue(s.values[i] ?? 0)}</bdi>,
        ),
      ])}
    >
      <div ref={wrapRef}>
        {scrollable ? (
          <div
            className="overflow-x-auto"
            tabIndex={0}
            role="group"
            aria-label={t('chartScrollRegion', { title: props.title })}
          >
            {svg}
          </div>
        ) : (
          svg
        )}
      </div>
    </ChartShell>
  );
}

interface PointChartProps {
  title: string;
  points: { label: string; value: number | null }[];
  formatValue: (v: number) => string;
  /** Value-axis tick label (#409); see VerticalChartProps. */
  formatTick?: (v: number) => string;
}

export function LineChart(props: PointChartProps) {
  return (
    <VerticalChart
      title={props.title}
      variant="line"
      labels={props.points.map((p) => p.label)}
      series={[{ name: props.title, values: props.points.map((p) => p.value) }]}
      formatValue={props.formatValue}
      formatTick={props.formatTick}
    />
  );
}

export function BarChart(props: PointChartProps) {
  return (
    <VerticalChart
      title={props.title}
      variant="bar"
      labels={props.points.map((p) => p.label)}
      series={[{ name: props.title, values: props.points.map((p) => p.value) }]}
      formatValue={props.formatValue}
      formatTick={props.formatTick}
    />
  );
}

export function GroupedBarChart(props: {
  title: string;
  labels: string[];
  series: ChartSeries[];
  formatValue: (v: number) => string;
  /** Value-axis tick label (#409); see VerticalChartProps. */
  formatTick?: (v: number) => string;
}) {
  return <VerticalChart {...props} variant="grouped-bar" />;
}
