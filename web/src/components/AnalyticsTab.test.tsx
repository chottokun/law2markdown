import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Chart } from 'chart.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsSummary, LawCatalogEntry } from '../lib/types';

const { fetchAnalyticsSummaryMock, runSandboxSqlMock } = vi.hoisted(() => ({
  fetchAnalyticsSummaryMock: vi.fn(),
  runSandboxSqlMock: vi.fn(),
}));

vi.mock('../lib/queries', () => ({
  fetchAnalyticsSummary: fetchAnalyticsSummaryMock,
  runSandboxSql: runSandboxSqlMock,
}));

import { AnalyticsTab } from './AnalyticsTab';

describe('AnalyticsTab Chart.js registration', () => {
  it('registers bar and doughnut controllers and required scales/elements', () => {
    expect(Chart.registry.getController('bar')).toBeDefined();
    expect(Chart.registry.getController('doughnut')).toBeDefined();
    expect(Chart.registry.getScale('category')).toBeDefined();
    expect(Chart.registry.getScale('linear')).toBeDefined();
    expect(Chart.registry.getElement('bar')).toBeDefined();
    expect(Chart.registry.getElement('arc')).toBeDefined();
  });
});

describe('AnalyticsTab interactive analytics & SQL drill-down', () => {
  beforeEach(() => {
    fetchAnalyticsSummaryMock.mockReset();
    runSandboxSqlMock.mockReset();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  const catalog: LawCatalogEntry[] = [
    {
      law_id: '321CONSTITUTION',
      law_num: '昭和二十一年憲法',
      law_title: '日本国憲法',
      article_count: 103,
    },
    {
      law_id: '329AC0000000089',
      law_num: '明治二十九年法律第八十九号',
      law_title: '民法',
      article_count: 1050,
    },
  ];

  const summary: AnalyticsSummary = {
    totalArticles: 1153,
    totalLaws: 2,
    totalLawVersions: 2,
    totalOutboundEdges: 40,
    totalExternalEdges: 12,
    totalDefinedTerms: 15,
    eraDistribution: [
      { era: '明治', count: 1 },
      { era: '昭和', count: 1 },
    ],
    topLawsByArticles: [
      { law_id: '329AC0000000089', law_title: '民法', law_num: '明治二十九年法律第八十九号', count: 1050 },
    ],
    topLawsByTerms: [{ law_id: '329AC0000000089', law_title: '民法', count: 15 }],
    topLawsByExternalInbound: [{ law_id: '321CONSTITUTION', law_title: '日本国憲法', count: 8 }],
  };

  it('renders external KPI/charts, makes SQL law_id/article_num clickable, and toggles SQL chart view', async () => {
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    fetchAnalyticsSummaryMock.mockResolvedValue(summary);
    runSandboxSqlMock.mockResolvedValue({
      columns: ['law_id', 'law_title', 'article_num', 'ref_count'],
      rows: [
        { law_id: '321CONSTITUTION', law_title: '日本国憲法', article_num: '9', ref_count: 12 },
        { law_id: '329AC0000000089', law_title: '民法', article_num: '1', ref_count: 8 },
      ],
      elapsedMs: 14,
      truncated: false,
    });

    const onOpenLawInViewer = vi.fn();
    const { container } = render(
      <AnalyticsTab catalog={catalog} onOpenLawInViewer={onOpenLawInViewer} onNotify={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByText('他法令参照エッジ数')).toBeInTheDocument();
      expect(screen.getByText('法令種別の分布')).toBeInTheDocument();
      expect(screen.getByText('他法令からの被参照数 Top 15')).toBeInTheDocument();
      expect(getCtxSpy).toHaveBeenCalledTimes(5);
    });

    fireEvent.click(screen.getByRole('button', { name: 'SQL を実行 (Ctrl+Enter)' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '321CONSTITUTION' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '9' }));
    expect(onOpenLawInViewer).toHaveBeenCalledWith('321CONSTITUTION', '9');

    const chartToggle = screen.getByRole('button', { name: 'チャート' });
    fireEvent.click(chartToggle);
    expect(container.querySelector('.table-wrap')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'テーブル' }));
    expect(container.querySelector('.table-wrap')).not.toBeNull();
  });
});

