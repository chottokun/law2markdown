import { getBaseLawKey } from './analyticsHelpers';
import { parseRefArticleKey } from './graphBuilder';
import type { ArticleSummary, MacroGraphData, MacroGraphNode } from './types';
import { CASCADE_TIER_DEFINITIONS, formatShortArticleLabel } from './vizTheme';

export type TreemapMetric = 'inbound' | 'outbound' | 'external' | 'terms' | 'branch';
export type GenomeDirectionFilter = 'both' | 'forward' | 'backward';

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TreemapChapterFrame extends LayoutRect {
  label: string;
  articleCount: number;
  metricSum: number;
  headerHeight: number;
}

export interface TreemapTile extends LayoutRect {
  id: string;
  kind: 'article' | 'chapter';
  label: string;
  title: string;
  chapter: string;
  articleNum: string | null;
  articleCount: number;
  branchCount: number;
  metricValue: number;
  density: number;
  isBranch: boolean;
}

export interface LawTreemapResult {
  chapters: TreemapChapterFrame[];
  tiles: TreemapTile[];
  maxMetric: number;
  chapterNames: string[];
  isChapterAggregated: boolean;
  stats: {
    articleCount: number;
    chapterCount: number;
    metricTotal: number;
  };
}

export interface GenomeBar {
  index: number;
  articleNum: string;
  title: string;
  chapter: string;
  x: number;
  width: number;
  height: number;
  kind: 'branch' | 'hub' | 'external' | 'defined' | 'normal';
  inDegree: number;
  outDegree: number;
  externalCount: number;
  definedTermCount: number;
  isBranch: boolean;
}

export interface GenomeArc {
  id: string;
  sourceNum: string;
  targetNum: string;
  direction: 'forward' | 'backward';
  path: string;
  isFocused: boolean;
  spanRatio: number;
}

export interface GenomeCandidateArc {
  id: string;
  sourceNum: string;
  targetNum: string;
  direction: 'forward' | 'backward';
  path: string;
  spanRatio: number;
}

export interface GenomeChapterSpan {
  label: string;
  startX: number;
  endX: number;
}

export interface ArticleGenomeBase {
  axisY: number;
  bars: GenomeBar[];
  candidateArcs: GenomeCandidateArc[];
  chapterSpans: GenomeChapterSpan[];
  chapterNames: string[];
  stats: {
    totalArticles: number;
    branchCount: number;
    branchRate: number;
    forwardArcCount: number;
    backwardArcCount: number;
  };
}

export interface ArticleGenomeResult {
  axisY: number;
  bars: GenomeBar[];
  arcs: GenomeArc[];
  chapterSpans: GenomeChapterSpan[];
  chapterNames: string[];
  stats: {
    totalArticles: number;
    branchCount: number;
    branchRate: number;
    forwardArcCount: number;
    backwardArcCount: number;
  };
}

export interface CascadeTierSpec {
  tier: number;
  label: string;
  color: string;
  x: number;
  width: number;
}

export interface CascadeNode {
  lawId: string;
  lawTitle: string;
  lawNum: string;
  lawType: string;
  tier: number;
  color: string;
  articleCount: number;
  inWeight: number;
  outWeight: number;
  isFocus: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CascadeLink {
  id: string;
  sourceId: string;
  targetId: string;
  sourceTitle: string;
  targetTitle: string;
  weight: number;
  path: string;
  strokeWidth: number;
  color: string;
  isSameTier: boolean;
  isFocusEdge: boolean;
}

export interface LawCascadeResult {
  tiers: CascadeTierSpec[];
  nodes: CascadeNode[];
  links: CascadeLink[];
  focusedLawId: string | null;
  fallbackToGlobal: boolean;
  hiddenSameTierCount: number;
  stats: {
    nodeCount: number;
    linkCount: number;
    totalWeight: number;
  };
}

/**
 * 条番号文字列が枝番条文（例: `12_2` = 第十二条の二）かを判定する。
 */
export function isBranchArticle(articleNum: string): boolean {
  return articleNum.includes('_');
}

/**
 * hierarchy_path（例: `民法 > 第一編　総則 > 第一章　通則 > 第一条`）から
 * 大分類（編・章）ラベルを抽出する。
 */
export function extractChapterLabel(hierarchyPath: string): string {
  const parts = hierarchyPath
    .split(' > ')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 2 ? parts[1] : '本則';
}

function deduplicateArticles(articles: ArticleSummary[]): ArticleSummary[] {
  const seen = new Set<string>();
  const unique: ArticleSummary[] = [];
  for (const art of articles) {
    const id = art.article_num.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id === art.article_num ? art : { ...art, article_num: id });
  }
  return unique;
}

