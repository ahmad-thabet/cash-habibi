import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from './i18n';
import { BarChart, GroupedBarChart, LineChart } from './charts/VerticalChart';
import { HorizontalBarChart } from './charts/HorizontalBarChart';

const fmt = (v: number) => `$${v.toFixed(0)}`;

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

describe('chart kit (#342)', () => {
  it('labels value-axis ticks with formatTick when given (minor units stay off the axis, #409)', () => {
    // Values are integer minor units (2,000.00 USD = 200000). Without formatTick the axis would
    // read 100x too big; with it, ticks show major units like the tooltips do.
    render(
      <BarChart
        title="Flow"
        points={[
          { label: 'A', value: 200000 },
          { label: 'B', value: 450000 },
        ]}
        formatValue={(v) => `$${(v / 100).toFixed(2)}`}
        formatTick={(v) => `$${Math.round(v / 100)}`}
      />,
    );
    const texts = Array.from(document.querySelectorAll('svg text')).map((el) => el.textContent);
    expect(texts).toContain('$2000');
    expect(texts).toContain('$4000');
    expect(texts.some((s) => s?.includes('200,000'))).toBe(false);
  });

  it('moves between data points with arrow keys and shows the tooltip on focus', () => {
    render(
      <GroupedBarChart
        title="Flow"
        labels={['A', 'B', 'C']}
        series={[
          { name: 'In', values: [10, 20, 30] },
          { name: 'Out', values: [5, 8, 12] },
        ]}
        formatValue={fmt}
      />,
    );
    const pts = screen.getAllByRole('listitem');
    expect(pts).toHaveLength(6);
    expect(pts[0]!.tabIndex).toBe(0);
    expect(pts[1]!.tabIndex).toBe(-1);

    fireEvent.focus(pts[0]!);
    expect(screen.getByRole('tooltip').textContent).toContain('$10');

    // LTR: ArrowRight moves one category right within the same series.
    fireEvent.keyDown(pts[0]!, { key: 'ArrowRight' });
    expect(pts[1]!.tabIndex).toBe(0);
    expect(pts[0]!.tabIndex).toBe(-1);

    // ArrowDown moves to the same category in the next series.
    fireEvent.focus(pts[1]!);
    fireEvent.keyDown(pts[1]!, { key: 'ArrowDown' });
    expect(pts[4]!.tabIndex).toBe(0);

    // End jumps to the last category in the series.
    fireEvent.focus(pts[4]!);
    fireEvent.keyDown(pts[4]!, { key: 'End' });
    expect(pts[5]!.tabIndex).toBe(0);
    expect(pts[5]!.getAttribute('aria-label')).toContain('C');
  });

  it('skips gaps when walking with arrows', () => {
    render(
      <LineChart
        title="Gappy"
        points={[
          { label: 'A', value: 1 },
          { label: 'B', value: null },
          { label: 'C', value: 3 },
        ]}
        formatValue={fmt}
      />,
    );
    const pts = screen.getAllByRole('listitem');
    expect(pts).toHaveLength(2);
    fireEvent.focus(pts[0]!);
    fireEvent.keyDown(pts[0]!, { key: 'ArrowRight' });
    expect(pts[1]!.getAttribute('aria-label')).toContain('C');
    expect(pts[1]!.tabIndex).toBe(0);
  });

  it('mirrors the category axis in RTL and reverses left/right keys', async () => {
    await i18n.changeLanguage('ar');
    render(
      <BarChart
        title="Mirror"
        points={[
          { label: 'A', value: 1 },
          { label: 'B', value: 2 },
          { label: 'C', value: 3 },
        ]}
        formatValue={fmt}
      />,
    );
    const pts = screen.getAllByRole('listitem');
    const rectX = (el: Element) => Number(el.querySelector('rect')?.getAttribute('x'));
    // Oldest (A) sits on the right in RTL, newest (C) on the left.
    expect(rectX(pts[0]!)).toBeGreaterThan(rectX(pts[2]!));
    expect(pts[0]!.getAttribute('aria-label')).toContain('A');

    // In RTL, ArrowLeft moves toward newer points; ArrowRight is clamped at the oldest.
    fireEvent.focus(pts[0]!);
    fireEvent.keyDown(pts[0]!, { key: 'ArrowRight' });
    expect(pts[0]!.tabIndex).toBe(0);
    fireEvent.keyDown(pts[0]!, { key: 'ArrowLeft' });
    expect(pts[1]!.tabIndex).toBe(0);
    expect(pts[1]!.getAttribute('aria-label')).toContain('B');
  });

  it('toggles to a real table with full (untruncated) labels and back', () => {
    render(
      <BarChart
        title="Toggle"
        points={[
          { label: 'A very long category label that will not fit', value: 5 },
          { label: 'B', value: 7 },
        ]}
        formatValue={fmt}
      />,
    );
    expect(screen.getByRole('img')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /view as table/i }));
    const table = screen.getByRole('table');
    expect(table.textContent).toContain('A very long category label that will not fit');
    expect(table.textContent).toContain('$7');
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /view as chart/i }));
    expect(screen.getByRole('img')).toBeTruthy();
  });

  it('horizontal bars mirror in RTL and scroll in a focusable container over 12 rows', async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ label: `P${i + 1}`, value: (i + 1) * 10 }));
    const { unmount } = render(<HorizontalBarChart title="H" points={many} formatValue={fmt} />);
    expect(screen.getByRole('group', { name: /scrollable/i })).toBeTruthy();
    unmount();
    const two = [
      { label: 'X', value: 50 },
      { label: 'Y', value: 100 },
    ];
    const ltr = render(<HorizontalBarChart title="H2" points={two} formatValue={fmt} />);
    const ltrX = Number(
      screen.getAllByRole('listitem')[0]!.querySelector('rect')?.getAttribute('x'),
    );
    ltr.unmount();
    await i18n.changeLanguage('ar');
    render(<HorizontalBarChart title="H2" points={two} formatValue={fmt} />);
    const pts = screen.getAllByRole('listitem');
    const rtlX = Number(pts[0]!.querySelector('rect')?.getAttribute('x'));
    // In RTL the bar grows leftward from the reading-start (right) edge, so it starts further right.
    expect(rtlX).toBeGreaterThan(ltrX);
    fireEvent.focus(pts[0]!);
    fireEvent.keyDown(pts[0]!, { key: 'ArrowDown' });
    expect(pts[1]!.tabIndex).toBe(0);
  });
});
