import { BookOpen } from 'lucide-react';
import {
  formatShortArticleLabel,
  type LawGraphResult,
  parseExternalReference,
  parseRefArticleKey,
} from '../lib/graphBuilder';
import type { GraphMode, SelectedNodeInfo } from '../lib/cytoscapeConfig';
import type { ArticleSummary, ExternalInboundHit, MacroGraphData } from '../lib/types';

export interface GraphInspectorProps {
  graphMode: GraphMode;
  isLawLevelMode: boolean;
  isSvgMode: boolean;
  selectedLawId: string | null;
  articlesCount: number;
  macroData: MacroGraphData | null;
  graphStats: LawGraphResult['stats'];
  intraEdgeCount: number;
  selectedNodeInfo: SelectedNodeInfo | null;
  inspectorArticle: ArticleSummary | null;
  articleNumSet: ReadonlySet<string>;
  lawTitleMap: ReadonlyMap<string, string>;
  externalInbound: ExternalInboundHit[];
  onFocusTopHub: () => void;
  onSwitchToIntraLaw: (lawId: string, articleNum?: string) => void;
  onOpenInViewer: (lawId: string, articleNum?: string) => void;
  onFocusArticle: (articleNum: string) => void;
  onSetEgoCenter: (articleNum: string) => void;
}