function getArticleMetricValue(art: ArticleSummary, metric: TreemapMetric): number {
  switch (metric) {
    case 'inbound':
      return art.inbound_references.length;
    case 'outbound':
      return art.outbound_references.length;
    case 'external':
      return art.external_references?.length ?? 0;
    case 'terms':
      return art.defined_terms.length;
    case 'branch':
      return isBranchArticle(art.article_num) ? 1 : 0;
  }
}

interface WeightedItem {
  id: string;
  value: number;
}

function worstAspectRatioFromStats(
  sum: number,
  max: number,
  min: number,
  sideLength: number,
): number {
  if (sum <= 0 || min <= 0 || max <= 0 || sideLength <= 0 || !Number.isFinite(min)) {
    return Number.POSITIVE_INFINITY;
  }
  const s2 = sum * sum;
  const w2 = sideLength * sideLength;
  return Math.max((w2 * max) / s2, s2 / (w2 * min));
}

/**
 * Bruls–Huizing–van Wijk の Squarified Treemap アルゴリズムで矩形を割り当てる。
 */
export function layoutSquarified(
  items: WeightedItem[],
  bounds: LayoutRect,
): Map<string, LayoutRect> {
  const out = new Map<string, LayoutRect>();
  if (
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return out;
  }

  const valid = items
    .filter((i) => Number.isFinite(i.value) && i.value > 0)
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  if (valid.length === 0) {
    return out;
  }

  let totalValue = 0;
  for (const item of valid) {
    totalValue += item.value;
  }
  if (totalValue <= 0) {
    return out;
  }

  const totalArea = bounds.width * bounds.height;
  const scale = totalArea / totalValue;
  const scaled = valid.map((item) => ({ id: item.id, area: item.value * scale }));

  let currX = bounds.x;
  let currY = bounds.y;
  let currW = bounds.width;
  let currH = bounds.height;

  let row: { id: string; area: number }[] = [];
  let rowSum = 0;
  let rowMax = 0;
  let rowMin = Number.POSITIVE_INFINITY;

  const commitRow = (entries: { id: string; area: number }[], areaSum: number, isLastRow: boolean) => {
    if (entries.length === 0) return;
    if (currW >= currH) {
      const stripW = isLastRow ? currW : currH > 0 ? Math.min(currW, areaSum / currH) : 0;
      let y = currY;
      const limitY = currY + currH;
      for (let i = 0; i < entries.length; i++) {
        const isLastEntry = i === entries.length - 1;
        const h = isLastEntry
          ? Math.max(0, limitY - y)
          : stripW > 0
            ? Math.max(0, Math.min(limitY - y, entries[i].area / stripW))
            : 0;
        out.set(entries[i].id, { x: currX, y, width: stripW, height: h });
        y += h;
      }
      currX += stripW;
      currW = Math.max(0, bounds.x + bounds.width - currX);
    } else {
      const stripH = isLastRow ? currH : currW > 0 ? Math.min(currH, areaSum / currW) : 0;
      let x = currX;
      const limitX = currX + currW;
      for (let i = 0; i < entries.length; i++) {
        const isLastEntry = i === entries.length - 1;
        const w = isLastEntry
          ? Math.max(0, limitX - x)
          : stripH > 0
            ? Math.max(0, Math.min(limitX - x, entries[i].area / stripH))
            : 0;
        out.set(entries[i].id, { x, y: currY, width: w, height: stripH });
        x += w;
      }
      currY += stripH;
      currH = Math.max(0, bounds.y + bounds.height - currY);
    }
  };

  for (const item of scaled) {
    const shortSide = Math.min(currW, currH);
    if (row.length === 0) {
      row.push(item);
      rowSum = item.area;
      rowMax = item.area;
      rowMin = item.area;
      continue;
    }

    const currWorst = worstAspectRatioFromStats(rowSum, rowMax, rowMin, shortSide);
    const nextSum = rowSum + item.area;
    const nextMax = item.area > rowMax ? item.area : rowMax;
    const nextMin = item.area < rowMin ? item.area : rowMin;
    const nextWorst = worstAspectRatioFromStats(nextSum, nextMax, nextMin, shortSide);

    if (nextWorst <= currWorst) {
      row.push(item);
      rowSum = nextSum;
      rowMax = nextMax;
      rowMin = nextMin;
    } else {
      commitRow(row, rowSum, false);
      row = [item];
      rowSum = item.area;
      rowMax = item.area;
      rowMin = item.area;
    }
  }
  commitRow(row, rowSum, true);
  return out;
}

