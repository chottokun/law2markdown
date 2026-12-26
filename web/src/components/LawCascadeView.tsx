import { useMemo, useState } from 'react';
import type { MacroGraphData } from '../lib/types';
import {
  buildLawCascadeLayout,
  type CascadeLink,
  type CascadeNode,
} from '../lib/vizLayouts';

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
  const [focusMode, setFocusMode] = useState(true);
  const [includeSameTier, setIncludeSameTier] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredLink, setHoveredLink] = useState<CascadeLink | null>(null);

  const layout = useMemo(
    () =>
      buildLawCascadeLayout(macroData, focusMode ? selectedLawId : null, SVG_W, SVG_H, {
        includeSameTier,
      }),
    [macroData, focusMode, selectedLawId, includeSameTier],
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

  const hoveredNode = useMemo(
    () => layout.nodes.find((n) => n.lawId === hoveredNodeId) ?? null,
    [layout.nodes, hoveredNodeId],
  );

  return (
    <div className="viz-stage">
      <div className="viz-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div
            className="segmented"
            style={{ display: 'inline-grid', gridTemplateColumns: 'repeat(2, auto)', width: 'auto' }}
            aria-label="法体系フロー表示範囲"
          >
            <button
              type="button"
              className={focusMode ? 'active' : ''}
              onClick={() => setFocusMode(true)}
            >
              選択法令の委任系統
            </button>
            <button
              type="button"
              className={!focusMode ? 'active' : ''}
              onClick={() => setFocusMode(false)}
            >
              全法体系トップ
            </button>
          </div>
          <button
            type="button"
            className={`chip ${includeSameTier ? 'active' : ''}`}
            onClick={() => setIncludeSameTier((prev) => !prev)}
          >
            同種別間リンク
          </button>
        </div>

        <div className="chip-row">
          <span className="chip">法令ノード: {layout.stats.nodeCount}</span>
          <span className="chip active">委任・参照フロー: {layout.stats.linkCount}</span>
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
                  stroke={link.color}
                  strokeWidth={link.strokeWidth}
                  strokeOpacity={isHighlighted ? 0.85 : isDimmed ? 0.08 : link.isFocusEdge ? 0.62 : 0.34}
                  strokeDasharray={link.isSameTier ? '4 3' : undefined}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredLink(link)}
                  onMouseLeave={() => setHoveredLink(null)}
                />
              );
            })}
          </g>

          {/* Law nodes */}
          {layout.nodes.map((node) => {
            const isDimmed = hoveredNodeId !== null && !connectedIds.has(node.lawId);
            const label =
              node.lawTitle.length > 10 ? `${node.lawTitle.slice(0, 10)}…` : node.lawTitle;
            return (
              <g
                key={node.lawId}
                role="button"
                tabIndex={0}
                aria-label={`${node.lawTitle} を選択`}
                opacity={isDimmed ? 0.25 : 1}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredNodeId(node.lawId)}
                onMouseLeave={() => setHoveredNodeId(null)}
                onClick={() => onSelectLawNode(node)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectLawNode(node);
                  }
                }}
              >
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
                <text
                  x={node.x + 11}
                  y={node.y + Math.min(16, node.height / 2 + 4)}
                  fill="#f8fafc"
                  fontSize={10.5}
                  fontWeight={node.isFocus ? 700 : 500}
                  pointerEvents="none"
                >
                  {label}
                </text>
                {node.height >= 32 && (
                  <text
                    x={node.x + 11}
                    y={node.y + node.height - 6}
                    fill="#94a3b8"
                    fontSize={9}
                    pointerEvents="none"
                  >
                    被{node.inWeight} / 発{node.outWeight}
                  </text>
                )}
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