export function GraphInspector({
  graphMode,
  isLawLevelMode,
  isSvgMode,
  selectedLawId,
  articlesCount,
  macroData,
  graphStats,
  intraEdgeCount,
  selectedNodeInfo,
  inspectorArticle,
  articleNumSet,
  lawTitleMap,
  externalInbound,
  onFocusTopHub,
  onSwitchToIntraLaw,
  onOpenInViewer,
  onFocusArticle,
  onSetEgoCenter,
}: GraphInspectorProps) {
  const heading =
    graphMode === 'cascade'
      ? '法体系カスケード統計'
      : graphMode === 'macro'
        ? '法令間エコシステム統計'
        : graphMode === 'treemap'
          ? '階層ヒートマップ統計'
          : graphMode === 'genome'
            ? '条文ゲノム統計'
            : graphMode === 'ego'
              ? '他法令 1-hop エゴ統計'
              : '法令グラフ統計';

  const nodeCount = isSvgMode
    ? isLawLevelMode
      ? macroData?.nodes.length ?? 0
      : articlesCount
    : graphStats.nodeCount;

  const edgeCount = isSvgMode
    ? isLawLevelMode
      ? macroData?.edges.length ?? 0
      : intraEdgeCount
    : graphStats.edgeCount;

  return (
    <aside className="graph-inspector">
      <div>
        <h3 className="graph-inspector-heading">{heading}</h3>
        <div className="chip-row">
          <span className="chip">
            {isLawLevelMode ? '法令ノード' : '条文ノード'}: {nodeCount}
            {!isSvgMode && graphStats.nodeCount < graphStats.totalNodeCount
              ? ` / ${graphStats.totalNodeCount}`
              : ''}
          </span>
          <span className="chip active">参照エッジ: {edgeCount}</span>
        </div>
        {!isSvgMode && graphStats.topHub && (
          <div className="graph-hub-row">
            最多被参照ハブ:{' '}
            <button type="button" className="chip amber" onClick={onFocusTopHub}>
              {graphMode === 'macro'
                ? `${graphStats.topHub.title} (${graphStats.topHub.inDegree}件)`
                : `${formatShortArticleLabel(graphStats.topHub.article_num)} (${graphStats.topHub.inDegree}件)`}
            </button>
          </div>
        )}
      </div>

      <hr className="graph-inspector-divider" />

      {isLawLevelMode && selectedNodeInfo ? (
        <div className="graph-inspector-section">
          <div>
            <div className="graph-inspector-path">{selectedNodeInfo.hierarchy_path}</div>
            <h4 className="graph-inspector-title">{selectedNodeInfo.title}</h4>
            <div className="chip-row graph-inspector-chips">
              <span className="chip amber">他法令からの被参照: {selectedNodeInfo.inDegree}</span>
              <span className="chip active">他法令への参照: {selectedNodeInfo.outDegree}</span>
            </div>
          </div>
          <div className="graph-inspector-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => onSwitchToIntraLaw(selectedNodeInfo.targetLawId ?? selectedNodeInfo.id)}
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
        <div className="graph-inspector-section">
          <div>
            <div className="graph-inspector-path">{selectedNodeInfo.hierarchy_path}</div>
            <h4 className="graph-inspector-title">{selectedNodeInfo.title}</h4>
            <span className={`chip ${selectedNodeInfo.kind === 'ext-in' ? 'emerald' : 'amber'}`}>
              {selectedNodeInfo.kind === 'ext-in' ? '他法令からの被参照元' : '他法令への参照先'}
            </span>
          </div>
          {selectedNodeInfo.targetLawId && (
            <div className="graph-inspector-actions">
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
                onClick={() =>
                  onSwitchToIntraLaw(
                    selectedNodeInfo.targetLawId!,
                    selectedNodeInfo.targetArticleNum ?? undefined,
                  )
                }
              >
                この法令のグラフへ切替
              </button>
            </div>
          )}
        </div>
      ) : inspectorArticle ? (
        <div className="graph-inspector-section">
          <div>
            <div className="graph-inspector-path">{inspectorArticle.hierarchy_path}</div>
            <h4 className="graph-inspector-title">{inspectorArticle.title}</h4>
          </div>

          {graphMode === 'ego' &&
            selectedNodeInfo?.kind === 'local' &&
            selectedNodeInfo.targetArticleNum && (
              <button
                type="button"
                className="btn"
                onClick={() => onSetEgoCenter(selectedNodeInfo.targetArticleNum!)}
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
            <div className="graph-ref-heading graph-ref-heading-out">
              参照先 Outbound ({inspectorArticle.outbound_references.length})
            </div>
            <div className="chip-row">
              {inspectorArticle.outbound_references.length === 0 ? (
                <span className="graph-empty-note">なし</span>
              ) : (
                inspectorArticle.outbound_references.map((ref) => {
                  const target = parseRefArticleKey(ref);
                  const valid = target !== null && articleNumSet.has(target);
                  return (
                    <button
                      key={ref}
                      type="button"
                      className={`chip ${valid ? 'active' : ''}`}
                      disabled={!valid}
                      onClick={() => {
                        if (target) onFocusArticle(target);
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
            <div className="graph-ref-heading graph-ref-heading-in">
              被参照元 Inbound ({inspectorArticle.inbound_references.length})
            </div>
            <div className="chip-row">
              {inspectorArticle.inbound_references.length === 0 ? (
                <span className="graph-empty-note">なし</span>
              ) : (
                inspectorArticle.inbound_references.map((ref) => {
                  const target = parseRefArticleKey(ref);
                  const valid = target !== null && articleNumSet.has(target);
                  return (
                    <button
                      key={ref}
                      type="button"
                      className={`chip ${valid ? 'amber' : ''}`}
                      disabled={!valid}
                      onClick={() => {
                        if (target) onFocusArticle(target);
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
              <div className="graph-ref-heading graph-ref-heading-in">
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
              <div className="graph-ref-heading graph-ref-heading-ext-in">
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
                    {hit.law_title} {formatShortArticleLabel(hit.article_num)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="empty-state graph-inspector-empty">
          {isLawLevelMode
            ? '法令ノードをクリックすると、法令情報・リンク統計が表示されます。'
            : 'グラフまたはタイル・バーをクリックすると、条文リンク・トレーサーが表示されます。'}
          <br />
          <span className="graph-inspector-legend-note">
            {graphMode === 'ego'
              ? '青 = 自法令 / 琥珀 = 他法令参照先 / 緑 = 他法令被参照元'
              : graphMode === 'cascade'
                ? '左→右: 憲法 / 法律 / 政令・勅令 / 府省令 / 規則'
                : '青 = 参照先 / 琥珀 = 被参照元'}
          </span>
        </div>
      )}
    </aside>
  );
}
