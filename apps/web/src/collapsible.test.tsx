import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Collapsible, ExpandAll, useForceOpen } from './pages/Collapsible';

const Sec = ({ id }: { id: string }) => {
  const f = useForceOpen();
  return (
    <Collapsible id={id} title={`Title ${id}`} {...(f ? { forceOpen: f } : {})} alert>
      <input aria-label={`field ${id}`} />
    </Collapsible>
  );
};

describe('Collapsible', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('toggles with aria attributes and keeps input while folded', () => {
    render(<Sec id="a" />);
    const btn = screen.getByRole('button', { name: /Title a/ });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.change(screen.getByLabelText('field a'), { target: { value: 'draft' } });
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(btn.getAttribute('aria-controls')!)!.hidden).toBe(true);
    expect(screen.getByRole('img', { name: /./ })).toBeTruthy();
    fireEvent.click(btn);
    expect((screen.getByLabelText('field a') as HTMLInputElement).value).toBe('draft');
  });

  it('restores the state from local storage and defaults when untouched', () => {
    const first = render(<Sec id="b" />);
    fireEvent.click(screen.getByRole('button', { name: /Title b/ }));
    first.unmount();
    render(<Sec id="b" />);
    expect(screen.getByRole('button', { name: /Title b/ }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    render(<Sec id="c" />);
    expect(screen.getByRole('button', { name: /Title c/ }).getAttribute('aria-expanded')).toBe(
      'true',
    );
  });

  it('collapse all and expand all reach every section', () => {
    render(
      <ExpandAll>
        <Sec id="d" />
        <Sec id="e" />
      </ExpandAll>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'collapseAll' }));
    expect(screen.getAllByRole('button', { expanded: false }).length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'expandAll' }));
    expect(screen.getAllByRole('button', { expanded: true }).length).toBe(2);
  });
});
