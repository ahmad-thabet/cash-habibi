/** Today as a YYYY-MM-DD date-input value. */
export const today = (): string => new Date().toISOString().slice(0, 10);

/** N days before today as a YYYY-MM-DD date-input value. */
export const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
