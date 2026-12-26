import { getBaseLawKey } from './analyticsHelpers';
import { parseRefArticleKey } from './graphBuilder';
import type { ArticleSummary, MacroGraphData, MacroGraphNode } from './types';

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

export interface GenomeChapterSpan {
  label: string;
  startX: number;
  endX: number;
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

function worstAspectRatio(row: number[], sideLength: number): number {
  if (row.length === 0 || sideLength <= 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  let rmax = 0;
  let rmin = Number.POSITIVE_INFINITY;
  for (const r of row) {
    if (r <= 0) continue;
    sum += r;
    if (r > rmax) rmax = r;
    if (r < rmin) rmin = r;
  }
  if (sum <= 0 || rmin === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  const s2 = sum * sum;
  const w2 = sideLength * sideLength;
  return Math.max((w2 * rmax) / s2, s2 / (w2 * rmin));
}

/**
 * Bruls–Huizing–van Wijk の Squarified Treemap アルゴリズムで矩形を割り当てる。
 */
export function layoutSquarified(items: WeightedItem[], bounds: LayoutRect): Map<string, LayoutRect> {
  const out = new Map<string, LayoutRect>();
  const valid = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  if (valid.length === 0 || bounds.width <= 0 || bounds.height <= 0) {
    return out;
  }

  const totalValue = valid.reduce((acc, item) => acc + item.value, 0);
  const totalArea = bounds.width * bounds.height;
  const scale = totalArea / totalValue;
  const scaled = valid.map((item) => ({ id: item.id, area: item.value * scale }));

  let currX = bounds.x;
  let currY = bounds.y;
  let currW = bounds.width;
  let currH = bounds.height;

  let row: { id: string; area: number }[] = [];

  const commitRow = (entries: { id: string; area: number }[]) => {
    if (entries.length === 0) return;
    const rowArea = entries.reduce((acc, e) => acc + e.area, 0);
    if (currW >= currH) {
      const stripW = currH > 0 ? rowArea / currH : 0;
      let y = currY;
      for (const e of entries) {
        const h = stripW > 0 ? e.area / stripW : 0;
        out.set(e.id, { x: currX, y, width: stripW, height: h });
        y += h;
      }
      currX += stripW;
      currW = Math.max(0, currW - stripW);
    } else {
      const stripH = currW > 0 ? rowArea / currW : 0;
      let x = currX;
      for (const e of entries) {
        const w = stripH > 0 ? e.area / stripH : 0;
        out.set(e.id, { x, y: currY, width: w, height: stripH });
        x += w;
      }
      currY += stripH;
      currH = Math.max(0, currH - stripH);
    }
  };

  for (const item of scaled) {
    const shortSide = Math.min(currW, currH);
    if (row.length === 0) {
      row.push(item);
      continue;
    }
    const currAreas = row.map((r) => r.area);
    const nextAreas = [...currAreas, item.area];
    if (worstAspectRatio(nextAreas, shortSide) <= worstAspectRatio(currAreas, shortSide)) {
      row.push(item);
    } else {
      commitRow(row);
      row = [item];
    }
  }
  commitRow(row);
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
  const byChapter = new Map<string, ArticleSummary[]>();
  const chapterNames: string[] = [];
  for (const art of articles) {
    const ch = extractChapterLabel(art.hierarchy_path);
    let list = byChapter.get(ch);
    if (!list) {
      list = [];
      byChapter.set(ch, list);
      chapterNames.push(ch);
    }
    list.push(art);
  }

  const rootRect: LayoutRect = { x: 4, y: 4, width: Math.max(0, width - 8), height: Math.max(0, height - 8) };

  if (chapterFilter && byChapter.has(chapterFilter)) {
    const targetArticles = byChapter.get(chapterFilter)!;
    const rects = layoutSquarified(
      targetArticles.map((a) => ({ id: a.article_num, value: 1 })),
      rootRect,
    );
    let maxMetric = 1;
    let metricTotal = 0;
    const tiles: TreemapTile[] = targetArticles.map((art) => {
      const r = rects.get(art.article_num) ?? { x: 0, y: 0, width: 0, height: 0 };
      const val = getArticleMetricValue(art, metric);
      metricTotal += val;
      if (val > maxMetric) maxMetric = val;
      return {
        id: art.article_num,
        kind: 'article',
        label: `第${art.article_num.replace(/_/g, 'の')}条`,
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

  const isChapterAggregated = articles.length > 350;
  const chapters: TreemapChapterFrame[] = [];
  const tiles: TreemapTile[] = [];
  let maxMetric = 1;
  let metricTotal = 0;

  for (const ch of chapterNames) {
    const list = byChapter.get(ch)!;
    const cr = chapterRects.get(ch) ?? { x: 0, y: 0, width: 0, height: 0 };
    const chMetricSum = list.reduce((acc, a) => acc + getArticleMetricValue(a, metric), 0);
    const chBranchCount = list.filter((a) => isBranchArticle(a.article_num)).length;
    metricTotal += chMetricSum;

    chapters.push({
      ...cr,
      label: ch,
      articleCount: list.length,
      metricSum: chMetricSum,
    });

    if (isChapterAggregated) {
      const displayValue = metric === 'branch' ? Math.round((chBranchCount / Math.max(1, list.length)) * 1000) / 10 : chMetricSum;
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
      const headerH = cr.height >= 42 && cr.width >= 68 ? 16 : 0;
      const innerRect: LayoutRect = {
        x: cr.x + pad,
        y: cr.y + headerH + pad,
        width: Math.max(0, cr.width - pad * 2),
        height: Math.max(0, cr.height - headerH - pad * 2),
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
          label: `第${art.article_num.replace(/_/g, 'の')}条`,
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
      articleCount: articles.length,
      chapterCount: chapterNames.length,
      metricTotal,
    },
  };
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
  const chapterNames: string[] = [];
  const seenChapters = new Set<string>();
  for (const art of articles) {
    const ch = extractChapterLabel(art.hierarchy_path);
    if (!seenChapters.has(ch)) {
      seenChapters.add(ch);
      chapterNames.push(ch);
    }
  }

  const chapterFilter = options.chapterFilter ?? null;
  const filtered =
    chapterFilter && seenChapters.has(chapterFilter)
      ? articles.filter((a) => extractChapterLabel(a.hierarchy_path) === chapterFilter)
      : articles;

  const axisY = Math.round(height * 0.52);
  if (filtered.length === 0) {
    return {
      axisY,
      bars: [],
      arcs: [],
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
    if (!indexByNum.has(art.article_num)) {
      indexByNum.set(art.article_num, idx);
    }
  });

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const art of filtered) {
    inDeg.set(art.article_num, art.inbound_references.length);
    outDeg.set(art.article_num, 0);
  }

  const candidateArcs: {
    id: string;
    sourceNum: string;
    targetNum: string;
    sourceIdx: number;
    targetIdx: number;
    direction: 'forward' | 'backward';
    spanRatio: number;
    isFocused: boolean;
  }[] = [];
  const seenEdge = new Set<string>();
  const focusArticleNum = options.focusArticleNum ?? null;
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
      const isFocused =
        Boolean(focusArticleNum) &&
        (art.article_num === focusArticleNum || targetNum === focusArticleNum);
      const spanRatio = Math.abs(tIdx - sIdx) / Math.max(1, n - 1);
      candidateArcs.push({
        id: edgeId,
        sourceNum: art.article_num,
        targetNum,
        sourceIdx: sIdx,
        targetIdx: tIdx,
        direction,
        spanRatio,
        isFocused,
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

  filtered.forEach((art, idx) => {
    const ch = extractChapterLabel(art.hierarchy_path);
    const x = xForIndex(idx);
    if (idx === 0) {
      prevChapter = ch;
      spanStartX = x;
    } else if (ch !== prevChapter) {
      chapterSpans.push({ label: prevChapter, startX: spanStartX, endX: x });
      prevChapter = ch;
      spanStartX = x;
    }

    const branch = isBranchArticle(art.article_num);
    if (branch) branchCount += 1;
    const inCount = inDeg.get(art.article_num) ?? 0;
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
  const maxBackgroundArcs = options.maxBackgroundArcs ?? 260;
  const directional = candidateArcs.filter(
    (arc) => directionFilter === 'both' || arc.direction === directionFilter,
  );
  const focusedArcs = directional.filter((arc) => arc.isFocused);
  const bgArcs = directional
    .filter((arc) => !arc.isFocused)
    .sort((a, b) => b.spanRatio - a.spanRatio || a.id.localeCompare(b.id))
    .slice(0, maxBackgroundArcs);

  const maxUp = Math.max(40, axisY - 46);
  const maxDown = Math.max(40, height - axisY - 46);
  const arcs: GenomeArc[] = [...bgArcs, ...focusedArcs].map((arc) => {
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
      isFocused: arc.isFocused,
      spanRatio: arc.spanRatio,
    };
  });

  return {
    axisY,
    bars,
    arcs,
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

const CASCADE_TIERS = [
  { tier: 0, label: '憲法', color: '#f43f5e' },
  { tier: 1, label: '法律', color: '#38bdf8' },
  { tier: 2, label: '政令・勅令', color: '#f59e0b' },
  { tier: 3, label: '府省令', color: '#10b981' },
  { tier: 4, label: '規則・その他', color: '#a78bfa' },
] as const;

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
  const colCount = CASCADE_TIERS.length;
  const padX = 24;
  const usableW = Math.max(200, width - padX * 2);
  const colStep = usableW / colCount;
  const nodeWidth = Math.max(110, Math.min(156, colStep - 34));

  const tiers: CascadeTierSpec[] = CASCADE_TIERS.map((t, idx) => ({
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
  const MAX_PER_TIER = 10;

  if (useFocus && focusNode) {
    selectedIds.add(focusNode.law_id);
    const neighborWeight = new Map<string, number>();
    for (const e of focusEdges) {
      const other = e.source === focusNode.law_id ? e.target : e.source;
      if (!nodeById.has(other) || other === focusNode.law_id) continue;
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

  const tierBuckets: MacroGraphNode[][] = CASCADE_TIERS.map(() => []);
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

    const gap = Math.max(6, Math.min(12, Math.floor(usableH / (bucket.length * 4))));
    const rawHeights = bucket.map((n) =>
      Math.max(24, Math.min(46, 20 + Math.round(Math.log1p(n.in_weight + n.out_weight) * 3.2))),
    );
    const totalRaw = rawHeights.reduce((a, b) => a + b, 0) + gap * (bucket.length - 1);
    const scale = totalRaw > usableH ? (usableH - gap * (bucket.length - 1)) / Math.max(1, rawHeights.reduce((a, b) => a + b, 0)) : 1;
    const finalHeights = rawHeights.map((h) => Math.max(18, h * scale));
    const totalH = finalHeights.reduce((a, b) => a + b, 0) + gap * (bucket.length - 1);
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
      if (!includeSameTier && src.tier === tgt.tier) return false;
      return true;
    })
    .sort((a, b) => {
      const aFocus = useFocus && focusNode && (a.source === focusNode.law_id || a.target === focusNode.law_id) ? 1 : 0;
      const bFocus = useFocus && focusNode && (b.source === focusNode.law_id || b.target === focusNode.law_id) ? 1 : 0;
      return bFocus - aFocus || b.weight - a.weight;
    })
    .slice(0, 80);

  const maxWeight = Math.max(1, ...eligibleEdges.map((e) => e.weight));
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
      const loopX = src.x + src.width + 24;
      path = `M ${src.x + src.width} ${srcCy.toFixed(1)} C ${loopX} ${srcCy.toFixed(1)}, ${loopX} ${tgtCy.toFixed(1)}, ${tgt.x + tgt.width} ${tgtCy.toFixed(1)}`;
    } else {
      const leftToRight = src.tier < tgt.tier;
      const sx = leftToRight ? src.x + src.width : src.x;
      const tx = leftToRight ? tgt.x : tgt.x + tgt.width;
      const dx = (tx - sx) * 0.45;
      path = `M ${sx.toFixed(1)} ${srcCy.toFixed(1)} C ${(sx + dx).toFixed(1)} ${srcCy.toFixed(1)}, ${(tx - dx).toFixed(1)} ${tgtCy.toFixed(1)}, ${tx.toFixed(1)} ${tgtCy.toFixed(1)}`;
    }

    const strokeWidth = Math.max(1.5, Math.min(14, 1.5 + Math.sqrt(edge.weight / maxWeight) * 12.5));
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
    stats: {
      nodeCount: nodes.length,
      linkCount: links.length,
      totalWeight,
    },
  };
}
