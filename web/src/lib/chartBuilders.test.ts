import { describe, expect, it, vi } from 'vitest';
import {
  buildBubbleDatasets,
  buildComplexityBubbleChartConfig,
  buildEraBarChartConfig,
  buildHorizontalRankingBarChartConfig,
  buildLawTypeDoughnutChartConfig,
  buildSqlBarChartConfig,
  detectSqlChartSpec,
  getTopBubbleOutliers,
} from './chartBuilders';
import type { LawComplexityMetric, SqlQueryResult } from './types';
import { ERA_COLORS, LAW_TYPE_PALETTE } from './vizTheme';

function makeMetric(overrides: Partial<LawComplexityMetric>): LawComplexityMetric {
  return {
    law_id: 'LAW',
    law_title: 'テスト法',
    law_num: '令和元年法律第1号',
    law_type: '法律',
    year: 2019,
    article_count: 100,
    branch_count: null,
    branch_rate: null,
    avg_chars: null,
    max_bracket_depth: null,
    avg_bracket_depth: null,
    in_weight: 10,
    out_weight: 5,
    internal_edges: null,
    term_count: null,
    yomikae_count: null,
    ...overrides,
  };
}

describe('buildEraBarChartConfig & buildLawTypeDoughnutChartConfig', () => {
  it('assigns colors by era name even when only a subset of eras is present', () => {
    const cfg = buildEraBarChartConfig([
      { era: '令和', count: 5 },
      { era: '明治', count: 2 },
      { era: '未知元号', count: 1 },
    ]);
    expect(cfg.data.datasets[0].backgroundColor).toEqual([
      ERA_COLORS.令和,
      ERA_COLORS.明治,
      ERA_COLORS.その他,
    ]);
  });

  it('assigns doughnut colors by lawType name even when 0-count types are filtered out', () => {
    const cfg = buildLawTypeDoughnutChartConfig([
      { lawType: '府省令', count: 40 },
      { lawType: '憲法', count: 1 },
      { lawType: '規則', count: 5 },
    ]);
    expect(cfg.data.datasets[0].backgroundColor).toEqual([
      LAW_TYPE_PALETTE.府省令.stroke,
      LAW_TYPE_PALETTE.憲法.stroke,
      LAW_TYPE_PALETTE.規則.stroke,
    ]);
  });
});

describe('buildHorizontalRankingBarChartConfig', () => {
  it('truncates long labels on axis, keeps full title in tooltip, handles click and pointer cursor', () => {
    const longTitle = '特定商取引に関する法律及び預託等取引に関する法律の一部改正法';
    const onSelectItem = vi.fn();
    const cfg = buildHorizontalRankingBarChartConfig({
      items: [{ law_id: 'L1', law_title: longTitle, count: 42 }],
      datasetLabel: '条文数',
      color: '#38bdf8',
      onSelectItem,
    });

    expect((cfg.data.labels?.[0] as string).endsWith('…')).toBe(true);
    expect((cfg.data.labels?.[0] as string).length).toBe(15);

    const tooltipTitle = cfg.options?.plugins?.tooltip?.callbacks?.title;
    expect(
      (tooltipTitle as unknown as (items: { dataIndex: number }[]) => string)([{ dataIndex: 0 }]),
    ).toBe(longTitle);

    const target = document.createElement('canvas');
    cfg.options?.onHover?.(
      { native: { target } } as never,
      [{ index: 0, datasetIndex: 0, element: {} }] as never,
      {} as never,
    );
    expect(target.style.cursor).toBe('pointer');

    cfg.options?.onHover?.({ native: { target } } as never, [], {} as never);
    expect(target.style.cursor).toBe('default');

    cfg.options?.onClick?.(
      {} as never,
      [{ index: 0, datasetIndex: 0, element: {} }] as never,
      {} as never,
    );
    expect(onSelectItem).toHaveBeenCalledWith({ law_id: 'L1', law_title: longTitle, count: 42 });
  });
});

describe('bubble dataset and config builders', () => {
  it('does not substitute article_count when the selected size metric is null', () => {
    const metrics = [
      makeMetric({ law_id: 'A', law_title: '法A', article_count: 1000, term_count: null }),
      makeMetric({ law_id: 'B', law_title: '法B', article_count: 100, term_count: 50 }),
    ];

    const datasets = buildBubbleDatasets(metrics, {
      xKey: 'year',
      yKey: 'in_weight',
      sizeKey: 'term_count',
      lawTypeFilter: 'all',
    });
    expect(datasets).toHaveLength(1);
    const pointA = datasets[0].data.find((d) => d.law.law_id === 'A')!;
    const pointB = datasets[0].data.find((d) => d.law.law_id === 'B')!;
    expect(pointA.r).toBe(4.5);
    expect(pointB.r).toBe(24);
  });

  it('formats promulgation year without commas and displays データなし for null size metrics', () => {
    const metrics = [
      makeMetric({
        law_id: '129AC0000000089',
        law_title: '民法',
        law_num: '明治二十九年法律第八十九号',
        year: 1896,
        article_count: 1050,
        in_weight: 1200,
        term_count: null,
      }),
    ];
    const datasets = buildBubbleDatasets(metrics, {
      xKey: 'year',
      yKey: 'in_weight',
      sizeKey: 'term_count',
      lawTypeFilter: 'all',
    });
    const onSelectLaw = vi.fn();
    const cfg = buildComplexityBubbleChartConfig({
      datasets,
      xKey: 'year',
      yKey: 'in_weight',
      sizeKey: 'term_count',
      onSelectLaw,
    });

    const labelCb = cfg.options?.plugins?.tooltip?.callbacks?.label as unknown as (ctx: {
      raw: unknown;
    }) => string[];
    const lines = labelCb({ raw: datasets[0].data[0] });
    expect(lines).toContain('公布年: 1896年');
    expect(lines).toContain('他法令被参照数: 1,200件');
    expect(lines).toContain('サイズ (定義用語数): データなし');

    const outliers = getTopBubbleOutliers(metrics, {
      xKey: 'year',
      yKey: 'in_weight',
      lawTypeFilter: 'all',
      limit: 5,
    });
    expect(outliers).toHaveLength(1);

    cfg.options?.onClick?.(
      {} as never,
      [{ datasetIndex: 0, index: 0, element: {} }] as never,
      {} as never,
    );
    expect(onSelectLaw).toHaveBeenCalledWith('129AC0000000089');
  });
});

