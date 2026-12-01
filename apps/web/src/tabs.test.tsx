import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { TabList } from './pages/TabList';

const Demo = () => {
  const [a, setA] = useState('one');
  return (
    <TabList
      label="Sections"
      active={a}
      onChange={setA}
      tabs={['one', 'two', 'three'].map((id) => ({ id, label: id }))}
    >
      <p>panel {a}</p>
    </TabList>
  );
};

describe('TabList', () => {
  it('moves with arrow keys, wraps, and keeps one tab stop', () => {
    render(<Demo />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(screen.getByText('panel two')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'two' }), { key: 'End' });
    expect(screen.getByText('panel three')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'three' }), { key: 'ArrowRight' });
    expect(screen.getByText('panel one')).toBeTruthy();
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      screen.getByRole('tab', { name: 'one' }).id,
    );
  });
});
