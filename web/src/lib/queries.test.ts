import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsSummary, LawCatalogEntry } from './types';

const { getDuckDbMock, prepareMock, queryMock } = vi.hoisted(() => {
  const query = vi.fn();
  const prepare = vi.fn();
  return {
    queryMock: query,
    prepareMock: prepare,
    getDuckDbMock: vi.fn(async () => ({
      conn: {
        query,
        prepare,
      },
    })),
  };
});

vi.mock('./duckdb', () => ({
  getDuckDb: getDuckDbMock,
}));

import {
  enrichComplexityMetricsWithDuckDb,
  fetchAnalyticsSummary,
  fetchArticleDetail,
  fetchExternalInboundReferences,
  fetchIntegritySummary,
  fetchLawArticles,
  fetchLawCatalog,
  fetchLawComplexityMetrics,
  fetchMacroGraph,
  parseIntegrityJsonPayload,
  resetQueryCaches,
  searchDefinedTerms,
} from './queries';

describe('queries remote summary fast-path and DuckDB fallback', () => {
  beforeEach(() => {
    resetQueryCaches();
    getDuckDbMock.mockClear();
    queryMock.mockReset();
    prepareMock.mockReset();
    vi.restoreAllMocks();
  });

  it('uses laws_summary.json without initializing DuckDB when available', async () => {
    const mockCatalog: LawCatalogEntry[] = [
      {
        law_id: '321CONSTITUTION',
        law_num: '昭和二十一年憲法',
        law_title: '日本国憲法',
        article_count: 103,
      },
    ];
    const mockAnalytics: AnalyticsSummary = {
      totalArticles: 103,
      totalLaws: 1,
      totalLawVersions: 1,
      totalOutboundEdges: 10,
      totalDefinedTerms: 0,
      eraDistribution: [{ era: '昭和', count: 1 }],
      topLawsByArticles: [
        {
          law_id: '321CONSTITUTION',
          law_title: '日本国憲法',
          law_num: '昭和二十一年憲法',
          count: 103,
        },
      ],
      topLawsByTerms: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ catalog: mockCatalog, analytics: mockAnalytics }),
      })),
    );

    const catalog = await fetchLawCatalog();
    const analytics = await fetchAnalyticsSummary();

    expect(catalog).toEqual(mockCatalog);
    expect(analytics).toEqual(mockAnalytics);
    expect(getDuckDbMock).not.toHaveBeenCalled();
  });

  it('falls back to DuckDB-Wasm when laws_summary.json returns 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 404,
      })),
    );

    queryMock.mockResolvedValueOnce({
      toArray: () => [
        {
          law_id: '321CONSTITUTION',
          law_num: '昭和二十一年憲法',
          law_title: '日本国憲法',
          article_count: 103,
        },
      ],
    });

    const catalog = await fetchLawCatalog();
    expect(catalog).toHaveLength(1);
    expect(catalog[0].law_title).toBe('日本国憲法');
    expect(getDuckDbMock).toHaveBeenCalledTimes(1);
  });

  it('searches defined terms without lambda parameters and deduplicates law versions', async () => {
    const stmtQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '322AC0000000049_20250401_001',
          law_num: '昭和二十二年法律第四十九号',
          law_title: '労働基準法',
          article_num: '9',
          hierarchy_path: '労働基準法 > 第九条',
          title: '労働基準法 第九条',
          defined_terms: ['労働者', '賃金'],
          snippet: '<a id="p1"></a>この法律で労働者とは...',
        },
        {
          law_id: '322AC0000000049_20260401_002',
          law_num: '昭和二十二年法律第四十九号',
          law_title: '労働基準法',
          article_num: '9',
          hierarchy_path: '労働基準法 > 第九条',
          title: '労働基準法 第九条',
          defined_terms: ['労働者'],
          snippet: '重複バージョン',
        },
      ],
    }));
    const stmtClose = vi.fn(async () => undefined);
    prepareMock.mockResolvedValueOnce({ query: stmtQuery, close: stmtClose });

    const hits = await searchDefinedTerms('労働者', 20);
    expect(prepareMock).toHaveBeenCalledTimes(1);
    expect(prepareMock.mock.calls[0][0]).not.toContain('list_filter');
    expect(stmtQuery).toHaveBeenCalledWith('%労働者%', 60);
    expect(stmtClose).toHaveBeenCalledTimes(1);
    expect(hits).toHaveLength(1);
    expect(hits[0].matched_terms).toEqual(['労働者']);
    expect(hits[0].snippet).toBe('この法律で労働者とは...');
  });

  it('includes external_references when DESCRIBE laws_articles reports the column', async () => {
    queryMock.mockResolvedValueOnce({
      toArray: () => [
        { column_name: 'law_id' },
        { column_name: 'external_references' },
      ],
    });
    const listQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '501M60000000030',
          article_num: '1',
          hierarchy_path: '規則 > 第一条',
          title: '規則 第一条',
          outbound_references: [],
          inbound_references: [],
          external_references: ['322AC0000000049#art_032_第三十二条'],
          defined_terms: [],
        },
      ],
    }));
    const listClose = vi.fn(async () => undefined);
    const detailQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '501M60000000030',
          law_num: '令和元年省令第三十号',
          law_title: '規則',
          article_num: '1',
          hierarchy_path: '規則 > 第一条',
          title: '規則 第一条',
          content: '本文',
          outbound_references: [],
          inbound_references: [],
          external_references: ['322AC0000000049#art_032_第三十二条'],
          defined_terms: [],
          child_anchors_json: '[]',
        },
      ],
    }));
    const detailClose = vi.fn(async () => undefined);
    prepareMock
      .mockResolvedValueOnce({ query: listQuery, close: listClose })
      .mockResolvedValueOnce({ query: detailQuery, close: detailClose });

    const articles = await fetchLawArticles('501M60000000030');
    const detail = await fetchArticleDetail('501M60000000030', '1');

    expect(queryMock).toHaveBeenCalledWith('DESCRIBE laws_articles');
    expect(prepareMock.mock.calls[0][0]).toContain('external_references');
    expect(prepareMock.mock.calls[1][0]).toContain('external_references');
    expect(articles[0].external_references).toEqual(['322AC0000000049#art_032_第三十二条']);
    expect(detail?.external_references).toEqual(['322AC0000000049#art_032_第三十二条']);
  });

  it('falls back cleanly without selecting external_references on legacy Parquet schemas', async () => {
    queryMock.mockResolvedValueOnce({
      toArray: () => [{ column_name: 'law_id' }, { column_name: 'title' }],
    });
    const listQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '322AC0000000049',
          article_num: '1',
          hierarchy_path: '法 > 第一条',
          title: '法 第一条',
          outbound_references: [],
          inbound_references: [],
          defined_terms: [],
        },
      ],
    }));
    const listClose = vi.fn(async () => undefined);
    const detailQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '322AC0000000049',
          law_num: '昭和二十二年法律第四十九号',
          law_title: '法',
          article_num: '1',
          hierarchy_path: '法 > 第一条',
          title: '法 第一条',
          content: '本文',
          outbound_references: [],
          inbound_references: [],
          defined_terms: [],
          child_anchors_json: '[]',
        },
      ],
    }));
    const detailClose = vi.fn(async () => undefined);
    prepareMock
      .mockResolvedValueOnce({ query: listQuery, close: listClose })
      .mockResolvedValueOnce({ query: detailQuery, close: detailClose });

    const articles = await fetchLawArticles('322AC0000000049');
    const detail = await fetchArticleDetail('322AC0000000049', '1');

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(prepareMock.mock.calls[0][0]).not.toContain('external_references');
    expect(prepareMock.mock.calls[1][0]).not.toContain('external_references');
    expect(articles[0].external_references).toEqual([]);
    expect(detail?.external_references).toEqual([]);
    expect(detail?.yomikae_rules_json).toBe('[]');
  });

  it('selects yomikae_rules_json when DESCRIBE reports it and queries external inbound refs accurately', async () => {
    queryMock.mockResolvedValueOnce({
      toArray: () => [
        { column_name: 'law_id' },
        { column_name: 'external_references' },
        { column_name: 'yomikae_rules_json' },
      ],
    });
    const detailQuery = vi.fn(async () => ({
      toArray: () => [
        {
          law_id: '501M60000000030',
          law_num: '令和元年省令第三十号',
          law_title: '規則',
          article_num: '1',
          hierarchy_path: '規則 > 第一条',
          title: '規則 第一条',
          content: '本文',
          outbound_references: [],
          inbound_references: [],
          external_references: [],
          defined_terms: [],
          child_anchors_json: '[]',
          yomikae_rules_json: '[{"before_text":"A","after_text":"B"}]',
        },
      ],
    }));
    const inboundQuery = vi.fn(async () => ({
      toArray: () => [
        // Should match article 1 exactly, while #art_010 is filtered out
        {
          law_id: '502AC0000000001',
          law_title: '関連法',
          article_num: '3',
          title: '関連法 第三条',
          external_references: ['501M60000000030#art_001_第一条'],
        },
        {
          law_id: '502AC0000000002',
          law_title: '別法',
          article_num: '4',
          title: '別法 第四条',
          external_references: ['501M60000000030#art_010_第十条'],
        },
      ],
    }));
    prepareMock
      .mockResolvedValueOnce({ query: detailQuery, close: vi.fn(async () => undefined) })
      .mockResolvedValueOnce({ query: inboundQuery, close: vi.fn(async () => undefined) });

    const detail = await fetchArticleDetail('501M60000000030', '1');
    expect(prepareMock.mock.calls[0][0]).toContain('yomikae_rules_json');
    expect(detail?.yomikae_rules_json).toBe('[{"before_text":"A","after_text":"B"}]');

    const inbound = await fetchExternalInboundReferences('501M60000000030_20260401_999', '1');
    expect(inbound).toHaveLength(1);
    expect(inbound[0].law_id).toBe('502AC0000000001');
  });

  it('loads macroGraph from remote laws_summary.json and normalizes CLI/HF integrity JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        catalog: [
          {
            law_id: 'L1',
            law_num: '令和元年法律第1号',
            law_title: '法1',
            article_count: 10,
          },
        ],
        analytics: {
          totalArticles: 10,
          totalLaws: 1,
          totalLawVersions: 1,
          totalOutboundEdges: 0,
          totalDefinedTerms: 0,
          eraDistribution: [],
          topLawsByArticles: [],
          topLawsByTerms: [],
        },
        macroGraph: {
          nodes: [
            {
              law_id: 'L1',
              law_title: '法1',
              law_num: '令和元年法律第1号',
              law_type: '法律',
              article_count: 10,
              in_weight: 2,
              out_weight: 1,
            },
          ],
          edges: [],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const macro = await fetchMacroGraph();
    expect(macro?.nodes).toHaveLength(1);
    expect(macro?.nodes[0].law_id).toBe('L1');

    // Normalize raw CLI audit JSON without top_laws / article_num
    const normalized = parseIntegrityJsonPayload({
      laws_checked: 3,
      articles_checked: 20,
      issues: [
        {
          category: 'missing_ref_target',
          severity: 'error',
          law_id: '322AC0000000049',
          law_title: '労働基準法',
          location: '第十二条の二 第1項',
          message: '参照先が存在しません',
          evidence: '第99条',
        },
      ],
    });
    expect(normalized?.total_issues).toBe(1);
    expect(normalized?.issues[0].article_num).toBe('12_2');
    expect(normalized?.top_laws[0].law_id).toBe('322AC0000000049');

    fetchMock.mockResolvedValueOnce({ ok: false });
    expect(await fetchIntegritySummary()).toBeNull();
  });

  it('loads lawComplexity from summary JSON and enriches fallback metrics via DuckDB without JSON functions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          catalog: [
            {
              law_id: 'L1',
              law_num: '昭和二十二年法律第四十九号',
              law_title: '労働基準法',
              article_count: 100,
            },
          ],
          analytics: {
            totalArticles: 100,
            totalLaws: 1,
            totalLawVersions: 1,
            totalOutboundEdges: 10,
            totalDefinedTerms: 5,
            eraDistribution: [],
            topLawsByArticles: [],
            topLawsByTerms: [],
          },
          lawComplexity: [
            {
              law_id: 'L1',
              law_title: '労働基準法',
              law_num: '昭和二十二年法律第四十九号',
              law_type: '法律',
              year: 1947,
              article_count: 100,
              branch_count: 12,
              branch_rate: 12.0,
              avg_chars: 250,
              max_bracket_depth: 3,
              avg_bracket_depth: 1.2,
              in_weight: 50,
              out_weight: 10,
              internal_edges: 20,
              term_count: 5,
              yomikae_count: 2,
            },
          ],
        }),
      })),
    );

    const loaded = await fetchLawComplexityMetrics();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].branch_rate).toBe(12.0);
    expect(getDuckDbMock).not.toHaveBeenCalled();

    // Test fallback + DuckDB enrichment when lawComplexity is absent
    resetQueryCaches();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          catalog: [
            {
              law_id: 'L1',
              law_num: '昭和二十二年法律第四十九号',
              law_title: '労働基準法',
              article_count: 20,
            },
          ],
          analytics: {
            totalArticles: 20,
            totalLaws: 1,
            totalLawVersions: 1,
            totalOutboundEdges: 4,
            totalDefinedTerms: 2,
            eraDistribution: [],
            topLawsByArticles: [],
            topLawsByTerms: [],
          },
        }),
      })),
    );

    queryMock
      .mockResolvedValueOnce({
        toArray: () => [
          { column_name: 'law_id' },
          { column_name: 'yomikae_rules_json' },
        ],
      })
      .mockResolvedValueOnce({
        toArray: () => [
          {
            law_id: 'L1',
            art_cnt: 20n,
            branch_cnt: 5n,
            avg_chars: 321,
            internal_edges: 8n,
            term_cnt: 3n,
            yomikae_cnt: 2n,
          },
        ],
      });

    const fallback = await fetchLawComplexityMetrics();
    expect(fallback[0].branch_rate).toBeNull();
    expect(fallback[0].year).toBe(1947);

    const enriched = await enrichComplexityMetricsWithDuckDb(fallback);
    const sqlUsed = String(queryMock.mock.calls[1][0]);
    expect(sqlUsed).not.toMatch(/json_extract|from_json/i);
    expect(enriched[0].branch_count).toBe(5);
    expect(enriched[0].branch_rate).toBe(25);
    expect(enriched[0].avg_chars).toBe(321);
    expect(enriched[0].internal_edges).toBe(8);
    expect(enriched[0].term_count).toBe(3);
    expect(enriched[0].yomikae_count).toBe(2);
  });
});
