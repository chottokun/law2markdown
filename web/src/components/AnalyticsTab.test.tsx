import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Chart } from 'chart.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsSummary, LawCatalogEntry, LawComplexityMetric } from '../lib/types';

const {
  fetchAnalyticsSummaryMock,
  fetchLawComplexityMetricsMock,
  enrichComplexityMetricsWithDuckDbMock,
  runSandboxSqlMock,
} = vi.hoisted(() => ({
  fetchAnalyticsSummaryMock: vi.fn(),
  fetchLawComplexityMetricsMock: vi.fn(),
  enrichComplexityMetricsWithDuckDbMock: vi.fn(),
  runSandboxSqlMock: vi.fn(),
}));

vi.mock('../lib/queries', () => ({
  fetchAnalyticsSummary: fetchAnalyticsSummaryMock,
  fetchLawComplexityMetrics: fetchLawComplexityMetricsMock,
  enrichComplexityMetricsWithDuckDb: enrichComplexityMetricsWithDuckDbMock,
  runSandboxSql: runSandboxSqlMock,
}));

import { AnalyticsTab } from './AnalyticsTab';

describe('AnalyticsTab Chart.js registration', () => {
  it('registers bar, bubble, and doughnut controllers and required scales/elements', () => {
    expect(Chart.registry.getController('bar')).toBeDefined();
    expect(Chart.registry.getController('bubble')).toBeDefined();
    expect(Chart.registry.getController('doughnut')).toBeDefined();
    expect(Chart.registry.getScale('category')).toBeDefined();
    expect(Chart.registry.getScale('linear')).toBeDefined();
    expect(Chart.registry.getElement('bar')).toBeDefined();
    expect(Chart.registry.getElement('point')).toBeDefined();
    expect(Chart.registry.getElement('arc')).toBeDefined();
  });
});

describe('AnalyticsTab interactive analytics & SQL drill-down', () => {
  beforeEach(() => {
    fetchAnalyticsSummaryMock.mockReset();
    fetchLawComplexityMetricsMock.mockReset();
    enrichComplexityMetricsWithDuckDbMock.mockReset();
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

  const fallbackComplexity: LawComplexityMetric[] = [
    {
      law_id: '329AC0000000089',
      law_title: '民法',
      law_num: '明治二十九年法律第八十九号',
      law_type: '法律',
      year: 1896,
      article_count: 1050,
      branch_count: null,
      branch_rate: null,
      avg_chars: null,
      max_bracket_depth: null,
      avg_bracket_depth: null,
      in_weight: 500,
      out_weight: 10,
      internal_edges: null,
      term_count: null,
      yomikae_count: null,
    },
    {
      law_id: '321CONSTITUTION',
      law_title: '日本国憲法',
      law_num: '昭和二十一年憲法',
      law_type: '憲法',
      year: 1946,
      article_count: 103,
      branch_count: null,
      branch_rate: null,
      avg_chars: null,
      max_bracket_depth: null,
      avg_bracket_depth: null,
      in_weight: 120,
      out_weight: 0,
      internal_edges: null,
      term_count: null,
      yomikae_count: null,
    },
  ];

  it('renders external KPI/charts, makes SQL law_id/article_num clickable, and toggles SQL chart view', async () => {
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    fetchAnalyticsSummaryMock.mockResolvedValue(summary);
    fetchLawComplexityMetricsMock.mockResolvedValue(fallbackComplexity);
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
      expect(screen.getByText(/日本法令 複雑度バブルマップ/)).toBeInTheDocument();
      expect(getCtxSpy).toHaveBeenCalledTimes(6);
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

  it('enriches fallback complexity metrics via DuckDB, switches presets, and opens outlier laws', async () => {
    fetchAnalyticsSummaryMock.mockResolvedValue(summary);
    fetchLawComplexityMetricsMock.mockResolvedValue(fallbackComplexity);
    enrichComplexityMetricsWithDuckDbMock.mockResolvedValue([
      {
        ...fallbackComplexity[0],
        branch_count: 105,
        branch_rate: 10.0,
        avg_chars: 220,
        internal_edges: 300,
        term_count: 25,
      },
      {
        ...fallbackComplexity[1],
        branch_count: 0,
        branch_rate: 0.0,
        avg_chars: 180,
        internal_edges: 15,
        term_count: 5,
      },
    ]);

    const onOpenLawInViewer = vi.fn();
    render(
      <AnalyticsTab catalog={catalog} onOpenLawInViewer={onOpenLawInViewer} onNotify={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'DuckDB で枝番率・文字数を追加集計' })).toBeInTheDocument();
    });

    // Click outlier before enrichment (Y=in_weight)
    fireEvent.click(screen.getByRole('button', { name: '民法 (500件)' }));
    expect(onOpenLawInViewer).toHaveBeenCalledWith('329AC0000000089');

    // Preset requiring detailed data is disabled before enrichment
    expect(screen.getByRole('button', { name: '歴史 × 枝番率' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'DuckDB で枝番率・文字数を追加集計' }));

    await waitFor(() => {
      expect(enrichComplexityMetricsWithDuckDbMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: '歴史 × 枝番率' })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: '民法 (10%)' })).toBeInTheDocument();
    });
  });

  it('filters bubble map by law type, displays plotted count and empty state, handles enrichment error, and exposes canvas aria labels', async () => {
    fetchAnalyticsSummaryMock.mockResolvedValue(summary);
    fetchLawComplexityMetricsMock.mockResolvedValue(fallbackComplexity);
    enrichComplexityMetricsWithDuckDbMock.mockRejectedValue(new Error('集計タイムアウト'));

    const onNotify = vi.fn();
    render(
      <AnalyticsTab catalog={catalog} onOpenLawInViewer={vi.fn()} onNotify={onNotify} />,
    );

    await waitFor(() => {
      expect(screen.getByText(/表示中 2 \/ 2 法令/)).toBeInTheDocument();
    });

    // Accessible canvas roles & labels
    expect(screen.getByRole('img', { name: '元号別の法令分布チャート' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '法令種別の分布チャート' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '条文数 Top 15 法令チャート' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '定義用語数 Top 10 法令チャート' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '他法令からの被参照数 Top 15 チャート' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '日本法令 複雑度バブルマップ' })).toBeInTheDocument();

    // Filter to 憲法 -> 1 law plotted
    const typeSelect = screen.getByRole('combobox', { name: 'バブルマップ法令種別' });
    fireEvent.change(typeSelect, { target: { value: '憲法' } });
    expect(screen.getByText(/表示中 1 \/ 2 法令/)).toBeInTheDocument();

    // Filter to 政令 -> empty state
    fireEvent.change(typeSelect, { target: { value: '政令' } });
    expect(screen.getByText(/表示中 0 \/ 2 法令/)).toBeInTheDocument();
    expect(
      screen.getByText('現在の軸・種別フィルタに該当するデータがありません。'),
    ).toBeInTheDocument();

    // Enrichment failure reports error via onNotify
    fireEvent.click(screen.getByRole('button', { name: 'DuckDB で枝番率・文字数を追加集計' }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith('error', '集計タイムアウト');
    });
  });
});

