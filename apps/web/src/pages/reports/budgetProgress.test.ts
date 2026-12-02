import { describe, expect, it } from 'vitest';
import { budgetProgress } from './budgetProgress';

describe('budgetProgress', () => {
  it('reports whole percents of the available amount', () => {
    expect(budgetProgress('50000', '100000')).toEqual({ percent: 50, over: false });
  });

  it('floors fractional percents', () => {
    expect(budgetProgress('1', '3')).toEqual({ percent: 33, over: false });
  });

  it('treats exactly 100% as not over', () => {
    expect(budgetProgress('100000', '100000')).toEqual({ percent: 100, over: false });
  });

  it('flags spending past the available amount', () => {
    expect(budgetProgress('120000', '100000')).toEqual({ percent: 120, over: true });
  });

  it('caps a zero-available line with spending at 100% and over', () => {
    expect(budgetProgress('500', '0')).toEqual({ percent: 100, over: true });
  });

  it('treats zero spent of zero available as empty', () => {
    expect(budgetProgress('0', '0')).toEqual({ percent: 0, over: false });
  });
});