/**
 * 編・章・条のヒートマップ付き Treemap レイアウトを構築する。
 * 条文数が 350 条を超える大規模法令では、全体表示時に章単位タイルへ集約し、クリックで章内へドリルダウンする。
 */
export function buildLawTreemap(
  articles: ArticleSummary[],
  metric: TreemapMetric,
  width: number,
  height: number,
  chapterFilter: string | null = null,
): LawTreemapResult {
  const uniqueArticles = deduplicateArticles(articles);
  if (width <= 0 || height <= 0 || uniqueArticles.length === 0) {
    return {
      chapters: [],
      tiles: [],
      maxMetric: 0,
      chapterNames: [],
      isChapterAggregated: false,
      stats: {
        articleCount: 0,
        chapterCount: 0,
        metricTotal: 0,
      },
    };
  }

  const byChapter = new Map<string, ArticleSummary[]>();
  const chapterNames: string[] = [];
  for (const art of uniqueArticles) {
    const ch = extractChapterLabel(art.hierarchy_path);
    let list = byChapter.get(ch);
    if (!list) {
      list = [];
      byChapter.set(ch, list);
      chapterNames.push(ch);
    }
    list.push(art);
  }

  const rootRect: LayoutRect = {
    x: 4,
    y: 4,
    width: Math.max(0, width - 8),
    height: Math.max(0, height - 8),
  };

  if (chapterFilter && byChapter.has(chapterFilter)) {
    const targetArticles = byChapter.get(chapterFilter)!;
    const rects = layoutSquarified(
      targetArticles.map((a) => ({ id: a.article_num, value: 1 })),
      rootRect,
    );
    let maxMetric = 0;
    let metricTotal = 0;
    const tiles: TreemapTile[] = targetArticles.map((art) => {
      const r = rects.get(art.article_num) ?? { x: 0, y: 0, width: 0, height: 0 };
      const val = getArticleMetricValue(art, metric);
      metricTotal += val;
      if (val > maxMetric) maxMetric = val;
      return {
        id: art.article_num,
        kind: 'article',
        label: formatShortArticleLabel(art.article_num),
        title: art.title,
        chapter: chapterFilter,
        articleNum: art.article_num,
        articleCount: 1,
        branchCount: isBranchArticle(art.article_num) ? 1 : 0,
        metricValue: val,
        density: val,
        isBranch: isBranchArticle(art.article_num),
        ...r,
      };
    });
    return {
      chapters: [
        {
          ...rootRect,
          label: chapterFilter,
          articleCount: targetArticles.length,
          metricSum: metricTotal,
          headerHeight: 0,
        },
      ],
      tiles,
      maxMetric,
      chapterNames,
      isChapterAggregated: false,
      stats: {
        articleCount: targetArticles.length,
        chapterCount: 1,
        metricTotal,
      },
    };
  }

  const chapterRects = layoutSquarified(
    chapterNames.map((ch) => ({ id: ch, value: byChapter.get(ch)!.length })),
    rootRect,
  );

  const isChapterAggregated = uniqueArticles.length > 350;
  const chapters: TreemapChapterFrame[] = [];
  const tiles: TreemapTile[] = [];
  let maxMetric = 0;
  let metricTotal = 0;

  for (const ch of chapterNames) {
    const list = byChapter.get(ch)!;
    const cr = chapterRects.get(ch) ?? { x: 0, y: 0, width: 0, height: 0 };
    const chMetricSum = list.reduce((acc, a) => acc + getArticleMetricValue(a, metric), 0);
    const chBranchCount = list.filter((a) => isBranchArticle(a.article_num)).length;
    metricTotal += chMetricSum;

    const headerHeight = !isChapterAggregated && cr.height >= 42 && cr.width >= 68 ? 16 : 0;

    chapters.push({
      ...cr,
      label: ch,
      articleCount: list.length,
      metricSum: chMetricSum,
      headerHeight,
    });

    if (isChapterAggregated) {
      const displayValue =
        metric === 'branch'
          ? Math.round((chBranchCount / Math.max(1, list.length)) * 1000) / 10
          : chMetricSum;
      const density = chMetricSum / Math.max(1, list.length);
      if (displayValue > maxMetric) maxMetric = displayValue;
      tiles.push({
        id: `ch:${ch}`,
        kind: 'chapter',
        label: ch,
        title: `${ch}（${list.length}条 / 枝番 ${chBranchCount}条）`,
        chapter: ch,
        articleNum: null,
        articleCount: list.length,
        branchCount: chBranchCount,
        metricValue: displayValue,
        density,
        isBranch: false,
        x: cr.x + 1.5,
        y: cr.y + 1.5,
        width: Math.max(0, cr.width - 3),
        height: Math.max(0, cr.height - 3),
      });
    } else {
      const pad = 2;
      const innerRect: LayoutRect = {
        x: cr.x + pad,
        y: cr.y + headerHeight + pad,
        width: Math.max(0, cr.width - pad * 2),
        height: Math.max(0, cr.height - headerHeight - pad * 2),
      };
      const artRects = layoutSquarified(
        list.map((a) => ({ id: a.article_num, value: 1 })),
        innerRect,
      );
      for (const art of list) {
        const ar = artRects.get(art.article_num) ?? { x: 0, y: 0, width: 0, height: 0 };
        const val = getArticleMetricValue(art, metric);
        if (val > maxMetric) maxMetric = val;
        tiles.push({
          id: art.article_num,
          kind: 'article',
          label: formatShortArticleLabel(art.article_num),
          title: art.title,
          chapter: ch,
          articleNum: art.article_num,
          articleCount: 1,
          branchCount: isBranchArticle(art.article_num) ? 1 : 0,
          metricValue: val,
          density: val,
          isBranch: isBranchArticle(art.article_num),
          ...ar,
        });
      }
    }
  }

  return {
    chapters,
    tiles,
    maxMetric,
    chapterNames,
    isChapterAggregated,
    stats: {
      articleCount: uniqueArticles.length,
      chapterCount: chapterNames.length,
      metricTotal,
    },
  };
}

