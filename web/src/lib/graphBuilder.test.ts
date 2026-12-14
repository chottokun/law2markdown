import { describe, expect, it } from 'vitest';
import {
  buildLawGraphElements,
  extractEraFromLawNum,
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