describe('detectSqlChartSpec & buildSqlBarChartConfig', () => {
  it('handles row count boundaries, Infinity strings, bigint, and numeric strings', () => {
    expect(detectSqlChartSpec(null)).toBeNull();
    // 1 row -> null
    expect(
      detectSqlChartSpec({
        columns: ['law_title', 'cnt'],
        rows: [{ law_title: 'A', cnt: 1 }],
        elapsedMs: 1,
        truncated: false,
      }),
    ).toBeNull();
    // 51 rows -> null
    expect(
      detectSqlChartSpec({
        columns: ['law_title', 'cnt'],
        rows: Array.from({ length: 51 }, (_, i) => ({ law_title: `L${i}`, cnt: i })),
        elapsedMs: 1,
        truncated: false,
      }),
    ).toBeNull();
    // 'Infinity' string must NOT be treated as numeric
    expect(
      detectSqlChartSpec({
        columns: ['law_title', 'val'],
        rows: [
          { law_title: 'A', val: '10' },
          { law_title: 'B', val: 'Infinity' },
        ],
        elapsedMs: 1,
        truncated: false,
      }),
    ).toBeNull();
    // bigint & numeric string valid
    expect(
      detectSqlChartSpec({
        columns: ['law_id', 'law_title', 'cnt'],
        rows: [
          { law_id: '1', law_title: '法1', cnt: 10n },
          { law_id: '2', law_title: '法2', cnt: '20' },
        ],
        elapsedMs: 1,
        truncated: false,
      }),
    ).toEqual({ labelCol: 'law_title', numericCol: 'cnt' });
  });

  it('enables click and pointer cursor only when law_id column exists', () => {
    const noIdResult: SqlQueryResult = {
      columns: ['law_title', 'cnt'],
      rows: [
        { law_title: '非常に長い名前の法律あああああああああああ', cnt: 10 },
        { law_title: '法2', cnt: 5 },
      ],
      elapsedMs: 2,
      truncated: false,
    };
    const specNoId = detectSqlChartSpec(noIdResult)!;
    const onSelect = vi.fn();
    const cfgNoId = buildSqlBarChartConfig(noIdResult, specNoId, onSelect);
    const canvas = document.createElement('canvas');

    cfgNoId.options?.onHover?.(
      { native: { target: canvas } } as never,
      [{ datasetIndex: 0, index: 0, element: {} }] as never,
      {} as never,
    );
    expect(canvas.style.cursor).toBe('default');
    cfgNoId.options?.onClick?.(
      {} as never,
      [{ datasetIndex: 0, index: 0, element: {} }] as never,
      {} as never,
    );
    expect(onSelect).not.toHaveBeenCalled();

    const tooltipTitle = cfgNoId.options?.plugins?.tooltip?.callbacks?.title as unknown as (
      items: { dataIndex: number }[],
    ) => string;
    expect(tooltipTitle([{ dataIndex: 0 }])).toBe('非常に長い名前の法律あああああああああああ');

    const withIdResult: SqlQueryResult = {
      columns: ['law_id', 'law_title', 'article_num', 'cnt'],
      rows: [
        { law_id: 'L1', law_title: '法1', article_num: '9', cnt: 10 },
        { law_id: 'L2', law_title: '法2', article_num: '1', cnt: 5 },
      ],
      elapsedMs: 2,
      truncated: false,
    };
    const specWithId = detectSqlChartSpec(withIdResult)!;
    const cfgWithId = buildSqlBarChartConfig(withIdResult, specWithId, onSelect);
    cfgWithId.options?.onHover?.(
      { native: { target: canvas } } as never,
      [{ datasetIndex: 0, index: 0, element: {} }] as never,
      {} as never,
    );
    expect(canvas.style.cursor).toBe('pointer');
    cfgWithId.options?.onClick?.(
      {} as never,
      [{ datasetIndex: 0, index: 0, element: {} }] as never,
      {} as never,
    );
    expect(onSelect).toHaveBeenCalledWith('L1', '9');
  });
});
