import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import { Maximize2, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CORE_LAWS } from '../lib/constants';
import {
  buildCytoscapeLayout,
  buildCytoscapeStylesheet,
  clearCytoscapeHighlight,
  extractSelectedNodeInfo,
  type GraphMode,
  highlightCytoscapeNode,
  type LayoutKind,
  type SelectedNodeInfo,
} from '../lib/cytoscapeConfig';
import {
  buildCrossLawEgoElements,
  buildLawGraphElements,
  buildMacroGraphElements,
  formatShortArticleLabel,
  hasIntraLawEdges,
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
import { GraphInspector } from './GraphInspector';
import { LawCascadeView } from './LawCascadeView';
import { LawTreemapView } from './LawTreemapView';

interface GraphTabProps {
  catalog: LawCatalogEntry[];
  selectedLawId: string | null;
  selectedArticleNum: string | null;
  onSelectLaw: (lawId: string, articleNum?: string) => void;
  onOpenInViewer: (lawId: string, articleNum?: string) => void;
}

const GRAPH_MODE_OPTIONS: { mode: GraphMode; label: string }[] = [
  { mode: 'intra', label: '法令内' },
  { mode: 'ego', label: '他法令1-hop' },
  { mode: 'macro', label: '法令間マップ' },
  { mode: 'treemap', label: '階層マップ' },
  { mode: 'genome', label: '条文ゲノム' },
  { mode: 'cascade', label: '法体系フロー' },
];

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
  const [articleRetryTick, setArticleRetryTick] = useState(0);

  const [externalInbound, setExternalInbound] = useState<ExternalInboundHit[]>([]);
  const [egoLoading, setEgoLoading] = useState(false);

  const [macroData, setMacroData] = useState<MacroGraphData | null>(null);
  const [macroLoaded, setMacroLoaded] = useState(false);
  const [macroLoading, setMacroLoading] = useState(false);
  const [macroError, setMacroError] = useState<string | null>(null);

  const [layoutKind, setLayoutKind] = useState<LayoutKind>('cose');
  const [hideIsolated, setHideIsolated] = useState(false);
  const [nodeSearch, setNodeSearch] = useState('');
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);
  const [focusedArticleNum, setFocusedArticleNum] = useState<string | null>(selectedArticleNum);
  const [selectedNodeInfo, setSelectedNodeInfo] = useState<SelectedNodeInfo | null>(null);

  const graphModeRef = useRef<GraphMode>(graphMode);
  graphModeRef.current = graphMode;
  const focusedArticleNumRef = useRef<string | null>(focusedArticleNum);
  focusedArticleNumRef.current = focusedArticleNum;

  const lawTitleMap = useMemo(
    () => new Map(catalog.map((l) => [l.law_id, l.law_title])),
    [catalog],
  );

  useEffect(() => {
    setFocusedArticleNum(selectedArticleNum);
  }, [selectedArticleNum]);

  useEffect(() => {
    setSelectedNodeInfo(null);
    setSearchFeedback(null);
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
          const uniqueCount = new Set(list.map((a) => a.article_num.trim()).filter(Boolean)).size;
          setHideIsolated(uniqueCount > 180 && hasIntraLawEdges(list));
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
  }, [selectedLawId, articleRetryTick]);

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

  useEffect(() => {
    const container = containerRef.current;
    if (isSvgMode || !container || graph.nodes.length === 0) {
      cyRef.current?.destroy();
      cyRef.current = null;
      return;
    }

    let disposed = false;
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
      style: buildCytoscapeStylesheet(isDenseGraph),
      layout: buildCytoscapeLayout(layoutKind, graph.nodes.length, animate),
    });

    const isCyAlive = () =>
      !disposed && (typeof cy.destroyed !== 'function' || !cy.destroyed());

    cy.on('tap', 'node', (evt) => {
      const node = evt.target as NodeSingular;
      setSelectedNodeInfo(extractSelectedNodeInfo(node));
      if (graphModeRef.current === 'intra') {
        setFocusedArticleNum(node.id());
      }
      highlightCytoscapeNode(cy, node);
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        clearCytoscapeHighlight(cy);
        setSelectedNodeInfo(null);
      }
    });

    const initialFocus = focusedArticleNumRef.current;
    if (graphModeRef.current !== 'macro' && initialFocus) {
      const targetNode = cy.getElementById(initialFocus);
      if (targetNode.nonempty()) {
        highlightCytoscapeNode(cy, targetNode as NodeSingular);
      }
    }

    cy.resize();
    cy.one('layoutstop', () => {
      if (!isCyAlive()) return;
      cy.resize();
      cy.fit(undefined, 30);
    });

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!isCyAlive()) return;
            cy.resize();
          })
        : null;
    observer?.observe(container);

    cyRef.current = cy;
    return () => {
      disposed = true;
      observer?.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [graph, layoutKind, isSvgMode]);

  // 外部からの selectedArticleNum / focusedArticleNum 変更時に Cytoscape を再生成せずハイライト同期する
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || isSvgMode || graphMode === 'macro' || !focusedArticleNum) return;
    const targetNode = cy.getElementById(focusedArticleNum);
    if (targetNode.nonempty()) {
      highlightCytoscapeNode(cy, targetNode as NodeSingular);
    }
  }, [focusedArticleNum, graphMode, isSvgMode]);

  const handleFocusNodeByQuery = (e: React.FormEvent) => {
    e.preventDefault();
    const cy = cyRef.current;
    const rawQuery = nodeSearch.trim();
    const q = rawQuery.toLowerCase();
    if (!cy || !q) return;

    if (graphMode === 'macro') {
      const hit = macroData?.nodes.find(
        (n) => n.law_id.toLowerCase() === q || n.law_title.toLowerCase().includes(q),
      );
      if (!hit) {
        setSearchFeedback(`「${rawQuery}」に一致する法令が見つかりません`);
        return;
      }
      const node = cy.getElementById(hit.law_id);
      if (node.nonempty()) {
        const singular = node as NodeSingular;
        setSearchFeedback(null);
        setSelectedNodeInfo(extractSelectedNodeInfo(singular));
        highlightCytoscapeNode(cy, singular);
        cy.animate({ center: { eles: singular }, zoom: 1.3, duration: 300 });
      } else {
        setSearchFeedback(`「${hit.law_title}」は現在の表示範囲に含まれていません`);
      }
      return;
    }

    const hit = articles.find(
      (a) =>
        a.article_num.toLowerCase() === q ||
        a.title.toLowerCase().includes(q) ||
        formatShortArticleLabel(a.article_num).includes(q),
    );
    if (!hit) {
      setSearchFeedback(`「${rawQuery}」に一致する条文が見つかりません`);
      return;
    }

    const node = cy.getElementById(hit.article_num);
    if (node.nonempty()) {
      setSearchFeedback(null);
      setFocusedArticleNum(hit.article_num);
      highlightCytoscapeNode(cy, node as NodeSingular);
      cy.animate({ center: { eles: node }, zoom: 1.4, duration: 300 });
    } else if (graphMode === 'intra' && hideIsolated) {
      setSearchFeedback(
        `${formatShortArticleLabel(hit.article_num)}は孤立ノードのため非表示です（「参照ありのみ」を解除してください）`,
      );
    } else {
      setSearchFeedback(`「${hit.title}」は現在のグラフに表示されていません`);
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

  const handleFocusTopHub = () => {
    if (!graph.stats.topHub) return;
    const hubId = graph.stats.topHub.article_num;
    if (!isLawLevelMode) {
      setFocusedArticleNum(hubId);
    }
    const cy = cyRef.current;
    const node = cy?.getElementById(hubId);
    if (cy && node && node.nonempty()) {
      const singular = node as NodeSingular;
      highlightCytoscapeNode(cy, singular);
      if (graphMode === 'macro') {
        setSelectedNodeInfo(extractSelectedNodeInfo(singular));
      }
      cy.animate({ center: { eles: singular }, zoom: 1.4, duration: 300 });
    }
  };

  const handleFocusInspectorArticle = (target: string) => {
    if (graphMode === 'intra' || isSvgMode) setFocusedArticleNum(target);
    const cy = cyRef.current;
    const node = cy?.getElementById(target);
    if (cy && node && node.nonempty()) {
      highlightCytoscapeNode(cy, node as NodeSingular);
    }
  };

  const handleRetry = () => {
    if (isLawLevelMode) {
      setMacroError(null);
      setMacroLoaded(false);
    } else {
      setArticleRetryTick((c) => c + 1);
    }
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
          <div className="graph-toolbar-group">
            <div
              className="segmented graph-mode-segmented"
              role="group"
              aria-label="グラフ表示モード"
            >
              {GRAPH_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  className={graphMode === opt.mode ? 'active' : ''}
                  aria-pressed={graphMode === opt.mode}
                  onClick={() => setGraphMode(opt.mode)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              className="select-box"
              aria-label="対象法令"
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
              {CORE_LAWS.slice(0, 5).map((core) => {
                const isActive = Boolean(selectedLawId?.startsWith(core.idPrefix));
                return (
                  <button
                    key={core.idPrefix}
                    type="button"
                    className={`chip ${isActive ? 'active' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => handleCoreLawClick(core.idPrefix, core.title)}
                  >
                    {core.label}
                  </button>
                );
              })}
            </div>
          </div>

          {!isSvgMode && (
            <div className="graph-toolbar-group">
              <select
                className="select-box"
                aria-label="グラフレイアウト"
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
                  aria-pressed={hideIsolated}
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
                  aria-pressed={!macroShowAll}
                  onClick={() => setMacroShowAll((prev) => !prev)}
                >
                  {macroShowAll ? '全体トップ' : '選択法令の周辺'}
                </button>
              )}

              <form onSubmit={handleFocusNodeByQuery} className="graph-search-form">
                <div className="input-box">
                  <Search size={14} color="#94a3b8" />
                  <input
                    type="text"
                    aria-label={graphMode === 'macro' ? '法令名でフォーカス' : '条文へフォーカス'}
                    placeholder={
                      graphMode === 'macro' ? '法令名でフォーカス...' : '条文へフォーカス (例: 90)'
                    }
                    value={nodeSearch}
                    onChange={(e) => {
                      setNodeSearch(e.target.value);
                      if (searchFeedback) setSearchFeedback(null);
                    }}
                  />
                </div>
              </form>

              <div className="graph-zoom-group">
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

          {searchFeedback && !isSvgMode && (
            <div className="graph-search-status" role="status">
              {searchFeedback}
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
            <div className="graph-overlay graph-overlay-interactive">
              <div className="graph-error-box">
                <div className="error-banner">{effectiveError}</div>
                <button type="button" className="btn" onClick={handleRetry}>
                  再試行
                </button>
              </div>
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

      <GraphInspector
        graphMode={graphMode}
        isLawLevelMode={isLawLevelMode}
        isSvgMode={isSvgMode}
        selectedLawId={selectedLawId}
        articlesCount={articles.length}
        macroData={macroData}
        graphStats={graph.stats}
        intraEdgeCount={intraGraph.stats.edgeCount}
        selectedNodeInfo={selectedNodeInfo}
        inspectorArticle={inspectorArticle}
        articleNumSet={articleNumSet}
        lawTitleMap={lawTitleMap}
        externalInbound={externalInbound}
        onFocusTopHub={handleFocusTopHub}
        onSwitchToIntraLaw={(lawId, articleNum) => {
          onSelectLaw(lawId, articleNum);
          setGraphMode('intra');
        }}
        onOpenInViewer={onOpenInViewer}
        onFocusArticle={handleFocusInspectorArticle}
        onSetEgoCenter={(articleNum) => setFocusedArticleNum(articleNum)}
      />
    </div>
  );
}
