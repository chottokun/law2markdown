import { describe, expect, it } from 'vitest';
import {
  buildCrossLawEgoElements,
  buildLawGraphElements,
  buildMacroGraphElements,
  extractEraFromLawNum,
  hasIntraLawEdges,
  parseExternalReference,
  parseRefArticleKey,
} from './graphBuilder';
import type { ArticleSummary } from './types';

describe('parseRefArticleKey', () => {
  it('extracts article_num from standard and branch article reference filenames', () => {
    expect(parseRefArticleKey('art_003_第三条')).toBe('3');
    expect(parseRefArticleKey('art_090_第九十条')).toBe('90');
    expect(parseRefArticleKey('art_4_2_第四条の二')).toBe('4_2');
    expect(parseRefArticleKey('art_001_2_第一条の二')).toBe('1_2');
    expect(parseRefArticleKey('../articles/art_012_第十二条.md')).toBe('12');
    expect(parseRefArticleKey('table_001_別表第一')).toBeNull();
    expect(parseRefArticleKey('')).toBeNull();
  });
});

describe('extractEraFromLawNum', () => {
  it('identifies Japanese eras and falls back to その他', () => {
    expect(extractEraFromLawNum('明治二十九年法律第八十九号')).toBe('明治');
    expect(extractEraFromLawNum('大正十一年法律第七十一号')).toBe('大正');
    expect(extractEraFromLawNum('昭和二十二年法律第四十九号')).toBe('昭和');
    expect(extractEraFromLawNum('平成十五年法律第五十七号')).toBe('平成');
    expect(extractEraFromLawNum('令和五年法律第二十五号')).toBe('令和');
    expect(extractEraFromLawNum('不明な法令番号')).toBe('その他');
  });
});

