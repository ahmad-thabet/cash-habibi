import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import './i18n';
import { ReportBanner } from './pages/reports/ReportBanner';

describe('ReportBanner', () => {
  it('renders nothing when there is nothing to warn about', () => {
    const { container } = render(<ReportBanner />);
    expect(container.firstChild).toBeNull();
  });

  it('shows missing rates once each and unpriced positions', async () => {
    render(<ReportBanner missingRates={['EUR', 'JOD', 'EUR']} unpricedPositions={2} />);
    const text = (await screen.findByRole('status')).textContent ?? '';
    expect(text).toContain('EUR');
    expect(text).toContain('JOD');
    expect(text.indexOf('EUR')).toBe(text.lastIndexOf('EUR'));
    expect(text).toContain('2');
  });
});
