/**
 * #439: RN-free date-filter presets. The UI offers All / This month / Last 30 days
 * instead of free-form date fields; ranges are computed from the device-local day so
 * they match what the user sees on their calendar.
 */

export type DatePreset = 'all' | 'thisMonth' | 'last30';

/** Shift a YYYY-MM-DD day by whole days, month/year boundaries handled. */
export function shiftDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** The device-local day as YYYY-MM-DD. */
export function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Inclusive from/to bounds for a preset; `all` is unbounded. */
export function presetRange(preset: DatePreset, today: string): { from?: string; to?: string } {
  switch (preset) {
    case 'all':
      return {};
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last30':
      return { from: shiftDays(today, -29), to: today };
  }
}
