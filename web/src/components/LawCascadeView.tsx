import { useEffect, useId, useMemo, useState } from 'react';
import type { MacroGraphData } from '../lib/types';
import {
  buildLawCascadeLayout,
  type CascadeLink,
  type CascadeNode,
} from '../lib/vizLayouts';
import { sanitizeSvgId, truncateForSvgWidth } from '../lib/vizTheme';

interface LawCascadeViewProps {
  macroData: MacroGraphData;
  selectedLawId: string | null;
  onSelectLawNode: (node: CascadeNode) => void;
}

const SVG_W = 960;
const SVG_H = 520;

export function LawCascadeView({
  macroData,
  selectedLawId,
  onSelectLawNode,
}: LawCascadeViewProps) {
  const rawId = useId();
  const svgPrefix = sanitizeSvgId(rawId);

  const [focusMode, setFocusMode] = useState(true);
  const [includeSameTier, setIncludeSameTier] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredLink, setHoveredLink] = useState<CascadeLink | null>(null);

  useEffect(() => {
    setHoveredNodeId(null);
    setHoveredLink(null);
  }, [macroData, selectedLawId, focusMode, includeSameTier]);

  const layout = useMemo(
    () =>
      buildLawCascadeLayout(macroData, focusMode ? selectedLawId : null, SVG_W, SVG_H, {
        includeSameTier,
      }),
    [macroData, focusMode, selectedLawId, includeSameTier],
  );

  const nodeById = useMemo(
    () => new Map(layout.nodes.map((n) => [n.lawId, n])),
    [layout.nodes],
  );

  const activeNodeId = hoveredNodeId ?? layout.focusedLawId;
  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeNodeId) return set;
    set.add(activeNodeId);
    for (const l of layout.links) {
      if (l.sourceId === activeNodeId) set.add(l.targetId);
      if (l.targetId === activeNodeId) set.add(l.sourceId);
    }
    return set;
  }, [activeNodeId, layout.links]);

  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) ?? null : null;

  const activateLink = (link: CascadeLink) => {
    const targetNode = nodeById.get(link.targetId) ?? nodeById.get(link.sourceId);
    if (targetNode) {
      onSelectLawNode(targetNode);
    }
  };

  return (
    <div className="viz-stage">
      <div className="viz-subbar">
        <div className="viz-controls-row">
          <div
            className="segmented viz-segmented-2"
            role="group"
            aria-label="法体系フロー表示範囲"
          >
            <button
              type="button"
              className={focusMode ? 'active' : ''}
              aria-pressed={focusMode}
              onClick={() => setFocusMode(true)}
            >
              選択法令の委任系統
            </button>
            <button
              type="button"
              className={!focusMode ? 'active' : ''}
              aria-pressed={!focusMode}
              onClick={() => setFocusMode(false)}
            >
              全法体系トップ
            </button>
          </div>
          <button
            type="button"
            className={`chip ${includeSameTier ? 'active' : ''}`}
            aria-pressed={includeSameTier}
            onClick={() => setIncludeSameTier((prev) => !prev)}
          >
            同種別間リンク
          </button>
        </div>

        <div className="chip-row">
          <span className="chip">法令ノード: {layout.stats.nodeCount}</span>
          <span className="chip active">委任・参照フロー: {layout.stats.linkCount}</span>
          {layout.hiddenSameTierCount > 0 && !includeSameTier && (
            <span className="viz-hint">
              ※同種別間リンク {layout.hiddenSameTierCount}件を非表示中
            </span>
          )}
          {layout.fallbackToGlobal && focusMode && (
            <span className="viz-hint">※選択法令はマクロ上位外のため全体トップを表示中</span>
          )}
        </div>
      </div>

      <div className="viz-svg-wrap">
        <svg
          className="viz-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label="法体系カスケードフロー図"
        >
          <defs>
            {layout.tiers.map((tier) => (
              <marker
                key={`marker-${tier.tier}`}
                id={`${svgPrefix}-arrow-${tier.tier}`}
                markerWidth="8"
                markerHeight="6"
                refX="7"
                refY="3"
                orient="auto"
                markerUnits="userSpaceOnUse"
              >
                <path d="M 0 0 L 8 3 L 0 6 Z" fill={tier.color} />
              </marker>
            ))}
            {layout.nodes.map((node, idx) => (
              <clipPath key={`clip-node-${node.lawId}`} id={`${svgPrefix}-node-${idx}`}>
                <rect
                  x={node.x + 8}
                  y={node.y + 1}
                  width={Math.max(0, node.width - 12)}
                  height={Math.max(0, node.height - 2)}
                />
              </clipPath>
            ))}
          </defs>

          {/* Tier column guides and headers */}
          {layout.tiers.map((tier) => (
            <g key={tier.tier}>
              <rect
                x={tier.x - 6}
                y={34}
                width={tier.width + 12}
                height={SVG_H - 44}
                rx={6}
                fill="rgba(15, 23, 42, 0.35)"
                stroke="rgba(148, 163, 184, 0.12)"
                strokeWidth={1}
              />
              <text
                x={tier.x + tier.width / 2}
                y={22}
                textAnchor="middle"
                fill={tier.color}
                fontSize={12}
                fontWeight={700}
              >
                {tier.label}
              </text>
            </g>
          ))}

          {/* Ribbons */}
          <g fill="none">
            {layout.links.map((link) => {
              const sourceTier = nodeById.get(link.sourceId)?.tier ?? 0;
              const isHighlighted =
                hoveredLink?.id === link.id ||
                (hoveredNodeId !== null &&
                  (link.sourceId === hoveredNodeId || link.targetId === hoveredNodeId));
              const isDimmed =
                hoveredLink !== null
                  ? hoveredLink.id !== link.id
                  : hoveredNodeId !== null
                    ? !isHighlighted
                    : false;
              return (
                <path
                  key={link.id}
                  d={link.path}
                  role="button"
                  tabIndex={0}
                  aria-label={`${link.sourceTitle} から ${link.targetTitle} への参照 (${link.weight}件)`}
                  className="viz-interactive"
                  stroke={link.color}
                  strokeWidth={link.strokeWidth}
                  strokeOpacity={
                    isHighlighted ? 0.85 : isDimmed ? 0.08 : link.isFocusEdge ? 0.62 : 0.34
                  }
                  strokeDasharray={link.isSameTier ? '4 3' : undefined}
                  markerEnd={`url(#${svgPrefix}-arrow-${sourceTier})`}
                  onMouseEnter={() => setHoveredLink(link)}
                  onMouseLeave={() => setHoveredLink(null)}
                  onFocus={() => setHoveredLink(link)}
                  onBlur={() => setHoveredLink((prev) => (prev?.id === link.id ? null : prev))}
                  onClick={() => activateLink(link)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      activateLink(link);
                    }
                  }}
                >
                  <title>{`${link.sourceTitle} → ${link.targetTitle}（参照件数: ${link.weight}件）`}</title>
                </path>
              );
            })}
          </g>

          {/* Law nodes */}
          {layout.nodes.map((node, idx) => {
            const isDimmed = hoveredNodeId !== null && !connectedIds.has(node.lawId);
            const label = truncateForSvgWidth(node.lawTitle, node.width - 18, 10.5);
            return (
              <g
                key={node.lawId}
                role="button"
                tabIndex={0}
                aria-label={`${node.lawTitle} を選択`}
                className="viz-interactive"
                opacity={isDimmed ? 0.25 : 1}
                onMouseEnter={() => setHoveredNodeId(node.lawId)}
                onMouseLeave={() => setHoveredNodeId(null)}
                onFocus={() => setHoveredNodeId(node.lawId)}
                onBlur={() =>
                  setHoveredNodeId((prev) => (prev === node.lawId ? null : prev))
                }
                onClick={() => onSelectLawNode(node)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectLawNode(node);
                  }
                }}
              >
                <title>{`${node.lawTitle}（${node.lawType} / 被参照 ${node.inWeight} / 参照 ${node.outWeight}）`}</title>
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={5}
                  fill={node.isFocus ? 'rgba(30, 41, 59, 0.96)' : 'rgba(15, 23, 42, 0.92)'}
                  stroke={node.isFocus ? '#ffffff' : node.color}
                  strokeWidth={node.isFocus ? 2.4 : 1.5}
                />
                <rect
                  x={node.x}
                  y={node.y}
                  width={5}
                  height={node.height}
                  rx={2}
                  fill={node.color}
                />
                <g clipPath={`url(#${svgPrefix}-node-${idx})`} pointerEvents="none">
                  <text
                    x={node.x + 11}
                    y={node.y + Math.min(16, node.height / 2 + 4)}
                    fill="#f8fafc"
                    fontSize={10.5}
                    fontWeight={node.isFocus ? 700 : 500}
                  >
                    {label}
                  </text>
                  {node.height >= 32 && (
                    <text
                      x={node.x + 11}
                      y={node.y + node.height - 6}
                      fill="#94a3b8"
                      fontSize={9}
                    >
                      被{node.inWeight} / 発{node.outWeight}
                    </text>
                  )}
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="viz-footer">
        <div className="viz-tooltip">
          {hoveredLink ? (
            <>
              <strong>
                {hoveredLink.sourceTitle} → {hoveredLink.targetTitle}
              </strong>
              <span className="viz-sep">｜</span>
              <span>参照件数: {hoveredLink.weight} 件</span>
            </>
          ) : hoveredNode ? (
            <>
              <strong>{hoveredNode.lawTitle}</strong>
              <span className="viz-sep">｜</span>
              <span>
                {hoveredNode.lawType} / 被参照 {hoveredNode.inWeight} / 参照 {hoveredNode.outWeight}
              </span>
            </>
          ) : (
            <span>線の太さ = 他法令参照件数（左から憲法→法律→政令・勅令→府省令→規則）</span>
          )}
        </div>
      </div>
    </div>
  );
}
