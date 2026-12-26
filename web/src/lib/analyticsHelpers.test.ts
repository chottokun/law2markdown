import { describe, expect, it } from 'vitest';
import {
  buildFallbackComplexityMetrics,
  classifyLawTypeFromLawNum,
  computeLawTypeDistribution,
  deduplicateLawCatalog,
  deduplicateLawRanking,
  getBaseLawKey,
  parsePromulgationYearFromLawNum,
} from './analyticsHelpers';
import type { LawCatalogEntry, MacroGraphData } from './types';

describe('getBaseLawKey', () => {
  it('extracts base e-Gov law ID prefix before the effective-date suffix', () => {
    expect(getBaseLawKey('325AC0000000226_20250401_507AC0000000001', '昭和二十五年法律第二百二十六号', '地方税法')).toBe(
      '325AC0000000226',
    );
    expect(getBaseLawKey('321CONSTITUTION', '昭和二十一年憲法', '日本国憲法')).toBe(
      '321CONSTITUTION',
    );
  });
});

describe('deduplicateLawCatalog', () => {
  it('keeps one representative version per law and sorts by article_count descending', () => {
    const catalog: LawCatalogEntry[] = [
      {
        law_id: '325AC0000000226_20260401_999',
        law_num: '昭和二十五年法律第二百二十六号',
        law_title: '地方税法',
        article_count: 1380,
      },
      {
        law_id: '325AC0000000226_20250401_001',
        law_num: '昭和二十五年法律第二百二十六号',
        law_title: '地方税法',
        article_count: 1375,
      },
      {
        law_id: '129AC0000000089_20250401_001',
        law_num: '明治二十九年法律第八十九号',
        law_title: '民法',
        article_count: 1050,
      },
    ];

    const deduped = deduplicateLawCatalog(catalog);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].law_title).toBe('地方税法');
    expect(deduped[0].law_id).toBe('325AC0000000226_20250401_001');
    expect(deduped[1].law_title).toBe('民法');
  });
});

describe('deduplicateLawRanking', () => {
  it('removes duplicate versions of the same law in ranking results', () => {
    const rows = [
      { law_id: 'A_2026', law_title: '金融商品取引法', count: 240 },
      { law_id: 'A_2025', law_title: '金融商品取引法', count: 235 },
      { law_id: 'B_2025', law_title: '電波法施行規則', count: 170 },
      { law_id: 'C_2025', law_title: '会社法', count: 150 },
    ];

    const top = deduplicateLawRanking(rows, 2);
    expect(top.map((r) => r.law_title)).toEqual(['金融商品取引法', '電波法施行規則']);
  });
});

describe('classifyLawTypeFromLawNum & computeLawTypeDistribution', () => {
  it('classifies law_num strings and computes deduplicated distribution', () => {
    expect(classifyLawTypeFromLawNum('昭和二十一年憲法')).toBe('憲法');
    expect(classifyLawTypeFromLawNum('昭和二十二年法律第四十九号')).toBe('法律');
    expect(classifyLawTypeFromLawNum('昭和六十一年政令第九十五号')).toBe('政令');
    expect(classifyLawTypeFromLawNum('昭和二十二年厚生省令第一号')).toBe('府省令');
    expect(classifyLawTypeFromLawNum('令和元年人事院規則一―〇')).toBe('規則');
    expect(classifyLawTypeFromLawNum('その他文書')).toBe('その他');

    const dist = computeLawTypeDistribution([
      {
        law_id: '322AC0000000049_20250401_001',
        law_num: '昭和二十二年法律第四十九号',
        law_title: '労働基準法',
        article_count: 100,
      },
      {
        law_id: '322AC0000000049_20260401_002',
        law_num: '昭和二十二年法律第四十九号',
        law_title: '労働基準法',
        article_count: 101,
      },
      {
        law_id: '361CO0000000095',
        law_num: '昭和六十一年政令第九十五号',
        law_title: '労働者派遣法施行令',
        article_count: 10,
      },
    ]);
    const map = new Map(dist.map((d) => [d.lawType, d.count]));
    expect(map.get('法律')).toBe(1);
    expect(map.get('政令')).toBe(1);
  });
});

describe('parsePromulgationYearFromLawNum & buildFallbackComplexityMetrics', () => {
  it('parses Japanese era years including 元年 and numeric digits', () => {
    expect(parsePromulgationYearFromLawNum('明治二十九年法律第八十九号')).toBe(1896);
    expect(parsePromulgationYearFromLawNum('大正十一年法律第一号')).toBe(1922);
    expect(parsePromulgationYearFromLawNum('昭和二十一年憲法')).toBe(1946);
    expect(parsePromulgationYearFromLawNum('平成十七年法律第八十六号')).toBe(2005);
    expect(parsePromulgationYearFromLawNum('令和元年法律第一号')).toBe(2019);
    expect(parsePromulgationYearFromLawNum('令和6年政令第10号')).toBe(2024);
    expect(parsePromulgationYearFromLawNum('不明な形式')).toBeNull();
  });

  it('builds fallback metrics with macro weights and null Parquet-only fields', () => {
    const catalog: LawCatalogEntry[] = [
      {
        law_id: '129AC0000000089_20250401',
        law_num: '明治二十九年法律第八十九号',
        law_title: '民法',
        article_count: 1050,
      },
      {
        law_id: '501M60000000001',
        law_num: '令和元年総務省令第一号',
        law_title: 'サンプル省令',
        article_count: 20,
      },
    ];
    const macro: MacroGraphData = {
      nodes: [
        {
          law_id: '129AC0000000089_20250401',
          law_title: '民法',
          law_num: '明治二十九年法律第八十九号',
          law_type: '法律',
          article_count: 1050,
          in_weight: 500,
          out_weight: 10,
        },
      ],
      edges: [],
    };
    const metrics = buildFallbackComplexityMetrics(catalog, macro, 10);
    expect(metrics).toHaveLength(2);
    expect(metrics[0]).toMatchObject({
      law_title: '民法',
      law_type: '法律',
      year: 1896,
      in_weight: 500,
      out_weight: 10,
      branch_rate: null,
      avg_chars: null,
    });
    expect(metrics[1]).toMatchObject({
      law_title: 'サンプル省令',
      law_type: '府省令',
      year: 2019,
      in_weight: 0,
    });
  });
});
