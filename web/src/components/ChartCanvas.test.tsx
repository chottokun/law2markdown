import { render, screen } from '@testing-library/react';
import type { ChartConfiguration } from 'chart.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createSafeChartMock, destroyMock } = vi.hoisted(() => ({
  createSafeChartMock: vi.fn(),
  destroyMock: vi.fn(),
}));

vi.mock('../lib/chartBuilders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/chartBuilders')>();
  return {
    ...actual,
    createSafeChart: createSafeChartMock,
  };
});

import { ChartCanvas } from './ChartCanvas';

describe('ChartCanvas', () => {
  beforeEach(() => {
    createSafeChartMock.mockReset();
    destroyMock.mockReset();
  });

  it('creates a Chart on mount, destroys previous chart on config change, and destroys on unmount', () => {
    createSafeChartMock.mockImplementation(() => ({ destroy: destroyMock }));

    const config1: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: { labels: ['A'], datasets: [{ data: [1] }] },
    };
    const config2: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: { labels: ['B'], datasets: [{ data: [2] }] },
    };

    const { rerender, unmount } = render(
      <ChartCanvas config={config1} ariaLabel="テストチャート" className="custom-chart" />,
    );

    const canvas = screen.getByRole('img', { name: 'テストチャート' });
    expect(canvas.tagName).toBe('CANVAS');
    expect(canvas).toHaveClass('custom-chart');
    expect(createSafeChartMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).not.toHaveBeenCalled();

    rerender(<ChartCanvas config={config2} ariaLabel="テストチャート" />);
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(createSafeChartMock).toHaveBeenCalledTimes(2);

    unmount();
    expect(destroyMock).toHaveBeenCalledTimes(2);
  });

  it('handles null return safely when 2D context is unavailable', () => {
    createSafeChartMock.mockReturnValue(null);
    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: { labels: ['A'], datasets: [{ data: [1] }] },
    };

    const { unmount } = render(<ChartCanvas config={config} ariaLabel="コンテキストなし" />);
    expect(screen.getByRole('img', { name: 'コンテキストなし' })).toBeInTheDocument();
    expect(() => unmount()).not.toThrow();
  });
});