/**
 * 条文ゲノムの静的ベース（バー・章スパン・候補アーチの SVG パス）を構築する。
 * ホバー／フォーカス時に再計算不要にするため `projectGenomeArcs` と 2 段階に分離している。
 */
export function buildArticleGenomeBase(
  articles: ArticleSummary[],
  width: number,
  height: number,
  options: {
    chapterFilter?: string | null;
    directionFilter?: GenomeDirectionFilter;
  } = {},
): ArticleGenomeBase {
  const uniqueArticles = deduplicateArticles(articles);
  const chapterNames: string[] = [];
  const seenChapters = new Set<string>();
  for (const art of uniqueArticles) {
    const ch = extractChapterLabel(art.hierarchy_path);
    if (!seenChapters.has(ch)) {
      seenChapters.add(ch);
      chapterNames.push(ch);
    }
  }

  const chapterFilter = options.chapterFilter ?? null;
  const isChapterFiltered = Boolean(chapterFilter && seenChapters.has(chapterFilter));
  const filtered = isChapterFiltered
    ? uniqueArticles.filter((a) => extractChapterLabel(a.hierarchy_path) === chapterFilter)
    : uniqueArticles;

  const axisY = Math.round(height * 0.52);
  if (filtered.length === 0) {
    return {
      axisY,
      bars: [],
      candidateArcs: [],
      chapterSpans: [],
      chapterNames,
      stats: {
        totalArticles: 0,
        branchCount: 0,
        branchRate: 0,
        forwardArcCount: 0,
        backwardArcCount: 0,
      },
    };
  }

  const padX = 28;
  const usableW = Math.max(80, width - padX * 2);
  const n = filtered.length;
  const barW = Math.max(1.5, Math.min(12, (usableW / Math.max(1, n)) * 0.72));
  const indexByNum = new Map<string, number>();
  filtered.forEach((art, idx) => {
    indexByNum.set(art.article_num, idx);
  });

  const computedInDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const art of filtered) {
    computedInDeg.set(art.article_num, 0);
    outDeg.set(art.article_num, 0);
  }

  const rawArcs: {
    id: string;
    sourceNum: string;
    targetNum: string;
    sourceIdx: number;
    targetIdx: number;
    direction: 'forward' | 'backward';
    spanRatio: number;
  }[] = [];
  const seenEdge = new Set<string>();
  let forwardArcCount = 0;
  let backwardArcCount = 0;

  filtered.forEach((art, sIdx) => {
    for (const ref of art.outbound_references) {
      const targetNum = parseRefArticleKey(ref);
      if (!targetNum || targetNum === art.article_num) continue;
      const tIdx = indexByNum.get(targetNum);
      if (tIdx === undefined) continue;
      const edgeId = `${art.article_num}->${targetNum}`;
      if (seenEdge.has(edgeId)) continue;
      seenEdge.add(edgeId);

      const direction: 'forward' | 'backward' = tIdx > sIdx ? 'forward' : 'backward';
      if (direction === 'forward') forwardArcCount += 1;
      else backwardArcCount += 1;

      outDeg.set(art.article_num, (outDeg.get(art.article_num) ?? 0) + 1);
      computedInDeg.set(targetNum, (computedInDeg.get(targetNum) ?? 0) + 1);
      const spanRatio = Math.abs(tIdx - sIdx) / Math.max(1, n - 1);
      rawArcs.push({
        id: edgeId,
        sourceNum: art.article_num,
        targetNum,
        sourceIdx: sIdx,
        targetIdx: tIdx,
        direction,
        spanRatio,
      });
    }
  });

  const xForIndex = (idx: number): number =>
    n === 1 ? width / 2 : padX + (idx / (n - 1)) * usableW;

  let branchCount = 0;
  const bars: GenomeBar[] = [];
  const chapterSpans: GenomeChapterSpan[] = [];
  let prevChapter = '';
  let spanStartX = padX;
  let prevX = padX;

  filtered.forEach((art, idx) => {
    const ch = extractChapterLabel(art.hierarchy_path);
    const x = xForIndex(idx);
    if (idx === 0) {
      prevChapter = ch;
      spanStartX = padX;
    } else if (ch !== prevChapter) {
      const midX = (prevX + x) / 2;
      chapterSpans.push({ label: prevChapter, startX: spanStartX, endX: midX });
      prevChapter = ch;
      spanStartX = midX;
    }
    prevX = x;

    const branch = isBranchArticle(art.article_num);
    if (branch) branchCount += 1;
    const computedIn = computedInDeg.get(art.article_num) ?? 0;
    const inCount = isChapterFiltered
      ? computedIn
      : Math.max(computedIn, art.inbound_references.length);
    const outCount = outDeg.get(art.article_num) ?? 0;
    const extCount = art.external_references?.length ?? 0;
    const defCount = art.defined_terms.length;

    const kind: GenomeBar['kind'] = branch
      ? 'branch'
      : extCount > 0
        ? 'external'
        : defCount > 0
          ? 'defined'
          : inCount >= 3
            ? 'hub'
            : 'normal';

    const barHeight = Math.min(34, 9 + Math.round(Math.sqrt(inCount + outCount + extCount) * 4.5));
    bars.push({
      index: idx,
      articleNum: art.article_num,
      title: art.title,
      chapter: ch,
      x,
      width: barW,
      height: barHeight,
      kind,
      inDegree: inCount,
      outDegree: outCount,
      externalCount: extCount,
      definedTermCount: defCount,
      isBranch: branch,
    });
  });

  if (prevChapter) {
    chapterSpans.push({ label: prevChapter, startX: spanStartX, endX: padX + usableW });
  }

  const directionFilter = options.directionFilter ?? 'both';
  const maxUp = Math.max(40, axisY - 46);
  const maxDown = Math.max(40, height - axisY - 46);

  const candidateArcs: GenomeCandidateArc[] = rawArcs
    .filter((arc) => directionFilter === 'both' || arc.direction === directionFilter)
    .map((arc) => {
      const sx = xForIndex(arc.sourceIdx);
      const tx = xForIndex(arc.targetIdx);
      const mx = (sx + tx) / 2;
      const ctrlY =
        arc.direction === 'forward'
          ? axisY - (22 + Math.sqrt(arc.spanRatio) * (maxUp - 22))
          : axisY + (22 + Math.sqrt(arc.spanRatio) * (maxDown - 22));
      return {
        id: arc.id,
        sourceNum: arc.sourceNum,
        targetNum: arc.targetNum,
        direction: arc.direction,
        path: `M ${sx.toFixed(1)} ${axisY} Q ${mx.toFixed(1)} ${ctrlY.toFixed(1)} ${tx.toFixed(1)} ${axisY}`,
        spanRatio: arc.spanRatio,
      };
    });

  return {
    axisY,
    bars,
    candidateArcs,
    chapterSpans,
    chapterNames,
    stats: {
      totalArticles: n,
      branchCount,
      branchRate: Math.round((branchCount / Math.max(1, n)) * 1000) / 10,
      forwardArcCount,
      backwardArcCount,
    },
  };
}

