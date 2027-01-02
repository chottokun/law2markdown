import { describe, expect, it } from 'vitest';
import type { ArticleSummary, MacroGraphData } from './types';
import {
  buildArticleGenome,
  buildArticleGenomeBase,
  buildLawCascadeLayout,
  buildLawTreemap,
  extractChapterLabel,
  isBranchArticle,
  layoutSquarified,
  projectGenomeArcs,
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

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  eps = 1e-6,
): boolean {
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

describe('vizLayouts', () => {
  it('detects branch articles and extracts chapter labels', () => {
    expect(isBranchArticle('12')).toBe(false);
    expect(isBranchArticle('12_2')).toBe(true);
    expect(extractChapterLabel('民法 > 第一編　総則 > 第一章　通則 > 第一条')).toBe('第一編　総則');
    expect(extractChapterLabel('日本国憲法 > 第一条')).toBe('本則');
  });

  it('computes non-overlapping Squarified Treemap rectangles covering bounds across edge cases', () => {
    const bounds = { x: 10, y: 20, width: 100, height: 100 };
    const rects = layoutSquarified(
      [
        { id: 'a', value: 6 },
        { id: 'b', value: 3 },
        { id: 'c', value: 1 },
        { id: 'zero', value: 0 },
        { id: 'neg', value: -5 },
        { id: 'nan', value: Number.NaN },
        { id: 'inf', value: Number.POSITIVE_INFINITY },
      ],
      bounds,
    );
    expect(rects.size).toBe(3);
    const list = Array.from(rects.values());
    const totalArea = list.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(totalArea).toBeCloseTo(10000, 3);
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      expect(r.x).toBeGreaterThanOrEqual(bounds.x - 1e-9);
      expect(r.y).toBeGreaterThanOrEqual(bounds.y - 1e-9);
      expect(r.x + r.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-9);
      expect(r.y + r.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-9);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
      for (let j = i + 1; j < list.length; j++) {
        expect(rectsOverlap(r, list[j])).toBe(false);
      }
    }

    // Empty / invalid bounds
    expect(layoutSquarified([], bounds).size).toBe(0);
    expect(layoutSquarified([{ id: 'a', value: 1 }], { x: 0, y: 0, width: 0, height: 10 }).size).toBe(0);
    expect(layoutSquarified([{ id: 'a', value: 1 }], { x: 0, y: 0, width: Number.NaN, height: 10 }).size).toBe(0);

    // Single item
    const single = layoutSquarified([{ id: 'only', value: 42 }], bounds);
    expect(single.get('only')).toEqual(bounds);

    // Heavily skewed + 500 items remain bounded and non-overlapping
    const many = Array.from({ length: 500 }, (_, i) => ({
      id: `item-${i}`,
      value: i === 0 ? 1000 : 1,
    }));
    const manyRects = layoutSquarified(many, { x: 0, y: 0, width: 960, height: 520 });
    expect(manyRects.size).toBe(500);
    const manyArea = Array.from(manyRects.values()).reduce((s, r) => s + r.width * r.height, 0);
    expect(manyArea).toBeCloseTo(960 * 520, 2);
    for (const r of manyRects.values()) {
      expect(r.x + r.width).toBeLessThanOrEqual(960 + 1e-6);
      expect(r.y + r.height).toBeLessThanOrEqual(520 + 1e-6);
    }
  });

  it('handles treemap empty input, zero metrics, duplicate/empty article_nums, branch labels, and all 5 metrics', () => {
    const empty = buildLawTreemap([], 'inbound', 960, 520);
    expect(empty.tiles).toHaveLength(0);
    expect(empty.maxMetric).toBe(0);

    expect(buildLawTreemap([makeArticle('1', '第一章')], 'inbound', 0, 520).tiles).toHaveLength(0);

    const zeroAndDupes = [
      makeArticle('', '第一章'),
      makeArticle('   ', '第一章'),
      makeArticle('1', '第一章'),
      makeArticle('1', '第一章'),
      makeArticle('12_2', '第一章'),
    ];
    const zeroTm = buildLawTreemap(zeroAndDupes, 'inbound', 960, 520);
    expect(zeroTm.tiles).toHaveLength(2);
    expect(zeroTm.maxMetric).toBe(0);
    expect(zeroTm.tiles.find((t) => t.id === '12_2')?.label).toBe('第12条の2');
    expect(zeroTm.chapters[0].headerHeight).toBe(16);

    // Unknown chapterFilter falls back to full view cleanly
    const unknownFilter = buildLawTreemap(zeroAndDupes, 'branch', 960, 520, '存在しない章');
    expect(unknownFilter.isChapterAggregated).toBe(false);
    expect(unknownFilter.tiles).toHaveLength(2);
    expect(unknownFilter.maxMetric).toBe(1);

    const rich = [
      makeArticle('1', '第一章', {
        inbound_references: ['art_002', 'art_003'],
        outbound_references: ['art_002'],
        external_references: ['EXT#art_1'],
        defined_terms: ['用語A', '用語B'],
      }),
      makeArticle('2', '第一章'),
    ];
    expect(buildLawTreemap(rich, 'inbound', 960, 520).maxMetric).toBe(2);
    expect(buildLawTreemap(rich, 'outbound', 960, 520).maxMetric).toBe(1);
    expect(buildLawTreemap(rich, 'external', 960, 520).maxMetric).toBe(1);
    expect(buildLawTreemap(rich, 'terms', 960, 520).maxMetric).toBe(2);
    expect(buildLawTreemap(rich, 'branch', 960, 520).maxMetric).toBe(0);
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
    expect(tmLarge.chapters[0].headerHeight).toBe(0);
    expect(tmLarge.tiles[0].metricValue).toBe(10);

    const drilled = buildLawTreemap(large, 'branch', 960, 520, '第一章');
    expect(drilled.isChapterAggregated).toBe(false);
    expect(drilled.tiles).toHaveLength(180);
    expect(drilled.chapters[0].headerHeight).toBe(0);
  });

  it('builds Article Genome with forward arcs above axis, backward arcs below, midpoint spans, and 2-stage projection parity', () => {
    const empty = buildArticleGenome([], 960, 500);
    expect(empty.bars).toHaveLength(0);
    expect(empty.arcs).toHaveLength(0);

    const single = buildArticleGenome([makeArticle('1', '第一章')], 960, 500);
    expect(single.chapterSpans).toEqual([{ label: '第一章', startX: 28, endX: 932 }]);

    const arts = [
      makeArticle('1', '第一章', { outbound_references: ['art_003'] }),
      makeArticle('2_2', '第一章', { outbound_references: ['art_001'] }),
      makeArticle('2_2', '第一章', { outbound_references: ['art_001'] }), // duplicate ignored
      makeArticle('3', '第二章', { outbound_references: ['art_001'] }),
    ];
    const genome = buildArticleGenome(arts, 960, 500, { focusArticleNum: '2_2' });
    expect(genome.stats.totalArticles).toBe(3);
    expect(genome.stats.branchCount).toBe(1);
    expect(genome.stats.forwardArcCount).toBe(1);
    expect(genome.stats.backwardArcCount).toBe(2);
    expect(genome.bars[1].isBranch).toBe(true);
    // Computed inDegree works even when inbound_references array is empty
    expect(genome.bars[0].inDegree).toBe(2);
    expect(genome.bars[2].inDegree).toBe(1);

    // Chapter spans join cleanly at the midpoint between adjacent bars
    expect(genome.chapterSpans).toHaveLength(2);
    const expectedMid = (genome.bars[1].x + genome.bars[2].x) / 2;
    expect(genome.chapterSpans[0].startX).toBe(28);
    expect(genome.chapterSpans[0].endX).toBeCloseTo(expectedMid, 6);
    expect(genome.chapterSpans[1].startX).toBeCloseTo(expectedMid, 6);
    expect(genome.chapterSpans[1].endX).toBe(932);

    const fwdArc = genome.arcs.find((a) => a.direction === 'forward')!;
    const fwdCtrlY = Number(/Q [\d.]+ ([\d.]+)/.exec(fwdArc.path)?.[1]);
    expect(fwdCtrlY).toBeLessThan(genome.axisY);

    const bwdArc = genome.arcs.find((a) => a.direction === 'backward' && a.isFocused)!;
    const bwdCtrlY = Number(/Q [\d.]+ ([\d.]+)/.exec(bwdArc.path)?.[1]);
    expect(bwdCtrlY).toBeGreaterThan(genome.axisY);

    const onlyForward = buildArticleGenome(arts, 960, 500, { directionFilter: 'forward' });
    expect(onlyForward.arcs.every((a) => a.direction === 'forward')).toBe(true);

    // 2-stage projection matches buildArticleGenome and preserves all focused arcs even when maxBackgroundArcs=0
    const base = buildArticleGenomeBase(arts, 960, 500);
    const projected = projectGenomeArcs(base, '2_2', 0);
    expect(projected).toHaveLength(1);
    expect(projected[0].sourceNum).toBe('2_2');
    expect(projected[0].isFocused).toBe(true);
    expect(projectGenomeArcs(base, '2_2')).toEqual(genome.arcs);

    // Bar kind priority: branch > external > defined > hub > normal
    const kindArts = [
      makeArticle('1_2', '第一章', { external_references: ['X'], defined_terms: ['T'], inbound_references: ['art_002', 'art_003', 'art_004'] }),
      makeArticle('2', '第一章', { external_references: ['X'], defined_terms: ['T'], inbound_references: ['art_001', 'art_003', 'art_004'] }),
      makeArticle('3', '第一章', { defined_terms: ['T'], inbound_references: ['art_001', 'art_002', 'art_004'] }),
      makeArticle('4', '第一章', { inbound_references: ['art_001', 'art_002', 'art_003'] }),
      makeArticle('5', '第一章'),
    ];
    const kindBase = buildArticleGenomeBase(kindArts, 960, 500);
    expect(kindBase.bars.map((b) => b.kind)).toEqual([
      'branch',
      'external',
      'defined',
      'hub',
      'normal',
    ]);
  });

  it('builds 5-tier Law Cascade flow, avoids orphaned same-tier neighbors, loops rightmost tier inward, and clamps small heights', () => {
    const empty = buildLawCascadeLayout({ nodes: [], edges: [] }, null, 960, 520);
    expect(empty.nodes).toHaveLength(0);
    expect(empty.hiddenSameTierCount).toBe(0);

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
    // Same-tier edge L2->L1 excluded AND L2 is NOT placed as an orphan node
    expect(cascade.links.some((l) => l.isSameTier)).toBe(false);
    expect(cascade.nodes.some((n) => n.lawId === 'L2')).toBe(false);
    expect(cascade.hiddenSameTierCount).toBe(1);

    // Base-law key resolution works for versioned law_id
    const versioned = buildLawCascadeLayout(macro, 'L1_20260401', 960, 520);
    expect(versioned.fallbackToGlobal).toBe(false);
    expect(versioned.focusedLawId).toBe('L1');

    const withSameTier = buildLawCascadeLayout(macro, 'L1', 960, 520, { includeSameTier: true });
    expect(withSameTier.links.some((l) => l.isSameTier)).toBe(true);
    expect(withSameTier.nodes.some((n) => n.lawId === 'L2')).toBe(true);
    expect(withSameTier.hiddenSameTierCount).toBe(0);

    const fallback = buildLawCascadeLayout(macro, 'UNKNOWN_LAW', 960, 520);
    expect(fallback.fallbackToGlobal).toBe(true);
    expect(fallback.nodes.length).toBeGreaterThan(0);

    // Rightmost tier (規則) same-tier loop draws to the LEFT (inside viewport)
    const ruleMacro: MacroGraphData = {
      nodes: [
        { law_id: 'R1', law_title: '規則1', law_num: '規則', law_type: '規則', article_count: 10, in_weight: 5, out_weight: 5 },
        { law_id: 'R2', law_title: '規則2', law_num: '規則', law_type: '規則', article_count: 10, in_weight: 5, out_weight: 5 },
      ],
      edges: [{ source: 'R1', target: 'R2', weight: 10 }],
    };
    const ruleCascade = buildLawCascadeLayout(ruleMacro, 'R1', 960, 520, { includeSameTier: true });
    const r1Node = ruleCascade.nodes.find((n) => n.lawId === 'R1')!;
    const rLoop = ruleCascade.links[0];
    const startX = Number(/^M ([\d.]+)/.exec(rLoop.path)?.[1]);
    const ctrlX = Number(/C ([\d.]+)/.exec(rLoop.path)?.[1]);
    expect(startX).toBeCloseTo(r1Node.x, 1);
    expect(ctrlX).toBeLessThan(r1Node.x);

    // MAX_PER_TIER cap & small height vertical clamping
    const crowdedMacro: MacroGraphData = {
      nodes: Array.from({ length: 15 }, (_, i) => ({
        law_id: `L${i}`,
        law_title: `法律${i}`,
        law_num: '法律',
        law_type: '法律',
        article_count: 10,
        in_weight: 100 - i,
        out_weight: 10,
      })),
      edges: [],
    };
    const crowded = buildLawCascadeLayout(crowdedMacro, null, 960, 220);
    expect(crowded.nodes).toHaveLength(10);
    for (const n of crowded.nodes) {
      expect(n.y).toBeGreaterThanOrEqual(48 - 1e-6);
      expect(n.y + n.height).toBeLessThanOrEqual(220 - 22 + 1e-6);
    }
  });
});
