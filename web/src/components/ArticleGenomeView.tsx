import { useEffect, useMemo, useState } from 'react';
import type { ArticleSummary } from '../lib/types';
import {
  buildArticleGenome,
  type GenomeBar,
  type GenomeDirectionFilter,
} from '../lib/vizLayouts';

interface ArticleGenomeViewProps {
  articles: ArticleSummary[];
  focusedArticleNum: string | null;
  onSelectArticle: (articleNum: string) => void;
}

const SVG_W = 960;
const SVG_H = 500;

const BAR_COLORS: Record<GenomeBar['kind'], string> = {
  branch: '#f43f5e',
  hub: '#f59e0b',
  external: '#10b981',
  defined: '#a78bfa',
  normal: '#38bdf8',
};

export function ArticleGenomeView({
  articles,
  focusedArticleNum,
  onSelectArticle,
}: ArticleGenomeViewProps) {
  const [chapterFilter, setChapterFilter] = useState<string | null>(null);
  const [directionFilter, setDirectionFilter] = useState<GenomeDirectionFilter>('both');
  const [hoveredBar, setHoveredBar] = useState<GenomeBar | null>(null);

  useEffect(() => {
    setChapterFilter(null);
    setHoveredBar(null);
  }, [articles]);

  const activeFocus = hoveredBar?.articleNum ?? focusedArticleNum;
  const genome = useMemo(
    () =>
      buildArticleGenome(articles, SVG_W, SVG_H, {
        chapterFilter,
        focusArticleNum: activeFocus,
        directionFilter,
      }),
    [articles, chapterFilter, activeFocus, directionFilter],
  );

  return (
    <div className="viz-stage">
      <div className="viz-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <select
            className="select-box"
            aria-label="条文ゲノム章フィルタ"
            value={chapterFilter ?? ''}
            onChange={(e) => setChapterFilter(e.target.value || null)}
          >
            <option value="">すべての編・章 ({articles.length}条)</option>
            {genome.chapterNames.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>

          <div
            className="segmented"
            style={{ display: 'inline-grid', gridTemplateColumns: 'repeat(3, auto)', width: 'auto' }}
            aria-label="参照アーチ方向フィルタ"
          >
            <button
              type="button"
              className={directionFilter === 'both' ? 'active' : ''}
              onClick={() => setDirectionFilter('both')}
            >
              両方
            </button>
            <button
              type="button"
              className={directionFilter === 'forward' ? 'active' : ''}
              onClick={() => setDirectionFilter('forward')}
            >
              前方
            </button>
            <button
              type="button"
              className={directionFilter === 'backward' ? 'active' : ''}
              onClick={() => setDirectionFilter('backward')}
            >
              後方
            </button>
          </div>
        </div>

        <div className="chip-row">
          <span className="chip rose">
            枝番条文: {genome.stats.branchCount}条 ({genome.stats.branchRate}%)
          </span>
          <span className="chip active">前方参照: {genome.stats.forwardArcCount}</span>
          <span className="chip amber">後方参照: {genome.stats.backwardArcCount}</span>
        </div>
      </div>

      <div className="viz-svg-wrap">
        <svg
          className="viz-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label="条文ゲノム Arc Diagram"
        >
          {/* Chapter alternating background bands */}
          {genome.chapterSpans.map((span, idx) => (
            <g key={`${span.label}-${idx}`}>
              <rect
                x={span.startX}
                y={genome.axisY - 24}
                width={Math.max(0, span.endX - span.startX)}
                height={48}
                fill={idx % 2 === 0 ? 'rgba(51, 65, 85, 0.25)' : 'rgba(15, 23, 42, 0.12)'}
              />
              {span.endX - span.startX >= 64 && (
                <text
                  x={(span.startX + span.endX) / 2}
                  y={genome.axisY + 46}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize={9.5}
                >
                  {span.label.length > 10 ? `${span.label.slice(0, 10)}…` : span.label}
                </text>
              )}
            </g>
          ))}

          {/* Axis labels */}
          <text x={28} y={24} fill="#7dd3fc" fontSize={10.5} fontWeight={600}>
            ▲ 前方参照（後の条文への先読み・準用）
          </text>
          <text x={28} y={SVG_H - 14} fill="#fcd34d" fontSize={10.5} fontWeight={600}>
            ▼ 後方参照（総則・定義など前の条文への戻り参照）
          </text>

          {/* Reference arcs */}
          <g fill="none">
            {genome.arcs.map((arc) => {
              const stroke = arc.direction === 'forward' ? '#38bdf8' : '#f59e0b';
              const opacity = arc.isFocused ? 0.92 : activeFocus ? 0.08 : 0.24;
              return (
                <path
                  key={arc.id}
                  d={arc.path}
                  stroke={stroke}
                  strokeOpacity={opacity}
                  strokeWidth={arc.isFocused ? 2.1 : 1}
                />
              );
            })}
          </g>

          {/* Baseline */}
          <line
            x1={24}
            y1={genome.axisY}
            x2={SVG_W - 24}
            y2={genome.axisY}
            stroke="rgba(148, 163, 184, 0.45)"
            strokeWidth={1}
          />

          {/* Article bars in statutory order */}
          {genome.bars.map((bar) => {
            const isSelected = bar.articleNum === focusedArticleNum;
            const color = BAR_COLORS[bar.kind];
            return (
              <rect
                key={bar.articleNum}
                role="button"
                tabIndex={0}
                aria-label={`${bar.title} をフォーカス`}
                x={bar.x - bar.width / 2}
                y={genome.axisY - bar.height / 2}
                width={bar.width}
                height={bar.height}
                rx={Math.min(2, bar.width / 2)}
                fill={isSelected ? '#ffffff' : color}
                stroke={isSelected ? '#38bdf8' : 'none'}
                strokeWidth={isSelected ? 1.5 : 0}
                opacity={activeFocus && !isSelected && hoveredBar?.articleNum !== bar.articleNum ? 0.72 : 1}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredBar(bar)}
                onMouseLeave={() => setHoveredBar(null)}
                onClick={() => onSelectArticle(bar.articleNum)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectArticle(bar.articleNum);
                  }
                }}
              />
            );
          })}
        </svg>
      </div>

      <div className="viz-footer">
        <div className="viz-legend">
          <span>
            <i style={{ background: BAR_COLORS.normal }} /> 通常
          </span>
          <span>
            <i style={{ background: BAR_COLORS.branch }} /> 枝番（改正追加）
          </span>
          <span>
            <i style={{ background: BAR_COLORS.hub }} /> 被参照ハブ
          </span>
          <span>
            <i style={{ background: BAR_COLORS.external }} /> 他法令参照
          </span>
          <span>
            <i style={{ background: BAR_COLORS.defined }} /> 用語定義
          </span>
        </div>
        <div className="viz-tooltip">
          {hoveredBar ? (
            <>
              <strong>{hoveredBar.title}</strong>
              <span className="viz-sep">｜</span>
              <span>
                被参照 {hoveredBar.inDegree} / 参照 {hoveredBar.outDegree} / 他法令 {hoveredBar.externalCount}
                {hoveredBar.isBranch ? ' ・枝番' : ''}
              </span>
            </>
          ) : (
            <span>左から第1条→最終条の順（バーをクリックして関連アーチを強調）</span>
          )}
        </div>
      </div>
    </div>
  );
}