/**
 * ベース計算済みの候補アーチに対してフォーカス条文を適用し、描画用アーチ配列を返す。
 * フォーカス該当アーチは全て保持し、背景アーチは上限件数まで長いスパン順に抽出する。
 */
export function projectGenomeArcs(
  base: ArticleGenomeBase,
  focusArticleNum: string | null,
  maxBackgroundArcs = 260,
): GenomeArc[] {
  const focusedArcs: GenomeArc[] = [];
  const bgCandidates: GenomeCandidateArc[] = [];

  for (const arc of base.candidateArcs) {
    const isFocused =
      Boolean(focusArticleNum) &&
      (arc.sourceNum === focusArticleNum || arc.targetNum === focusArticleNum);
    if (isFocused) {
      focusedArcs.push({ ...arc, isFocused: true });
    } else {
      bgCandidates.push(arc);
    }
  }

  bgCandidates.sort((a, b) => b.spanRatio - a.spanRatio || a.id.localeCompare(b.id));
  const bgArcs: GenomeArc[] = bgCandidates
    .slice(0, Math.max(0, maxBackgroundArcs))
    .map((arc) => ({ ...arc, isFocused: false }));

  return [...bgArcs, ...focusedArcs];
}

/**
 * 条文の法定順序を保持したまま、前方・後方参照アーチと枝番条文の分布（条文ゲノム / Arc Diagram）を構築する。
 */
