import { describe, expect, it } from 'vitest';
import type { ArticleSummary, MacroGraphData } from './types';
import {
  buildArticleGenome,
  buildLawCascadeLayout,
  buildLawTreemap,
  extractChapterLabel,
  isBranchArticle,
  layoutSquarified,
} from './vizLayouts';

function makeArticle(
  num: string,
  chapter: string,
  overrides: Partial<ArticleSummary> = {},
): ArticleSummary {
  return {
    law_id: 'LAW1',
    article_num: num,
    hierarchy_path: `テスト法 > ${chapter} > 第${num.replace(/_/g, 'の')}条`,
    title: `テスト法 第${num.replace(/_/g, 'の')}条`,
    outbound_references: [],
    inbound_references: [],
    external_references: [],
    defined_terms: [],
    ...overrides,
  };
}

describe('vizLayouts', () => {
  it('detects branch articles and extracts chapter labels', () => {
    expect(isBranchArticle('12')).toBe(false);
    expect(isBranchArticle('12_2')).toBe(true);
    expect(extractChapterLabel('民法 > 第一編　総則 > 第一章　通則 > 第一条')).toBe('第一編　総則');
    expect(extractChapterLabel('日本国憲法 > 第一条')).toBe('本則');
  });

  it('computes non-overlapping Squarified Treemap rectangles covering bounds', () => {
    const rects = layoutSquarified(
      [
        { id: 'a', value: 6 },
        { id: 'b', value: 3 },
        { id: 'c', value: 1 },
      ],
      { x: 0, y: 0, width: 100, height: 100 },
    );
    const totalArea = Array.from(rects.values()).reduce((sum, r) => sum + r.width * r.height, 0);
    expect(totalArea).toBeCloseTo(10000, 3);
    for (const r of rects.values()) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
    }
  });

  it('builds article-level treemap for small laws, chapter-aggregated treemap for >350 articles, and drill-down', () => {
    const small = [
      makeArticle('1', '第一章', { inbound_references: ['art_002', 'art_003'] }),
      makeArticle('2', '第一章', { outbound_references: ['art_001'] }),
      makeArticle('3', '第二章', { defined_terms: ['用語A'] }),
    ];
    const tmSmall = buildLawTreemap(small, 'inbound', 960, 520);
    expect(tmSmall.isChapterAggregated).toBe(false);
    expect(tmSmall.tiles).toHaveLength(3);
    expect(tmSmall.maxMetric).toBe(2);

    const large = Array.from({ length: 360 }, (_, idx) =>
      makeArticle(idx % 10 === 0 ? `${idx + 1}_2` : String(idx + 1), idx < 180 ? '第一章' : '第二章'),
    );
    const tmLarge = buildLawTreemap(large, 'branch', 960, 520);
    expect(tmLarge.isChapterAggregated).toBe(true);
    expect(tmLarge.tiles).toHaveLength(2);
    expect(tmLarge.tiles[0].kind).toBe('chapter');

    const drilled = buildLawTreemap(large, 'branch', 960, 520, '第一章');
    expect(drilled.isChapterAggregated).toBe(false);
    expect(drilled.tiles).toHaveLength(180);
  });

  it('builds Article Genome with forward arcs above axis, backward arcs below, and branch stats', () => {
    const arts = [
      makeArticle('1', '第一章', { outbound_references: ['art_003'] }),
      makeArticle('2_2', '第一章', { outbound_references: ['art_001'] }),
      makeArticle('3', '第二章', { outbound_references: ['art_001'] }),
    ];
    const genome = buildArticleGenome(arts, 960, 500, { focusArticleNum: '2_2' });
    expect(genome.stats.totalArticles).toBe(3);
    expect(genome.stats.branchCount).toBe(1);
    expect(genome.stats.forwardArcCount).toBe(1);
    expect(genome.stats.backwardArcCount).toBe(2);
    expect(genome.bars[1].isBranch).toBe(true);
    expect(genome.chapterSpans).toHaveLength(2);

    const fwdArc = genome.arcs.find((a) => a.direction === 'forward')!;
    const fwdCtrlY = Number(/Q [\d.]+ ([\d.]+)/.exec(fwdArc.path)?.[1]);
    expect(fwdCtrlY).toBeLessThan(genome.axisY);

    const bwdArc = genome.arcs.find((a) => a.direction === 'backward' && a.isFocused)!;
    const bwdCtrlY = Number(/Q [\d.]+ ([\d.]+)/.exec(bwdArc.path)?.[1]);
    expect(bwdCtrlY).toBeGreaterThan(genome.axisY);

    const onlyForward = buildArticleGenome(arts, 960, 500, { directionFilter: 'forward' });
    expect(onlyForward.arcs.every((a) => a.direction === 'forward')).toBe(true);
  });

  it('builds 5-tier Law Cascade flow and falls back to global top when focus law is absent', () => {
    const macro: MacroGraphData = {
      nodes: [
        { law_id: 'C1', law_title: '日本国憲法', law_num: '憲法', law_type: '憲法', article_count: 103, in_weight: 50, out_weight: 0 },
        { law_id: 'L1', law_title: '民法', law_num: '法律', law_type: '法律', article_count: 1050, in_weight: 100, out_weight: 10 },
        { law_id: 'L2', law_title: '商法', law_num: '法律', law_type: '法律', article_count: 850, in_weight: 30, out_weight: 20 },
        { law_id: 'O1', law_title: '民法施行令', law_num: '政令', law_type: '政令', article_count: 50, in_weight: 5, out_weight: 40 },
        { law_id: 'M1', law_title: '民法施行規則', law_num: '省令', law_type: '府省令', article_count: 30, in_weight: 0, out_weight: 25 },
      ],
      edges: [
        { source: 'O1', target: 'L1', weight: 40 },
        { source: 'M1', target: 'O1', weight: 25 },
        { source: 'L2', target: 'L1', weight: 15 },
        { source: 'L1', target: 'C1', weight: 5 },
      ],
    };

    const cascade = buildLawCascadeLayout(macro, 'L1', 960, 520, { includeSameTier: false });
    expect(cascade.tiers).toHaveLength(5);
    expect(cascade.fallbackToGlobal).toBe(false);
    expect(cascade.nodes.find((n) => n.lawId === 'L1')?.isFocus).toBe(true);
    // Same-tier edge L2->L1 excluded when includeSameTier is false
    expect(cascade.links.some((l) => l.isSameTier)).toBe(false);

    const withSameTier = buildLawCascadeLayout(macro, 'L1', 960, 520, { includeSameTier: true });
    expect(withSameTier.links.some((l) => l.isSameTier)).toBe(true);

    const fallback = buildLawCascadeLayout(macro, 'UNKNOWN_LAW', 960, 520);
    expect(fallback.fallbackToGlobal).toBe(true);
    expect(fallback.nodes.length).toBeGreaterThan(0);
  });
});
