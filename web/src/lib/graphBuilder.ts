import type { ArticleSummary, ExternalInboundHit, MacroGraphData } from './types';
import { formatShortArticleLabel } from './vizTheme';

export { formatShortArticleLabel };

export type GraphNodeKind = 'focus' | 'local' | 'ext-out' | 'ext-in' | 'macro';
export type GraphEdgeKind = 'local' | 'ext-out' | 'ext-in' | 'macro';

export interface GraphNodeElement {
  data: {
    id: string;
    label: string;
    title: string;
    hierarchy_path: string;
    inDegree: number;
    outDegree: number;
    size: number;
    definedTermCount: number;
    kind?: GraphNodeKind;
    lawType?: string;
    targetLawId?: string;
    targetArticleNum?: string | null;
  };
}

export interface GraphEdgeElement {
  data: {
    id: string;
    source: string;
    target: string;
    kind?: GraphEdgeKind;
    weight?: number;
    edgeWidth?: number;
  };
}

export interface LawGraphOptions {
  hideIsolated?: boolean;
}

export interface LawGraphResult {
  nodes: GraphNodeElement[];
  edges: GraphEdgeElement[];
  stats: {
    nodeCount: number;
    totalNodeCount: number;
    edgeCount: number;
    topHub: { article_num: string; title: string; inDegree: number } | null;
  };
}

/**
 * 参照キー（例: `art_003_第三条`, `art_4_2_第四条の二`, `../articles/art_012_第十二条.md`）
 * から正規化された `article_num`（例: `3`, `4_2`, `12`）を抽出する。
 */
export function parseRefArticleKey(ref: string): string | null {
  if (!ref) return null;
  const basename = ref.split('/').pop() ?? ref;
  const match = basename.match(/^art_([0-9]+(?:_[0-9]+)*)(?:_|\.|$)/);
  if (!match) return null;

  return match[1]
    .split('_')
    .map((part) => String(Number.parseInt(part, 10)))
    .join('_');
}

/**
 * 法令番号文字列（例: `昭和二十二年法律第四十九号`）から元号を抽出する。
 */
export function extractEraFromLawNum(lawNum: string): string {
  const eras = ['令和', '平成', '昭和', '大正', '明治'] as const;
  for (const era of eras) {
    if (lawNum.startsWith(era)) return era;
  }
  return 'その他';
}

export interface ParsedExternalRef {
  raw: string;
  lawId: string;
  articleNum: string | null;
  label: string;
}

/**
 * 他法令参照文字列（例: `322AC0000000049#art_032_第三十二条` や `#art_32_2`、`322AC0000000049`）を分解し表示ラベルを生成する。
 */
export function parseExternalReference(
  raw: string,
  lawTitleMap?: ReadonlyMap<string, string>,
): ParsedExternalRef {
  const idx = raw.indexOf('#art_');
  let lawId = raw;
  let articleNum: string | null = null;
  if (idx >= 0) {
    lawId = raw.slice(0, idx);
    const frag = raw.slice(idx + 1);
    const parsedFromKey = parseRefArticleKey(frag);
    if (parsedFromKey) {
      articleNum = parsedFromKey;
    } else {
      const rest = raw.slice(idx + '#art_'.length);
      const match = /^(\d+(?:_\d+)*)/.exec(rest);
      if (match) {
        articleNum = match[1]
          .split('_')
          .map((p) => String(Number.parseInt(p, 10)))
          .join('_');
      }
    }
  }
  const lawLabel = lawTitleMap?.get(lawId) ?? lawId;
  const label = articleNum ? `${lawLabel} ${formatShortArticleLabel(articleNum)}` : lawLabel;
  return { raw, lawId, articleNum, label };
}

/**
 * 同一法令内の条文リストに有効な参照エッジ（自己参照を除く）が1本以上存在するかを高速判定する。
 */