export function buildArticleGenome(
  articles: ArticleSummary[],
  width: number,
  height: number,
  options: {
    chapterFilter?: string | null;
    focusArticleNum?: string | null;
    directionFilter?: GenomeDirectionFilter;
    maxBackgroundArcs?: number;
  } = {},
): ArticleGenomeResult {
  const base = buildArticleGenomeBase(articles, width, height, {
    chapterFilter: options.chapterFilter,
    directionFilter: options.directionFilter,
  });
  const arcs = projectGenomeArcs(
    base,
    options.focusArticleNum ?? null,
    options.maxBackgroundArcs ?? 260,
  );
  return {
    axisY: base.axisY,
    bars: base.bars,
    arcs,
    chapterSpans: base.chapterSpans,
    chapterNames: base.chapterNames,
    stats: base.stats,
  };
}

export function lawTypeToCascadeTier(lawType: string): number {
  if (lawType === '憲法') return 0;
  if (lawType === '法律') return 1;
  if (lawType === '政令' || lawType === '勅令') return 2;
  if (lawType === '府省令') return 3;
  return 4;
}

/**
 * 憲法 → 法律 → 政令・勅令 → 府省令 → 規則・その他の 5 層カスケード（委任フロー）レイアウトを構築する。
 */
export function buildLawCascadeLayout(
  macroData: MacroGraphData,
  focusLawId: string | null,
  width: number,
  height: number,
  options: { includeSameTier?: boolean } = {},
): LawCascadeResult {
  const includeSameTier = Boolean(options.includeSameTier);
  const colCount = CASCADE_TIER_DEFINITIONS.length;
  const padX = 24;
  const usableW = Math.max(200, width - padX * 2);
  const colStep = usableW / colCount;
  const nodeWidth = Math.max(110, Math.min(156, colStep - 34));

  const tiers: CascadeTierSpec[] = CASCADE_TIER_DEFINITIONS.map((t, idx) => ({
    tier: t.tier,
    label: t.label,
    color: t.color,
    x: padX + idx * colStep + (colStep - nodeWidth) / 2,
    width: nodeWidth,
  }));

  if (macroData.nodes.length === 0) {
    return {
      tiers,
      nodes: [],
      links: [],
      focusedLawId: null,
      fallbackToGlobal: false,
      hiddenSameTierCount: 0,
      stats: { nodeCount: 0, linkCount: 0, totalWeight: 0 },
    };
  }

  const nodeById = new Map<string, MacroGraphNode>();
  const nodeByBase = new Map<string, MacroGraphNode>();
  for (const n of macroData.nodes) {
    nodeById.set(n.law_id, n);
    nodeByBase.set(getBaseLawKey(n.law_id, n.law_num, n.law_title), n);
  }

  const focusNode = focusLawId
    ? (nodeById.get(focusLawId) ?? nodeByBase.get(getBaseLawKey(focusLawId, '', '')) ?? null)
    : null;
  const focusEdges = focusNode
    ? macroData.edges.filter((e) => e.source === focusNode.law_id || e.target === focusNode.law_id)
    : [];

  const useFocus = Boolean(focusNode && focusEdges.length > 0);
  const fallbackToGlobal = Boolean(focusLawId && !useFocus);
  const selectedIds = new Set<string>();
  const hiddenSameTierKeys = new Set<string>();
  const MAX_PER_TIER = 10;

  if (useFocus && focusNode) {
    selectedIds.add(focusNode.law_id);
    const focusTier = lawTypeToCascadeTier(focusNode.law_type);
    const neighborWeight = new Map<string, number>();
    for (const e of focusEdges) {
      const other = e.source === focusNode.law_id ? e.target : e.source;
      const otherNode = nodeById.get(other);
      if (!otherNode || other === focusNode.law_id) continue;
      const otherTier = lawTypeToCascadeTier(otherNode.law_type);
      if (!includeSameTier && otherTier === focusTier) {
        hiddenSameTierKeys.add(`${e.source}=>${e.target}`);
        continue;
      }
      neighborWeight.set(other, (neighborWeight.get(other) ?? 0) + e.weight);
    }
    const perTierCount = new Map<number, number>();
    const rankedNeighbors = Array.from(neighborWeight.entries()).sort((a, b) => b[1] - a[1]);
    for (const [nid] of rankedNeighbors) {
      const node = nodeById.get(nid)!;
      const tier = lawTypeToCascadeTier(node.law_type);
      const curr = perTierCount.get(tier) ?? 0;
      if (curr >= MAX_PER_TIER) continue;
      selectedIds.add(nid);
      perTierCount.set(tier, curr + 1);
    }
  } else {
    const byTier = new Map<number, MacroGraphNode[]>();
    for (const n of macroData.nodes) {
      const tier = lawTypeToCascadeTier(n.law_type);
      const arr = byTier.get(tier) ?? [];
      arr.push(n);
      byTier.set(tier, arr);
    }
    for (const arr of byTier.values()) {
      arr
        .sort((a, b) => b.in_weight + b.out_weight - (a.in_weight + a.out_weight))
        .slice(0, MAX_PER_TIER)
        .forEach((n) => selectedIds.add(n.law_id));
    }
  }

  const tierBuckets: MacroGraphNode[][] = CASCADE_TIER_DEFINITIONS.map(() => []);
  for (const id of selectedIds) {
    const n = nodeById.get(id);
    if (!n) continue;
    tierBuckets[lawTypeToCascadeTier(n.law_type)].push(n);
  }

  const placedById = new Map<string, CascadeNode>();
  const nodes: CascadeNode[] = [];
  const topY = 48;
  const usableH = Math.max(120, height - topY - 22);

  tierBuckets.forEach((bucket, tierIdx) => {
    bucket.sort(
      (a, b) =>
        (b.law_id === focusNode?.law_id ? 1 : 0) - (a.law_id === focusNode?.law_id ? 1 : 0) ||
        b.in_weight + b.out_weight - (a.in_weight + a.out_weight),
    );
    if (bucket.length === 0) return;

    const gap =
      bucket.length <= 1 ? 0 : Math.max(4, Math.min(12, Math.floor(usableH / (bucket.length * 4))));
    const totalGap = gap * (bucket.length - 1);
    const availableForNodes = Math.max(1, usableH - totalGap);
    const rawHeights = bucket.map((n) =>
      Math.max(24, Math.min(46, 20 + Math.round(Math.log1p(n.in_weight + n.out_weight) * 3.2))),
    );
    const rawSum = rawHeights.reduce((a, b) => a + b, 0);
    const totalRaw = rawSum + totalGap;
    const scale = totalRaw > usableH ? availableForNodes / Math.max(1, rawSum) : 1;
    const minNodeH = Math.min(18, Math.max(8, availableForNodes / bucket.length));
    let finalHeights = rawHeights.map((h) => Math.max(minNodeH, h * scale));
    const finalNodeSum = finalHeights.reduce((a, b) => a + b, 0);
    if (finalNodeSum > availableForNodes) {
      const norm = availableForNodes / finalNodeSum;
      finalHeights = finalHeights.map((h) => h * norm);
    }
    const totalH = finalHeights.reduce((a, b) => a + b, 0) + totalGap;
    let y = topY + Math.max(0, (usableH - totalH) / 2);

    const tierSpec = tiers[tierIdx];
    bucket.forEach((raw, idx) => {
      const h = finalHeights[idx];
      const placed: CascadeNode = {
        lawId: raw.law_id,
        lawTitle: raw.law_title,
        lawNum: raw.law_num,
        lawType: raw.law_type,
        tier: tierIdx,
        color: tierSpec.color,
        articleCount: raw.article_count,
        inWeight: raw.in_weight,
        outWeight: raw.out_weight,
        isFocus: Boolean(useFocus && focusNode && raw.law_id === focusNode.law_id),
        x: tierSpec.x,
        y,
        width: tierSpec.width,
        height: h,
      };
      nodes.push(placed);
      placedById.set(placed.lawId, placed);
      y += h + gap;
    });
  });

  const eligibleEdges = macroData.edges
    .filter((e) => {
      const src = placedById.get(e.source);
      const tgt = placedById.get(e.target);
      if (!src || !tgt || src.lawId === tgt.lawId) return false;
      if (!includeSameTier && src.tier === tgt.tier) {
        hiddenSameTierKeys.add(`${e.source}=>${e.target}`);
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aFocus =
        useFocus && focusNode && (a.source === focusNode.law_id || a.target === focusNode.law_id)
          ? 1
          : 0;
      const bFocus =
        useFocus && focusNode && (b.source === focusNode.law_id || b.target === focusNode.law_id)
          ? 1
          : 0;
      return bFocus - aFocus || b.weight - a.weight;
    })
    .slice(0, 80);

  let maxWeight = 1;
  for (const e of eligibleEdges) {
    if (e.weight > maxWeight) maxWeight = e.weight;
  }
  let totalWeight = 0;

  const links: CascadeLink[] = eligibleEdges.map((edge) => {
    const src = placedById.get(edge.source)!;
    const tgt = placedById.get(edge.target)!;
    totalWeight += edge.weight;

    const isSameTier = src.tier === tgt.tier;
    const srcCy = src.y + src.height / 2;
    const tgtCy = tgt.y + tgt.height / 2;

    let path: string;
    if (isSameTier) {
      const isRightmostTier = src.tier === colCount - 1;
      const sx = isRightmostTier ? src.x : src.x + src.width;
      const tx = isRightmostTier ? tgt.x : tgt.x + tgt.width;
      const loopX = isRightmostTier ? src.x - 24 : src.x + src.width + 24;
      path = `M ${sx.toFixed(1)} ${srcCy.toFixed(1)} C ${loopX.toFixed(1)} ${srcCy.toFixed(1)}, ${loopX.toFixed(1)} ${tgtCy.toFixed(1)}, ${tx.toFixed(1)} ${tgtCy.toFixed(1)}`;
    } else {
      const leftToRight = src.tier < tgt.tier;
      const sx = leftToRight ? src.x + src.width : src.x;
      const tx = leftToRight ? tgt.x : tgt.x + tgt.width;
      const dx = (tx - sx) * 0.45;
      path = `M ${sx.toFixed(1)} ${srcCy.toFixed(1)} C ${(sx + dx).toFixed(1)} ${srcCy.toFixed(1)}, ${(tx - dx).toFixed(1)} ${tgtCy.toFixed(1)}, ${tx.toFixed(1)} ${tgtCy.toFixed(1)}`;
    }

    const strokeWidth = Math.max(
      1.5,
      Math.min(14, 1.5 + Math.sqrt(Math.max(0, edge.weight) / maxWeight) * 12.5),
    );
    const isFocusEdge = Boolean(
      useFocus && focusNode && (src.lawId === focusNode.law_id || tgt.lawId === focusNode.law_id),
    );
    return {
      id: `${src.lawId}=>${tgt.lawId}`,
      sourceId: src.lawId,
      targetId: tgt.lawId,
      sourceTitle: src.lawTitle,
      targetTitle: tgt.lawTitle,
      weight: edge.weight,
      path,
      strokeWidth,
      color: src.color,
      isSameTier,
      isFocusEdge,
    };
  });

  return {
    tiers,
    nodes,
    links,
    focusedLawId: useFocus && focusNode ? focusNode.law_id : null,
    fallbackToGlobal,
    hiddenSameTierCount: includeSameTier ? 0 : hiddenSameTierKeys.size,
    stats: {
      nodeCount: nodes.length,
      linkCount: links.length,
      totalWeight,
    },
  };
}
