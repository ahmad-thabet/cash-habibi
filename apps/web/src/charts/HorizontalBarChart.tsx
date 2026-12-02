import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { truncateLabel, type ChartPoint } from '@cash-habibi/core';
import { ChartShell } from './ChartShell';
import { bidi, chartSummaryText, useRtl } from './summary';
import { useWidth } from './useWidth';

const ROW_H = 30;
const PAD_V = 6;

interface HorizontalBarChartProps {
  title: string;
  /** A point may carry a detail string (e.g. its share) shown in the tooltip and table. */
  points: (ChartPoint & { detail?: string | null })[];
  formatValue: (v: number) => string;
  /** Header for the detail column in the table view; the column appears only when set. */
  detailHeader?: string;
}

/**
 * Horizontal bars (#342): legible at phone widths, category labels on the reading-start side
 * (mirrored in RTL, so bars grow right to left), full labels in the table view, values
 * bidi-isolated. More than 12 rows scroll vertically inside a focusable container.
 */
export function HorizontalBarChart(props: HorizontalBarChartProps) {
  const { t } = useTranslation();
  const rtl = useRtl();
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const { points, formatValue } = props;
  const n = points.length;
  const W = width || 800;
  const H = PAD_V * 2 + n * ROW_H;
  const scrollable = n > 12;

  const labelW = Math.min(140, W * 0.35);
  const valW = 72;
  const plotW = Math.max(40, W - labelW - valW);
  const max = Math.max(0, ...points.map((p) => p.value ?? 0));
  const len = (v: number) => (max > 0 ? (Math.max(0, v) / max) * plotW : 0);
  const x0 = rtl ? W - labelW : labelW;
  const rowY = (i: number) => PAD_V + i * ROW_H;
  // Value labels sit outside the bar end when they fit, else inside it on a contrasting fill.
  const estTextW = (s: string) => s.length * 6.5;
  const valueLabel = (v: number): { x: number; anchor: 'start' | 'end'; inside: boolean } => {
    const w = estTextW(formatValue(v));
    if (rtl) {
      const out = x0 - len(v) - 5;
      return out - w >= 2
        ? { x: out, anchor: 'end', inside: false }
        : { x: x0 - len(v) + 5, anchor: 'start', inside: true };
    }
    const out = x0 + len(v) + 5;
    return out + w <= W - 2
      ? { x: out, anchor: 'start', inside: false }
      : { x: x0 + len(v) - 5, anchor: 'end', inside: true };
  };

  const refs = useRef(new Map<number, SVGGElement>());
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const walk = (from: number, step: number): number => {
    for (let k = from; k >= 0 && k < n; k += step) {
      const p = points[k];
      if (p && p.value !== null) return k;
    }
    return active;
  };
  const showTip = (i: number) => {
    const p = points[i];
    const detail = p?.detail ? ` (${p.detail})` : '';
    setTip({
      x: rtl ? x0 - len(p?.value ?? 0) : x0 + len(p?.value ?? 0),
      y: rowY(i) + ROW_H / 2,
      text: `${p?.label ?? ''}: ${bidi(formatValue(p?.value ?? 0))}${detail}`,
    });
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    let ni: number;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        ni = walk(i + 1, 1);
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        ni = walk(i - 1, -1);
        break;
      case 'Home':
        ni = walk(0, 1);
        break;
      case 'End':
        ni = walk(n - 1, -1);
        break;
      case 'Escape':
        setTip(null);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (ni !== i) {
      setActive(ni);
      refs.current.get(ni)?.focus();
    }
  };

  const svg = (
    <div className="relative" style={{ width: W }}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${props.title}. ${chartSummaryText(t, points, formatValue)}`}
        className="block"
        style={{ direction: 'ltr' }}
      >
        <g role="list" aria-label={props.title}>
          {points.map((p, i) => {
            const v = p.value;
            return (
              <g key={i}>
                <text
                  x={rtl ? W - 2 : 2}
                  y={rowY(i) + ROW_H / 2}
                  textAnchor={rtl ? 'end' : 'start'}
                  dominantBaseline="central"
                  className="fill-sub"
                  fontSize={12}
                >
                  {truncateLabel(p.label, 16)}
                </text>
                {v === null ? (
                  <text
                    x={x0}
                    y={rowY(i) + ROW_H / 2}
                    textAnchor={rtl ? 'end' : 'start'}
                    dominantBaseline="central"
                    className="fill-faint"
                    fontSize={12}
                  >
                    —
                  </text>
                ) : (
                  <g
                    ref={(el) => {
                      if (el) refs.current.set(i, el);
                      else refs.current.delete(i);
                    }}
                    tabIndex={active === i ? 0 : -1}
                    role="listitem"
                    aria-label={`${p.label}: ${bidi(formatValue(v))}${p.detail ? ` (${p.detail})` : ''}`}
                    onFocus={() => {
                      setActive(i);
                      setFocused(i);
                      showTip(i);
                    }}
                    onBlur={() => {
                      setFocused(null);
                      setTip(null);
                    }}
                    onMouseEnter={() => showTip(i)}
                    onMouseLeave={() => setTip(null)}
                    onKeyDown={(e) => onKey(e, i)}
                  >
                    <rect
                      x={rtl ? x0 - len(v) : x0}
                      y={rowY(i) + 5}
                      width={Math.max(1, len(v))}
                      height={ROW_H - 10}
                      className="fill-brand"
                      rx={2}
                    />
                    {focused === i ? (
                      <rect
                        x={(rtl ? x0 - len(v) : x0) - 2}
                        y={rowY(i) + 3}
                        width={Math.max(1, len(v)) + 4}
                        height={ROW_H - 6}
                        fill="none"
                        className="stroke-brand"
                        strokeWidth={2}
                        pointerEvents="none"
                      />
                    ) : null}
                    <text
                      x={valueLabel(v).x}
                      y={rowY(i) + ROW_H / 2}
                      textAnchor={valueLabel(v).anchor}
                      dominantBaseline="central"
                      className={valueLabel(v).inside ? 'fill-on-brand' : 'fill-dim'}
                      fontSize={11}
                    >
                      {bidi(formatValue(v))}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {tip ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 -translate-y-1/2 rounded border border-edge bg-panel px-2 py-1 text-xs text-sub shadow"
          style={{
            left: Math.max(60, Math.min(W - 60, tip.x)),
            top: tip.y,
            transform: 'translate(-50%, -50%)',
          }}
        >
          {tip.text}
        </div>
      ) : null}
    </div>
  );

  return (
    <ChartShell
      title={props.title}
      summary={chartSummaryText(t, points, formatValue)}
      tableHeaders={
        props.detailHeader
          ? [t('chartCategory'), t('chartValue'), props.detailHeader]
          : [t('chartCategory'), t('chartValue')]
      }
      tableRows={points.map((p) => {
        const row: React.ReactNode[] = [
          p.label,
          p.value === null ? '—' : <bdi>{formatValue(p.value)}</bdi>,
        ];
        if (props.detailHeader) row.push(p.detail ?? '—');
        return row;
      })}
    >
      <div ref={wrapRef}>
        {scrollable ? (
          <div
            className="max-h-80 overflow-y-auto"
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