describe('buildLawGraphElements', () => {
  it('builds deduplicated directed edges and computes degree weights', () => {
    const articles: ArticleSummary[] = [
      {
        law_id: 'LAW1',
        article_num: '1',
        hierarchy_path: 'テスト法 > 第一条',
        title: 'テスト法 第一条',
        outbound_references: ['art_002_第二条', 'art_002_第二条', 'art_999_存在しない条'],
        inbound_references: [],
        defined_terms: ['労働者'],
      },
      {
        law_id: 'LAW1',
        article_num: '2',
        hierarchy_path: 'テスト法 > 第二条',
        title: 'テスト法 第二条',
        outbound_references: ['art_001_第一条'],
        inbound_references: ['art_001_第一条', 'art_003_第三条'],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '3',
        hierarchy_path: 'テスト法 > 第三条',
        title: 'テスト法 第三条',
        outbound_references: ['art_002_第二条'],
        inbound_references: [],
        defined_terms: [],
      },
    ];

    const result = buildLawGraphElements(articles);
    expect(result.nodes).toHaveLength(3);
    expect(result.edges).toHaveLength(3);
    expect(result.stats.nodeCount).toBe(3);
    expect(result.stats.edgeCount).toBe(3);
    expect(result.stats.topHub?.article_num).toBe('2');

    const node2 = result.nodes.find((n) => n.data.id === '2');
    expect(node2?.data.inDegree).toBe(2);
    expect(node2?.data.size).toBeGreaterThan(22);
  });

  it('skips empty, whitespace, and duplicate article_num entries safely', () => {
    const articles: ArticleSummary[] = [
      {
        law_id: 'LAW1',
        article_num: '',
        hierarchy_path: 'テスト法 > 目次',
        title: 'テスト法 条文一覧',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '   ',
        hierarchy_path: 'テスト法 > 空白',
        title: '空白',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '1',
        hierarchy_path: 'テスト法 > 第一条',
        title: 'テスト法 第一条',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '1',
        hierarchy_path: 'テスト法 > 第一条（重複）',
        title: 'テスト法 第一条（重複）',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
    ];

    const result = buildLawGraphElements(articles);
    expect(result.nodes.map((n) => n.data.id)).toEqual(['1']);
    expect(result.stats.totalNodeCount).toBe(1);
    expect(result.edges).toHaveLength(0);
  });

  it('filters isolated nodes when hideIsolated is true while keeping totalNodeCount', () => {
    const articles: ArticleSummary[] = [
      {
        law_id: 'LAW1',
        article_num: '1',
        hierarchy_path: 'テスト法 > 第一条',
        title: 'テスト法 第一条',
        outbound_references: ['art_002_第二条'],
        inbound_references: [],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '2',
        hierarchy_path: 'テスト法 > 第二条',
        title: 'テスト法 第二条',
        outbound_references: [],
        inbound_references: ['art_001_第一条'],
        defined_terms: [],
      },
      {
        law_id: 'LAW1',
        article_num: '3',
        hierarchy_path: 'テスト法 > 第三条',
        title: 'テスト法 第三条',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
    ];

    const filtered = buildLawGraphElements(articles, { hideIsolated: true });
    expect(filtered.nodes.map((n) => n.data.id)).toEqual(['1', '2']);
    expect(filtered.stats.nodeCount).toBe(2);
    expect(filtered.stats.totalNodeCount).toBe(3);
  });
});

describe('parseExternalReference', () => {
  it('parses lawId, articleNum, and display label with catalog title lookup', () => {
    const map = new Map([['322AC0000000049', '労働基準法']]);

    expect(parseExternalReference('322AC0000000049#art_32', map)).toEqual({
      raw: '322AC0000000049#art_32',
      lawId: '322AC0000000049',
      articleNum: '32',
      label: '労働基準法 第32条',
    });

    expect(parseExternalReference('322AC0000000049#art_32_2', map)).toEqual({
      raw: '322AC0000000049#art_32_2',
      lawId: '322AC0000000049',
      articleNum: '32_2',
      label: '労働基準法 第32条の2',
    });

    expect(parseExternalReference('322AC0000000049#art_037_第三十七条', map)).toEqual({
      raw: '322AC0000000049#art_037_第三十七条',
      lawId: '322AC0000000049',
      articleNum: '37',
      label: '労働基準法 第37条',
    });

    expect(parseExternalReference('322AC0000000049', map)).toEqual({
      raw: '322AC0000000049',
      lawId: '322AC0000000049',
      articleNum: null,
      label: '労働基準法',
    });

    expect(parseExternalReference('999AC0000000001#art_5', map)).toEqual({
      raw: '999AC0000000001#art_5',
      lawId: '999AC0000000001',
      articleNum: '5',
      label: '999AC0000000001 第5条',
    });
  });
});

describe('buildCrossLawEgoElements', () => {
  it('builds 1-hop intra-law and cross-law inbound/outbound ego graph elements', () => {
    const articles: ArticleSummary[] = [
      {
        law_id: '501M60000000030',
        article_num: '1',
        hierarchy_path: '施行規則 > 第一条',
        title: '施行規則 第一条',
        outbound_references: ['art_002_第二条'],
        inbound_references: [],
        external_references: ['322AC0000000049#art_032_第三十二条'],
        defined_terms: [],
      },
      {
        law_id: '501M60000000030',
        article_num: '2',
        hierarchy_path: '施行規則 > 第二条',
        title: '施行規則 第二条',
        outbound_references: [],
        inbound_references: ['art_001_第一条'],
        external_references: [],
        defined_terms: [],
      },
    ];
    const map = new Map([['322AC0000000049', '労働基準法']]);
    const res = buildCrossLawEgoElements(
      articles[0],
      '501M60000000030',
      '施行規則',
      articles,
      [
        {
          law_id: '502CO0000000010',
          law_title: '関連政令',
          article_num: '5',
          title: '関連政令 第五条',
          matched_ref: '501M60000000030#art_001_第一条',
        },
      ],
      map,
    );

    expect(res.nodes.map((n) => n.data.kind)).toEqual(['focus', 'local', 'ext-out', 'ext-in']);
    expect(res.edges).toHaveLength(3);
    const extOutNode = res.nodes.find((n) => n.data.kind === 'ext-out');
    expect(extOutNode?.data.label).toBe('労働基準法 第32条');
    expect(extOutNode?.data.targetLawId).toBe('322AC0000000049');
    expect(extOutNode?.data.targetArticleNum).toBe('32');
  });
});

describe('buildMacroGraphElements', () => {
  it('filters to focused law neighborhood when focusLawId is supplied', () => {
    const macro = {
      nodes: [
        {
          law_id: 'L1',
          law_title: '基本法',
          law_num: '令和元年法律第1号',
          law_type: '法律',
          article_count: 50,
          in_weight: 10,
          out_weight: 2,
        },
        {
          law_id: 'L2',
          law_title: '施行令',
          law_num: '令和元年政令第1号',
          law_type: '政令',
          article_count: 20,
          in_weight: 0,
          out_weight: 10,
        },
        {
          law_id: 'L3',
          law_title: '別法',
          law_num: '令和二年法律第2号',
          law_type: '法律',
          article_count: 30,
          in_weight: 5,
          out_weight: 0,
        },
      ],
      edges: [{ source: 'L2', target: 'L1', weight: 10 }],
    };

    const focused = buildMacroGraphElements(macro, 'L1');
    expect(focused.nodes.map((n) => n.data.id)).toEqual(['L1', 'L2']);
    expect(focused.edges).toHaveLength(1);

    const overview = buildMacroGraphElements(macro, null);
    expect(overview.nodes).toHaveLength(3);
  });

  it('sorts edges by weight desc before slicing, computes proportional edgeWidth, and derives topHub from rendered nodes', () => {
    const macro = {
      nodes: [
        // Deliberately placed first with LOWER in_weight (and excluded when focusing L2)
        {
          law_id: 'EXCLUDED',
          law_title: '別法',
          law_num: '令和元年法律第9号',
          law_type: '法律',
          article_count: 10,
          in_weight: 999,
          out_weight: 0,
        },
        {
          law_id: 'HUB',
          law_title: 'ハブ法',
          law_num: '令和元年法律第1号',
          law_type: '法律',
          article_count: 50,
          in_weight: 100,
          out_weight: 0,
        },
        {
          law_id: 'SRC',
          law_title: '参照元法',
          law_num: '令和元年政令第1号',
          law_type: '政令',
          article_count: 20,
          in_weight: 2,
          out_weight: 120,
        },
        {
          law_id: 'MINOR',
          law_title: '小規模法',
          law_num: '令和元年省令第1号',
          law_type: '府省令',
          article_count: 10,
          in_weight: 1,
          out_weight: 5,
        },
      ],
      edges: [
        { source: 'MINOR', target: 'SRC', weight: 1 },
        { source: 'SRC', target: 'HUB', weight: 100 },
        { source: 'MINOR', target: 'HUB', weight: 25 },
      ],
    };

    const focused = buildMacroGraphElements(macro, 'SRC');
    // EXCLUDED must not become topHub since it is not among rendered nodes
    expect(focused.stats.topHub).toEqual({
      article_num: 'HUB',
      title: 'ハブ法',
      inDegree: 100,
    });
    expect(focused.edges[0].data.weight).toBe(100);
    expect(focused.edges[0].data.edgeWidth).toBe(6);
    expect(focused.edges[1].data.weight).toBe(25);
    expect(focused.edges[1].data.edgeWidth).toBeCloseTo(1.2 + 0.5 * 4.8, 5);
    expect(focused.edges[2].data.weight).toBe(1);
    expect(focused.edges[2].data.edgeWidth).toBeGreaterThanOrEqual(1.2);
  });

  it('sets topHub to null when no rendered macro node has positive inDegree and keeps top 350 heaviest edges', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({
      law_id: `L${String(i).padStart(2, '0')}`,
      law_title: `法${i}`,
      law_num: '令和元年法律第1号',
      law_type: '法律',
      article_count: 10,
      in_weight: 0,
      out_weight: 0,
    }));
    const edges = [];
    for (let i = 0; i < 20; i++) {
      for (let j = 0; j < 20; j++) {
        if (i === j) continue;
        edges.push({
          source: nodes[i].law_id,
          target: nodes[j].law_id,
          weight: i * 20 + j + 1,
        });
      }
    }
    const res = buildMacroGraphElements({ nodes, edges }, null);
    expect(res.stats.topHub).toBeNull();
    expect(res.edges).toHaveLength(350);
    expect(res.edges[0].data.weight).toBeGreaterThan(res.edges[349].data.weight ?? 0);
  });
});

describe('hasIntraLawEdges & local node kind', () => {
  it('detects whether valid non-self intra-law edges exist and assigns kind=local', () => {
    const noEdges: ArticleSummary[] = [
      {
        law_id: 'L1',
        article_num: '1',
        hierarchy_path: '法 > 第一条',
        title: '第一条',
        outbound_references: ['art_001_第一条', 'art_999_不在'],
        inbound_references: [],
        defined_terms: [],
      },
      {
        law_id: 'L1',
        article_num: '2',
        hierarchy_path: '法 > 第二条',
        title: '第二条',
        outbound_references: [],
        inbound_references: [],
        defined_terms: [],
      },
    ];
    expect(hasIntraLawEdges([])).toBe(false);
    expect(hasIntraLawEdges([noEdges[0]])).toBe(false);
    expect(hasIntraLawEdges(noEdges)).toBe(false);
    expect(buildLawGraphElements(noEdges).nodes.every((n) => n.data.kind === 'local')).toBe(true);

    const withEdge: ArticleSummary[] = [
      { ...noEdges[0], outbound_references: ['art_002_第二条'] },
      noEdges[1],
    ];
    expect(hasIntraLawEdges(withEdge)).toBe(true);
  });
});