export function hasIntraLawEdges(articles: ArticleSummary[]): boolean {
  const knownIds = new Set<string>();
  for (const art of articles) {
    const id = art.article_num.trim();
    if (id) knownIds.add(id);
  }
  if (knownIds.size < 2) return false;
  for (const art of articles) {
    const src = art.article_num.trim();
    if (!src) continue;
    for (const ref of art.outbound_references) {
      const targetNum = parseRefArticleKey(ref);
      if (targetNum && targetNum !== src && knownIds.has(targetNum)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 法令内の条文サマリ一覧から Cytoscape.js 用のグラフノード・エッジ要素を構築する。
 */
export function buildLawGraphElements(
  articles: ArticleSummary[],
  options: LawGraphOptions = {},
): LawGraphResult {
  const uniqueArticles: ArticleSummary[] = [];
  const seenIds = new Set<string>();
  for (const art of articles) {
    const id = art.article_num.trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    uniqueArticles.push(id === art.article_num ? art : { ...art, article_num: id });
  }

  const knownIds = seenIds;
  const edgeSet = new Set<string>();
  const edges: GraphEdgeElement[] = [];
  const inCount = new Map<string, number>();
  const outCount = new Map<string, number>();

  for (const art of uniqueArticles) {
    inCount.set(art.article_num, 0);
    outCount.set(art.article_num, 0);
  }

  for (const art of uniqueArticles) {
    for (const ref of art.outbound_references) {
      const targetNum = parseRefArticleKey(ref);
      if (!targetNum || targetNum === art.article_num || !knownIds.has(targetNum)) {
        continue;
      }
      const edgeKey = `${art.article_num}->${targetNum}`;
      if (edgeSet.has(edgeKey)) continue;
      edgeSet.add(edgeKey);
      edges.push({
        data: {
          id: edgeKey,
          source: art.article_num,
          target: targetNum,
        },
      });
      outCount.set(art.article_num, (outCount.get(art.article_num) ?? 0) + 1);
      inCount.set(targetNum, (inCount.get(targetNum) ?? 0) + 1);
    }
  }

  const totalNodeCount = uniqueArticles.length;
  const connectedIds = new Set<string>();
  for (const edge of edges) {
    connectedIds.add(edge.data.source);
    connectedIds.add(edge.data.target);
  }
  const shouldHideIsolated = Boolean(options.hideIsolated) && connectedIds.size > 0;

  let topHub: { article_num: string; title: string; inDegree: number } | null = null;
  const nodes: GraphNodeElement[] = [];
  for (const art of uniqueArticles) {
    if (shouldHideIsolated && !connectedIds.has(art.article_num)) {
      continue;
    }
    const inDeg = Math.max(inCount.get(art.article_num) ?? 0, art.inbound_references.length);
    const outDeg = outCount.get(art.article_num) ?? 0;
    const size = Math.min(58, 22 + Math.round(Math.sqrt(inDeg) * 7));

    if (!topHub || inDeg > topHub.inDegree) {
      topHub = { article_num: art.article_num, title: art.title, inDegree: inDeg };
    }

    nodes.push({
      data: {
        id: art.article_num,
        label: formatShortArticleLabel(art.article_num),
        title: art.title,
        hierarchy_path: art.hierarchy_path,
        inDegree: inDeg,
        outDegree: outDeg,
        size,
        definedTermCount: art.defined_terms.length,
        kind: 'local',
      },
    });
  }

  if (topHub && topHub.inDegree === 0) {
    topHub = null;
  }

  return {
    nodes,
    edges,
    stats: {
      nodeCount: nodes.length,
      totalNodeCount,
      edgeCount: edges.length,
      topHub,
    },
  };
}

/**
 * 選択された 1 条文を中心に、同一法令内リンク＋他法令 1-hop 参照／被参照（external_references）のエゴグラフを構築する。
 */
export function buildCrossLawEgoElements(
  focusedArticle: ArticleSummary,
  currentLawId: string,
  currentLawTitle: string,
  localArticles: ArticleSummary[],
  externalInbound: ExternalInboundHit[],
  lawTitleMap: ReadonlyMap<string, string>,
): LawGraphResult {
  const nodes: GraphNodeElement[] = [];
  const edges: GraphEdgeElement[] = [];
  const seenNodes = new Set<string>();
  const seenEdges = new Set<string>();
  const localByNum = new Map(localArticles.map((a) => [a.article_num, a]));

  const centerId = focusedArticle.article_num;
  seenNodes.add(centerId);
  nodes.push({
    data: {
      id: centerId,
      label: `${currentLawTitle} ${formatShortArticleLabel(centerId)}`,
      title: focusedArticle.title,
      hierarchy_path: focusedArticle.hierarchy_path,
      inDegree: focusedArticle.inbound_references.length + externalInbound.length,
      outDegree:
        focusedArticle.outbound_references.length +
        (focusedArticle.external_references?.length ?? 0),
      size: 46,
      definedTermCount: focusedArticle.defined_terms.length,
      kind: 'focus',
      targetLawId: currentLawId,
      targetArticleNum: centerId,
    },
  });

  const addLocalNeighbor = (targetNum: string, direction: 'out' | 'in') => {
    if (!targetNum || targetNum === centerId) return;
    const neighbor = localByNum.get(targetNum);
    if (!neighbor) return;
    if (!seenNodes.has(targetNum)) {
      seenNodes.add(targetNum);
      nodes.push({
        data: {
          id: targetNum,
          label: formatShortArticleLabel(targetNum),
          title: neighbor.title,
          hierarchy_path: neighbor.hierarchy_path,
          inDegree: neighbor.inbound_references.length,
          outDegree: neighbor.outbound_references.length,
          size: 28,
          definedTermCount: neighbor.defined_terms.length,
          kind: 'local',
          targetLawId: currentLawId,
          targetArticleNum: targetNum,
        },
      });
    }
    const src = direction === 'out' ? centerId : targetNum;
    const tgt = direction === 'out' ? targetNum : centerId;
    const eId = `local:${src}->${tgt}`;
    if (!seenEdges.has(eId)) {
      seenEdges.add(eId);
      edges.push({ data: { id: eId, source: src, target: tgt, kind: 'local' } });
    }
  };

  for (const ref of focusedArticle.outbound_references.slice(0, 30)) {
    const t = parseRefArticleKey(ref);
    if (t) addLocalNeighbor(t, 'out');
  }
  for (const ref of focusedArticle.inbound_references.slice(0, 30)) {
    const t = parseRefArticleKey(ref);
    if (t) addLocalNeighbor(t, 'in');
  }

  for (const rawRef of (focusedArticle.external_references ?? []).slice(0, 40)) {
    const parsed = parseExternalReference(rawRef, lawTitleMap);
    const nodeId = `ext-out::${parsed.raw}`;
    if (!seenNodes.has(nodeId)) {
      seenNodes.add(nodeId);
      nodes.push({
        data: {
          id: nodeId,
          label: parsed.label,
          title: parsed.label,
          hierarchy_path: `他法令参照先 (${parsed.lawId})`,
          inDegree: 1,
          outDegree: 0,
          size: 32,
          definedTermCount: 0,
          kind: 'ext-out',
          targetLawId: parsed.lawId,
          targetArticleNum: parsed.articleNum,
        },
      });
    }
    const eId = `ext-out:${centerId}->${nodeId}`;
    if (!seenEdges.has(eId)) {
      seenEdges.add(eId);
      edges.push({ data: { id: eId, source: centerId, target: nodeId, kind: 'ext-out' } });
    }
  }

  for (const hit of externalInbound.slice(0, 40)) {
    const nodeId = `ext-in::${hit.law_id}::${hit.article_num}`;
    if (!seenNodes.has(nodeId)) {
      seenNodes.add(nodeId);
      const label = `${hit.law_title} ${formatShortArticleLabel(hit.article_num)}`;
      nodes.push({
        data: {
          id: nodeId,
          label,
          title: hit.title || label,
          hierarchy_path: `他法令被参照元 (${hit.law_id})`,
          inDegree: 0,
          outDegree: 1,
          size: 30,
          definedTermCount: 0,
          kind: 'ext-in',
          targetLawId: hit.law_id,
          targetArticleNum: hit.article_num,
        },
      });
    }
    const eId = `ext-in:${nodeId}->${centerId}`;
    if (!seenEdges.has(eId)) {
      seenEdges.add(eId);
      edges.push({ data: { id: eId, source: nodeId, target: centerId, kind: 'ext-in' } });
    }
  }

  return {
    nodes,
    edges,
    stats: {
      nodeCount: nodes.length,
      totalNodeCount: nodes.length,
      edgeCount: edges.length,
      topHub: null,
    },
  };
}

/**
 * 法令単位の相互参照集計グラフ（MacroGraphData）から Cytoscape 要素を構築する。
 */
export function buildMacroGraphElements(
  macro: MacroGraphData,
  focusLawId: string | null,
): LawGraphResult {
  const nodeById = new Map(macro.nodes.map((n) => [n.law_id, n]));
  let centerNode = focusLawId ? nodeById.get(focusLawId) : undefined;
  if (!centerNode && focusLawId) {
    const focusBase = focusLawId.split('_')[0];
    centerNode = macro.nodes.find((n) => n.law_id.split('_')[0] === focusBase);
  }

  const keptIds = new Set<string>();
  if (centerNode) {
    keptIds.add(centerNode.law_id);
    const incident = macro.edges
      .filter((e) => e.source === centerNode!.law_id || e.target === centerNode!.law_id)
      .sort((a, b) => b.weight - a.weight);
    for (const edge of incident) {
      if (keptIds.size >= 56) break;
      const other = edge.source === centerNode.law_id ? edge.target : edge.source;
      if (nodeById.has(other)) keptIds.add(other);
    }
  } else {
    for (const n of macro.nodes.slice(0, 70)) {
      keptIds.add(n.law_id);
    }
  }

  const nodes: GraphNodeElement[] = [];
  for (const n of macro.nodes) {
    if (!keptIds.has(n.law_id)) continue;
    const totalDeg = n.in_weight + n.out_weight;
    const size = Math.min(62, 22 + Math.round(Math.sqrt(totalDeg) * 3.5));
    nodes.push({
      data: {
        id: n.law_id,
        label: n.law_title,
        title: `${n.law_title}（${n.law_num}）`,
        hierarchy_path: `${n.law_type} / ${n.article_count} 条`,
        inDegree: n.in_weight,
        outDegree: n.out_weight,
        size,
        definedTermCount: n.article_count,
        kind: centerNode && n.law_id === centerNode.law_id ? 'focus' : 'macro',
        lawType: n.law_type,
        targetLawId: n.law_id,
        targetArticleNum: null,
      },
    });
  }

  const filteredEdges = macro.edges
    .filter((e) => keptIds.has(e.source) && keptIds.has(e.target) && e.source !== e.target)
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.source.localeCompare(b.source) ||
        a.target.localeCompare(b.target),
    )
    .slice(0, 350);

  let maxWeight = 1;
  for (const e of filteredEdges) {
    if (e.weight > maxWeight) maxWeight = e.weight;
  }

  const edges: GraphEdgeElement[] = filteredEdges.map((e) => ({
    data: {
      id: `macro:${e.source}=>${e.target}`,
      source: e.source,
      target: e.target,
      kind: 'macro',
      weight: e.weight,
      edgeWidth: Math.max(1.2, Math.min(6, 1.2 + Math.sqrt(Math.max(0, e.weight) / maxWeight) * 4.8)),
    },
  }));

  let topHubNode: GraphNodeElement | null = null;
  for (const n of nodes) {
    if (n.data.inDegree <= 0) continue;
    if (
      !topHubNode ||
      n.data.inDegree > topHubNode.data.inDegree ||
      (n.data.inDegree === topHubNode.data.inDegree &&
        n.data.id.localeCompare(topHubNode.data.id) < 0)
    ) {
      topHubNode = n;
    }
  }

  return {
    nodes,
    edges,
    stats: {
      nodeCount: nodes.length,
      totalNodeCount: macro.nodes.length,
      edgeCount: edges.length,
      topHub: topHubNode
        ? {
            article_num: topHubNode.data.id,
            title: topHubNode.data.label,
            inDegree: topHubNode.data.inDegree,
          }
        : null,
    },
  };
}
