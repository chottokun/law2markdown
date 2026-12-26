import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import { BookOpen, Maximize2, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CORE_LAWS } from '../lib/constants';
import {
  buildCrossLawEgoElements,
  buildLawGraphElements,
  buildMacroGraphElements,
  parseExternalReference,
  parseRefArticleKey,
} from '../lib/graphBuilder';
import {
  fetchExternalInboundReferences,
  fetchLawArticles,
  fetchMacroGraph,
} from '../lib/queries';
import type {
  ArticleSummary,
  ExternalInboundHit,
  LawCatalogEntry,
  MacroGraphData,
} from '../lib/types';
import { ArticleGenomeView } from './ArticleGenomeView';
import { LawCascadeView } from './LawCascadeView';
import { LawTreemapView } from './LawTreemapView';

interface GraphTabProps {
  catalog: LawCatalogEntry[];
  selectedLawId: string | null;
  selectedArticleNum: string | null;
  onSelectLaw: (lawId: string, articleNum?: string) => void;
  onOpenInViewer: (lawId: string, articleNum?: string) => void;
}

type LayoutKind = 'cose' | 'concentric' | 'breadthfirst';
type GraphMode = 'intra' | 'ego' | 'macro' | 'treemap' | 'genome' | 'cascade';

interface SelectedNodeInfo {
  id: string;
  label: string;
  title: string;
  hierarchy_path: string;
  kind: string;
  targetLawId: string | null;
  targetArticleNum: string | null;
  inDegree: number;
  outDegree: number;
}

export function GraphTab({
  catalog,
  selectedLawId,
  selectedArticleNum,
  onSelectLaw,
  onOpenInViewer,
}: GraphTabProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);

  const [graphMode, setGraphMode] = useState<GraphMode>('intra');
  const [macroShowAll, setMacroShowAll] = useState(true);
  const isSvgMode = graphMode === 'treemap' || graphMode === 'genome' || graphMode === 'cascade';
  const isLawLevelMode = graphMode === 'macro' || graphMode === 'cascade';

  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [externalInbound, setExternalInbound] = useState<ExternalInboundHit[]>([]);
  const [egoLoading, setEgoLoading] = useState(false);

  const [macroData, setMacroData] = useState<MacroGraphData | null>(null);
  const [macroLoaded, setMacroLoaded] = useState(false);
  const [macroLoading, setMacroLoading] = useState(false);
  const [macroError, setMacroError] = useState<string | null>(null);

  const [layoutKind, setLayoutKind] = useState<LayoutKind>('cose');
  const [hideIsolated, setHideIsolated] = useState(false);
  const [nodeSearch, setNodeSearch] = useState('');
  const [focusedArticleNum, setFocusedArticleNum] = useState<string | null>(selectedArticleNum);
  const [selectedNodeInfo, setSelectedNodeInfo] = useState<SelectedNodeInfo | null>(null);

  const graphModeRef = useRef<GraphMode>(graphMode);
  graphModeRef.current = graphMode;

  const lawTitleMap = useMemo(
    () => new Map(catalog.map((l) => [l.law_id, l.law_title])),
    [catalog],
  );

  useEffect(() => {
    setFocusedArticleNum(selectedArticleNum);
  }, [selectedArticleNum]);

  useEffect(() => {
    setSelectedNodeInfo(null);
  }, [selectedLawId, graphMode]);

  useEffect(() => {
    if (!selectedLawId) {
      setArticles([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchLawArticles(selectedLawId)
      .then((list) => {
        if (!cancelled) {
          const initial = buildLawGraphElements(list);
          setHideIsolated(initial.stats.totalNodeCount > 180 && initial.stats.edgeCount > 0);
          setArticles(list);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setArticles([]);
          setError(err instanceof Error ? err.message : '参照データの読み込みに失敗しました');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLawId]);

  const focusedArticle = useMemo(
    () => articles.find((a) => a.article_num === focusedArticleNum) ?? null,
    [articles, focusedArticleNum],
  );

  const egoCenter = useMemo(
    () => focusedArticle ?? articles[0] ?? null,
    [focusedArticle, articles],
  );

  useEffect(() => {
    if (graphMode !== 'ego' || !selectedLawId || !egoCenter) {
      setExternalInbound((prev) => (prev.length === 0 ? prev : []));
      setEgoLoading(false);
      return;
    }
    let cancelled = false;
    setEgoLoading(true);
    fetchExternalInboundReferences(selectedLawId, egoCenter.article_num, 40)
      .then((hits) => {
        if (!cancelled) {
          setExternalInbound(hits);
          setEgoLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExternalInbound((prev) => (prev.length === 0 ? prev : []));
          setEgoLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [graphMode, selectedLawId, egoCenter?.article_num]);

  useEffect(() => {
    if (!isLawLevelMode || macroLoaded) return;
    let cancelled = false;
    setMacroLoading(true);
    setMacroError(null);
    fetchMacroGraph()
      .then((data) => {
        if (!cancelled) {
          setMacroData(data);
          setMacroLoaded(true);
          setMacroLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMacroData(null);
          setMacroError(err instanceof Error ? err.message : '法令間マップの読み込みに失敗しました');
          setMacroLoaded(true);
          setMacroLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isLawLevelMode, macroLoaded]);

  const intraGraph = useMemo(
    () => buildLawGraphElements(articles, { hideIsolated }),
    [articles, hideIsolated],
  );

  const egoGraph = useMemo(() => {
    if (graphMode !== 'ego' || !selectedLawId || !egoCenter) {
      return {
        nodes: [],
        edges: [],
        stats: { nodeCount: 0, totalNodeCount: 0, edgeCount: 0, topHub: null },
      };
    }
    const currentLawTitle = lawTitleMap.get(selectedLawId) ?? selectedLawId;
    return buildCrossLawEgoElements(
      egoCenter,
      selectedLawId,
      currentLawTitle,
      articles,
      externalInbound,
      lawTitleMap,
    );
  }, [graphMode, selectedLawId, egoCenter, lawTitleMap, articles, externalInbound]);

  const macroGraph = useMemo(() => {
    if (!isLawLevelMode || !macroData) {
      return {
        nodes: [],
        edges: [],
        stats: { nodeCount: 0, totalNodeCount: 0, edgeCount: 0, topHub: null },
      };
    }
    return buildMacroGraphElements(macroData, macroShowAll ? null : selectedLawId);
  }, [isLawLevelMode, macroData, macroShowAll, selectedLawId]);

  const graph =
    graphMode === 'macro' ? macroGraph : graphMode === 'ego' ? egoGraph : intraGraph;

  const selectorLaws = useMemo(() => {
    const top = catalog.slice(0, 150);
    if (selectedLawId && !top.some((l) => l.law_id === selectedLawId)) {
      const current = catalog.find((l) => l.law_id === selectedLawId);
      if (current) return [current, ...top];
    }
    return top;
  }, [catalog, selectedLawId]);

  const inspectorArticle = useMemo(() => {
    if (isLawLevelMode) return null;
    if (
      graphMode === 'ego' &&
      selectedNodeInfo &&
      (selectedNodeInfo.kind === 'local' || selectedNodeInfo.kind === 'focus')
    ) {
      return articles.find((a) => a.article_num === selectedNodeInfo.id) ?? egoCenter;
    }
    return graphMode === 'ego' ? egoCenter : focusedArticle;
  }, [isLawLevelMode, graphMode, selectedNodeInfo, articles, egoCenter, focusedArticle]);

  const highlightNode = (cy: Core, node: NodeSingular) => {
    cy.elements().removeClass('faded active-node out-neighbor in-neighbor active-edge');
    const outgoers = node.outgoers();
    const incomers = node.incomers();
    const neighborhood = node.closedNeighborhood();

    cy.elements().difference(neighborhood).addClass('faded');
    node.addClass('active-node');
    outgoers.nodes().addClass('out-neighbor');
    incomers.nodes().addClass('in-neighbor');
    outgoers.edges().addClass('active-edge');
    incomers.edges().addClass('active-edge');
  };

  useEffect(() => {
    const container = containerRef.current;
    if (isSvgMode || !container || graph.nodes.length === 0) {
      cyRef.current?.destroy();
      cyRef.current = null;
      return;
    }

    const animate = graph.nodes.length <= 220;
    const isDenseGraph = graph.edges.length > 250;
    const cy = cytoscape({
      container,
      elements: [...graph.nodes, ...graph.edges],
      wheelSensitivity: 0.2,
      minZoom: 0.1,
      maxZoom: 4,
      textureOnViewport: true,
      hideEdgesOnViewport: graph.edges.length > 300,
      motionBlur: false,
      style: [
        {
          selector: 'node',
          style: {
            width: 'data(size)',
            height: 'data(size)',
            label: 'data(label)',
            'font-size': 10,
            'min-zoomed-font-size': 8,
            color: '#e2e8f0',
            'text-valign': 'bottom',
            'text-margin-y': 5,
            'background-color': '#38bdf8',
            'border-width': 1.5,
            'border-color': '#0ea5e9',
          },
        },
        {
          selector: 'node[kind="focus"]',
          style: {
            'background-color': '#ffffff',
            'border-color': '#38bdf8',
            'border-width': 3,
          },
        },
        {
          selector: 'node[kind="ext-out"]',
          style: {
            'background-color': '#f59e0b',
            'border-color': '#fde68a',
            shape: 'round-rectangle',
          },
        },
        {
          selector: 'node[kind="ext-in"]',
          style: {
            'background-color': '#10b981',
            'border-color': '#a7f3d0',
            shape: 'round-rectangle',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="憲法"]',
          style: {
            'background-color': '#f43f5e',
            'border-color': '#fda4af',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="法律"]',
          style: {
            'background-color': '#38bdf8',
            'border-color': '#7dd3fc',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="政令"]',
          style: {
            'background-color': '#f59e0b',
            'border-color': '#fcd34d',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="府省令"]',
          style: {
            'background-color': '#10b981',
            'border-color': '#6ee7b7',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="規則"]',
          style: {
            'background-color': '#a78bfa',
            'border-color': '#c4b5fd',
          },
        },
        {
          selector: 'node[kind="macro"][lawType="勅令"]',
          style: {
            'background-color': '#94a3b8',
            'border-color': '#cbd5e1',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.3,
            'line-color': '#334155',
            'target-arrow-color': '#475569',
            'target-arrow-shape': isDenseGraph ? 'none' : 'triangle',
            'curve-style': isDenseGraph ? 'haystack' : 'bezier',
            opacity: 0.65,
          },
        },
        {
          selector: 'edge[kind="ext-out"]',
          style: {
            'line-color': '#f59e0b',
            'target-arrow-color': '#f59e0b',
            'line-style': 'dashed',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
          },
        },
        {
          selector: 'edge[kind="ext-in"]',
          style: {
            'line-color': '#10b981',
            'target-arrow-color': '#10b981',
            'line-style': 'dashed',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
          },
        },
        {
          selector: 'edge[kind="macro"]',
          style: {
            'line-color': '#64748b',
            'target-arrow-color': '#94a3b8',
            width: 1.5,
            'target-arrow-shape': isDenseGraph ? 'none' : 'triangle',
            'curve-style': isDenseGraph ? 'haystack' : 'bezier',
          },
        },
        {
          selector: '.faded',
          style: {
            opacity: 0.14,
          },
        },
        {
          selector: '.active-node',
          style: {
            'background-color': '#ffffff',
            'border-color': '#38bdf8',
            'border-width': 3,
          },
        },
        {
          selector: '.out-neighbor',
          style: {
            'background-color': '#38bdf8',
            'border-color': '#bae6fd',
            'border-width': 2.5,
          },
        },
        {
          selector: '.in-neighbor',
          style: {
            'background-color': '#f59e0b',
            'border-color': '#fde68a',
            'border-width': 2.5,
          },
        },
        {
          selector: '.active-edge',
          style: {
            'line-color': '#38bdf8',
            'target-arrow-color': '#38bdf8',
            width: 2.2,
            opacity: 1,
          },
        },
      ],
      layout:
        layoutKind === 'concentric'
          ? {
              name: 'concentric',
              animate,
              concentric: (node) => Number(node.data('inDegree') ?? 0),
              levelWidth: () => 2,
            }
          : layoutKind === 'breadthfirst'
            ? {
                name: 'breadthfirst',
                directed: true,
                animate,
                padding: 24,
              }
            : {
                name: 'cose',
                animate,
                numIter: graph.nodes.length > 250 ? 250 : 600,
                nodeRepulsion: () => 4500,
                idealEdgeLength: () => 90,
                padding: 24,
              },
    });

    cy.on('tap', 'node', (evt) => {
      const node = evt.target as NodeSingular;
      const d = node.data() as Record<string, unknown>;
      setSelectedNodeInfo({
        id: node.id(),
        label: String(d.label ?? node.id()),
        title: String(d.title ?? node.id()),
        hierarchy_path: String(d.hierarchy_path ?? ''),
        kind: String(d.kind ?? 'local'),
        targetLawId: typeof d.targetLawId === 'string' ? d.targetLawId : null,
        targetArticleNum: typeof d.targetArticleNum === 'string' ? d.targetArticleNum : null,
        inDegree: Number(d.inDegree ?? 0),
        outDegree: Number(d.outDegree ?? 0),
      });
      if (graphModeRef.current === 'intra') {
        setFocusedArticleNum(node.id());
      }
      highlightNode(cy, node);
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        cy.elements().removeClass('faded active-node out-neighbor in-neighbor active-edge');
      }
    });

    if (graphMode !== 'macro' && focusedArticleNum) {
      const targetNode = cy.getElementById(focusedArticleNum);
      if (targetNode.nonempty()) {
        highlightNode(cy, targetNode as NodeSingular);
      }
    }

    cy.resize();
    cy.one('layoutstop', () => {
      cy.resize();
      cy.fit(undefined, 30);
    });

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            cy.resize();
          })
        : null;
    observer?.observe(container);

    cyRef.current = cy;
    return () => {
      observer?.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [graph, layoutKind, isSvgMode]);

  const handleFocusNodeByQuery = (e: React.FormEvent) => {
    e.preventDefault();
    const cy = cyRef.current;
    const q = nodeSearch.trim().toLowerCase();
    if (!cy || !q) return;

    if (graphMode === 'macro') {
      const hit = macroData?.nodes.find(
        (n) => n.law_id.toLowerCase() === q || n.law_title.toLowerCase().includes(q),
      );
      if (!hit) return;
      const node = cy.getElementById(hit.law_id);
      if (node.nonempty()) {
        highlightNode(cy, node as NodeSingular);
        cy.animate({ center: { eles: node }, zoom: 1.3, duration: 300 });
      }
      return;
    }

    const hit = articles.find(
      (a) =>
        a.article_num.toLowerCase() === q ||
        a.title.toLowerCase().includes(q) ||
        `第${a.article_num}条`.includes(q),
    );
    if (!hit) return;

    const node = cy.getElementById(hit.article_num);
    if (node.nonempty()) {
      setFocusedArticleNum(hit.article_num);
      highlightNode(cy, node as NodeSingular);
      cy.animate({ center: { eles: node }, zoom: 1.4, duration: 300 });
    }
  };

  const handleCoreLawClick = (idPrefix: string, title: string) => {
    const match =
      catalog.find((l) => l.law_id.startsWith(idPrefix)) ??
      catalog.find((l) => l.law_title === title);
    if (match) {
      onSelectLaw(match.law_id);
    }
  };

  const handleZoomBy = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    const nextZoom = Math.min(4, Math.max(0.1, cy.zoom() * factor));
    cy.animate({
      zoom: {
        level: nextZoom,
        renderedPosition: {
          x: cy.width() / 2,
          y: cy.height() / 2,
        },
      },
      duration: 150,
    });
  };

  const articleNumSet = useMemo(() => new Set(articles.map((a) => a.article_num)), [articles]);
  const effectiveLoading = isLawLevelMode
    ? macroLoading
    : graphMode === 'ego'
      ? loading || egoLoading
      : loading;
  const effectiveError = isLawLevelMode ? macroError : error;

  const hasRenderableView =
    graphMode === 'cascade'
      ? Boolean(macroData && macroData.nodes.length > 0)
      : isSvgMode
        ? articles.length > 0
        : graph.nodes.length > 0;

  return (
    <div className="graph-layout">
      <div className="graph-main">
        <div className="graph-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div
              className="segmented"
              style={{
                display: 'inline-flex',
                flexWrap: 'wrap',
                width: 'auto',
              }}
              aria-label="グラフ表示モード"
            >
              <button
                type="button"
                className={graphMode === 'intra' ? 'active' : ''}
                onClick={() => setGraphMode('intra')}
              >
                法令内
              </button>
              <button
                type="button"
                className={graphMode === 'ego' ? 'active' : ''}
                onClick={() => setGraphMode('ego')}
              >
                他法令1-hop
              </button>
              <button
                type="button"
                className={graphMode === 'macro' ? 'active' : ''}
                onClick={() => setGraphMode('macro')}
              >
                法令間マップ
              </button>
              <button
                type="button"
                className={graphMode === 'treemap' ? 'active' : ''}
                onClick={() => setGraphMode('treemap')}
              >
                階層マップ
              </button>
              <button
                type="button"
                className={graphMode === 'genome' ? 'active' : ''}
                onClick={() => setGraphMode('genome')}
              >
                条文ゲノム
              </button>
              <button
                type="button"
                className={graphMode === 'cascade' ? 'active' : ''}
                onClick={() => setGraphMode('cascade')}
              >
                法体系フロー
              </button>
            </div>

            <select
              className="select-box"
              value={selectedLawId ?? ''}
              onChange={(e) => onSelectLaw(e.target.value)}
            >
              {selectorLaws.map((law) => (
                <option key={law.law_id} value={law.law_id}>
                  {law.law_title} ({law.article_count}条)
                </option>
              ))}
            </select>

            <div className="chip-row">
              {CORE_LAWS.slice(0, 5).map((core) => (
                <button
                  key={core.idPrefix}
                  type="button"
                  className={`chip ${selectedLawId?.startsWith(core.idPrefix) ? 'active' : ''}`}
                  onClick={() => handleCoreLawClick(core.idPrefix, core.title)}
                >
                  {core.label}
                </button>
              ))}
            </div>
          </div>

          {!isSvgMode && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <select
                className="select-box"
                value={layoutKind}
                onChange={(e) => setLayoutKind(e.target.value as LayoutKind)}
              >
                <option value="cose">力学ネットワーク (CoSE)</option>
                <option value="concentric">ハブ中心 (同心円)</option>
                <option value="breadthfirst">階層ツリー</option>
              </select>

              {graphMode === 'intra' && (
                <button
                  type="button"
                  className={`chip ${hideIsolated ? 'active' : ''}`}
                  onClick={() => setHideIsolated((prev) => !prev)}
                  title="他の条文との参照関係がない孤立ノードを非表示にして描画を高速化します"
                >
                  参照ありのみ
                </button>
              )}

              {graphMode === 'macro' && (
                <button
                  type="button"
                  className={`chip ${!macroShowAll ? 'active' : ''}`}
                  onClick={() => setMacroShowAll((prev) => !prev)}
                >
                  {macroShowAll ? '全体トップ' : '選択法令の周辺'}
                </button>
              )}

              <form onSubmit={handleFocusNodeByQuery} style={{ display: 'flex', gap: '0.35rem' }}>
                <div className="input-box">
                  <Search size={14} color="#94a3b8" />
                  <input
                    type="text"
                    placeholder={
                      graphMode === 'macro' ? '法令名でフォーカス...' : '条文へフォーカス (例: 90)'
                    }
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                  />
                </div>
              </form>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleZoomBy(0.8)}
                  title="縮小"
                  aria-label="縮小"
                >
                  <ZoomOut size={14} />
                  －
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleZoomBy(1.25)}
                  title="拡大"
                  aria-label="拡大"
                >
                  <ZoomIn size={14} />
                  ＋
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => cyRef.current?.fit(undefined, 30)}
                  title="全体表示"
                >
                  <Maximize2 size={14} />
                  Fit
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="graph-canvas-wrap">
          {!isSvgMode ? (
            <div ref={containerRef} className="graph-canvas" />
          ) : graphMode === 'treemap' && articles.length > 0 ? (
            <LawTreemapView
              articles={articles}
              selectedArticleNum={focusedArticleNum}
              onSelectArticle={(artNum) => setFocusedArticleNum(artNum)}
            />
          ) : graphMode === 'genome' && articles.length > 0 ? (
            <ArticleGenomeView
              articles={articles}
              focusedArticleNum={focusedArticleNum}
              onSelectArticle={(artNum) => setFocusedArticleNum(artNum)}
            />
          ) : graphMode === 'cascade' && macroData && macroData.nodes.length > 0 ? (
            <LawCascadeView
              macroData={macroData}
              selectedLawId={selectedLawId}
              onSelectLawNode={(node) =>
                setSelectedNodeInfo({
                  id: node.lawId,
                  label: node.lawTitle,
                  title: node.lawTitle,
                  hierarchy_path: `${node.lawType} ・ ${node.lawNum}`,
                  kind: 'macro',
                  targetLawId: node.lawId,
                  targetArticleNum: null,
                  inDegree: node.inWeight,
                  outDegree: node.outWeight,
                })
              }
            />
          ) : null}

          {effectiveLoading && (
            <div className="graph-overlay">
              {isLawLevelMode
                ? '法令間エコシステムマップを読み込み中...'
                : 'ネットワークデータを構築中...'}
            </div>
          )}
          {!effectiveLoading && effectiveError && (
            <div className="graph-overlay">
              <div className="error-banner">{effectiveError}</div>
            </div>
          )}
          {!effectiveLoading && !effectiveError && !hasRenderableView && (
            <div className="graph-overlay">
              {isLawLevelMode
                ? '他法令参照データが見つからないか、法令間リンクがありません（旧形式のデータセットである可能性があります）。'
                : graphMode === 'ego'
                  ? selectedLawId
                    ? 'エゴネットワークの中心となる条文がありません'
                    : '左上のリストから法令を選択してください'
                  : selectedLawId
                    ? '表示する条文ノードがありません'
                    : '左上のリストから法令を選択してください'}
            </div>
          )}
        </div>
      </div>

      <aside className="graph-inspector">
        <div>
          <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.95rem' }}>
            {graphMode === 'cascade'
              ? '法体系カスケード統計'
              : graphMode === 'macro'
                ? '法令間エコシステム統計'
                : graphMode === 'treemap'
                  ? '階層ヒートマップ統計'
                  : graphMode === 'genome'
                    ? '条文ゲノム統計'
                    : graphMode === 'ego'
                      ? '他法令 1-hop エゴ統計'
                      : '法令グラフ統計'}
          </h3>
          <div className="chip-row">
            <span className="chip">
              {isLawLevelMode ? '法令ノード' : '条文ノード'}:{' '}
              {isSvgMode
                ? isLawLevelMode
                  ? macroData?.nodes.length ?? 0
                  : articles.length
                : graph.stats.nodeCount}
              {!isSvgMode && graph.stats.nodeCount < graph.stats.totalNodeCount
                ? ` / ${graph.stats.totalNodeCount}`
                : ''}
            </span>
            <span className="chip active">
              参照エッジ:{' '}
              {isSvgMode
                ? isLawLevelMode
                  ? macroData?.edges.length ?? 0
                  : intraGraph.stats.edgeCount
                : graph.stats.edgeCount}
            </span>
          </div>
          {!isSvgMode && graph.stats.topHub && (
            <div style={{ marginTop: '0.6rem', fontSize: '0.82rem', color: '#cbd5e1' }}>
              最多被参照ハブ:{' '}
              <button
                type="button"
                className="chip amber"
                onClick={() => {
                  const hubId = graph.stats.topHub!.article_num;
                  if (!isLawLevelMode) {
                    setFocusedArticleNum(hubId);
                  }
                  const cy = cyRef.current;
                  const node = cy?.getElementById(hubId);
                  if (cy && node && node.nonempty()) {
                    highlightNode(cy, node as NodeSingular);
                    cy.animate({ center: { eles: node }, zoom: 1.4, duration: 300 });
                  }
                }}
              >
                {graphMode === 'macro'
                  ? `${graph.stats.topHub.title} (${graph.stats.topHub.inDegree}件)`
                  : `第${graph.stats.topHub.article_num}条 (${graph.stats.topHub.inDegree}件)`}
              </button>
            </div>
          )}
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', width: '100%' }} />

        {isLawLevelMode && selectedNodeInfo ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                {selectedNodeInfo.hierarchy_path}
              </div>
              <h4 style={{ margin: '0.25rem 0', fontSize: '0.98rem' }}>{selectedNodeInfo.title}</h4>
              <div className="chip-row" style={{ marginTop: '0.35rem' }}>
                <span className="chip amber">他法令からの被参照: {selectedNodeInfo.inDegree}</span>
                <span className="chip active">他法令への参照: {selectedNodeInfo.outDegree}</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const nextId = selectedNodeInfo.targetLawId ?? selectedNodeInfo.id;
                  onSelectLaw(nextId);
                  setGraphMode('intra');
                }}
              >
                条文グラフへ切替
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onOpenInViewer(selectedNodeInfo.targetLawId ?? selectedNodeInfo.id)}
              >
                <BookOpen size={14} />
                ビューワーで開く
              </button>
            </div>
          </div>
        ) : graphMode === 'ego' &&
          selectedNodeInfo &&
          (selectedNodeInfo.kind === 'ext-out' || selectedNodeInfo.kind === 'ext-in') ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                {selectedNodeInfo.hierarchy_path}
              </div>
              <h4 style={{ margin: '0.25rem 0', fontSize: '0.98rem' }}>{selectedNodeInfo.title}</h4>
              <span className={`chip ${selectedNodeInfo.kind === 'ext-in' ? 'emerald' : 'amber'}`}>
                {selectedNodeInfo.kind === 'ext-in' ? '他法令からの被参照元' : '他法令への参照先'}
              </span>
            </div>
            {selectedNodeInfo.targetLawId && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() =>
                    onOpenInViewer(
                      selectedNodeInfo.targetLawId!,
                      selectedNodeInfo.targetArticleNum ?? undefined,
                    )
                  }
                >
                  <BookOpen size={14} />
                  ビューワーで開く
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onSelectLaw(
                      selectedNodeInfo.targetLawId!,
                      selectedNodeInfo.targetArticleNum ?? undefined,
                    );
                    setGraphMode('intra');
                  }}
                >
                  この法令のグラフへ切替
                </button>
              </div>
            )}
          </div>
        ) : inspectorArticle ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                {inspectorArticle.hierarchy_path}
              </div>
              <h4 style={{ margin: '0.25rem 0', fontSize: '0.98rem' }}>
                {inspectorArticle.title}
              </h4>
            </div>

            {graphMode === 'ego' &&
              selectedNodeInfo?.kind === 'local' &&
              selectedNodeInfo.targetArticleNum && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setFocusedArticleNum(selectedNodeInfo.targetArticleNum)}
                >
                  この条文をエゴ中心にする
                </button>
              )}

            <button
              type="button"
              className="btn primary"
              onClick={() =>
                selectedLawId && onOpenInViewer(selectedLawId, inspectorArticle.article_num)
              }
            >
              <BookOpen size={14} />
              ビューワーで条文を読む
            </button>

            <div>
              <div style={{ fontSize: '0.8rem', color: '#38bdf8', marginBottom: '0.35rem' }}>
                参照先 Outbound ({inspectorArticle.outbound_references.length})
              </div>
              <div className="chip-row">
                {inspectorArticle.outbound_references.length === 0 ? (
                  <span style={{ fontSize: '0.78rem', color: '#64748b' }}>なし</span>
                ) : (
                  inspectorArticle.outbound_references.map((ref) => {
                    const target = parseRefArticleKey(ref);
                    const valid = target && articleNumSet.has(target);
                    return (
                      <button
                        key={ref}
                        type="button"
                        className={`chip ${valid ? 'active' : ''}`}
                        disabled={!valid}
                        onClick={() => {
                          if (!target) return;
                          if (graphMode === 'intra' || isSvgMode) setFocusedArticleNum(target);
                          const node = cyRef.current?.getElementById(target);
                          if (cyRef.current && node && node.nonempty()) {
                            highlightNode(cyRef.current, node as NodeSingular);
                          }
                        }}
                      >
                        {ref}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.8rem', color: '#fbbf24', marginBottom: '0.35rem' }}>
                被参照元 Inbound ({inspectorArticle.inbound_references.length})
              </div>
              <div className="chip-row">
                {inspectorArticle.inbound_references.length === 0 ? (
                  <span style={{ fontSize: '0.78rem', color: '#64748b' }}>なし</span>
                ) : (
                  inspectorArticle.inbound_references.map((ref) => {
                    const target = parseRefArticleKey(ref);
                    const valid = target && articleNumSet.has(target);
                    return (
                      <button
                        key={ref}
                        type="button"
                        className={`chip ${valid ? 'amber' : ''}`}
                        disabled={!valid}
                        onClick={() => {
                          if (!target) return;
                          if (graphMode === 'intra' || isSvgMode) setFocusedArticleNum(target);
                          const node = cyRef.current?.getElementById(target);
                          if (cyRef.current && node && node.nonempty()) {
                            highlightNode(cyRef.current, node as NodeSingular);
                          }
                        }}
                      >
                        {ref}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {(inspectorArticle.external_references?.length ?? 0) > 0 && (
              <div>
                <div style={{ fontSize: '0.8rem', color: '#fbbf24', marginBottom: '0.35rem' }}>
                  他法令参照 ({inspectorArticle.external_references?.length ?? 0})
                </div>
                <div className="chip-row">
                  {(inspectorArticle.external_references ?? []).map((ref) => {
                    const parsed = parseExternalReference(ref, lawTitleMap);
                    const hasLaw = lawTitleMap.has(parsed.lawId);
                    return hasLaw ? (
                      <button
                        key={ref}
                        type="button"
                        className="chip amber"
                        onClick={() =>
                          onOpenInViewer(parsed.lawId, parsed.articleNum ?? undefined)
                        }
                      >
                        {parsed.label}
                      </button>
                    ) : (
                      <span key={ref} className="chip amber">
                        {parsed.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {graphMode === 'ego' && externalInbound.length > 0 && (
              <div>
                <div style={{ fontSize: '0.8rem', color: '#34d399', marginBottom: '0.35rem' }}>
                  他法令被参照元 ({externalInbound.length})
                </div>
                <div className="chip-row">
                  {externalInbound.map((hit) => (
                    <button
                      key={`${hit.law_id}::${hit.article_num}`}
                      type="button"
                      className="chip emerald"
                      onClick={() => onOpenInViewer(hit.law_id, hit.article_num)}
                    >
                      {hit.law_title} 第{hit.article_num.replace(/_/g, 'の')}条
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="empty-state" style={{ padding: '1rem 0' }}>
            {isLawLevelMode
              ? '法令ノードをクリックすると、法令情報・リンク統計が表示されます。'
              : 'グラフまたはタイル・バーをクリックすると、条文リンク・トレーサーが表示されます。'}
            <br />
            <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
              {graphMode === 'ego'
                ? '青 = 自法令 / 琥珀 = 他法令参照先 / 緑 = 他法令被参照元'
                : graphMode === 'cascade'
                  ? '左→右: 憲法 / 法律 / 政令・勅令 / 府省令 / 規則'
                  : '青 = 参照先 / 琥珀 = 被参照元'}
            </span>
          </div>
        )}
      </aside>
    </div>
  );
}
