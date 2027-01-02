import { useEffect, useMemo, useState } from 'react';
import type { ArticleSummary } from '../lib/types';
import {
  buildArticleGenomeBase,
  type GenomeBar,
  type GenomeDirectionFilter,
  projectGenomeArcs,
} from '../lib/vizLayouts';
import {
  GENOME_BAR_COLORS,
  GENOME_LEGEND_ITEMS,
  truncateForSvgWidth,
} from '../lib/vizTheme';

interface ArticleGenomeViewProps {
  articles: ArticleSummary[];
  focusedArticleNum: string | null;
  onSelectArticle: (articleNum: string) => void;
}

const SVG_W = 960;
const SVG_H = 500;
const PAD_X = 28;
const USABLE_W = SVG_W - PAD_X * 2;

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

  const genomeBase = useMemo(
    () =>
      buildArticleGenomeBase(articles, SVG_W, SVG_H, {
        chapterFilter,
        directionFilter,
      }),
    [articles, chapterFilter, directionFilter],
  );

  const activeFocus = hoveredBar?.articleNum ?? focusedArticleNum;
  const arcs = useMemo(
    () => projectGenomeArcs(genomeBase, activeFocus),
    [genomeBase, activeFocus],
  );

  const slotHitWidth = Math.max(
    6,
    Math.min(18, USABLE_W / Math.max(1, genomeBase.bars.length)),
  );

  return (
    <div className="viz-stage">
      <div className="viz-subbar">
        <div className="viz-controls-row">
          <select
            className="select-box"
            aria-label="条文ゲノム章フィルタ"
            value={chapterFilter ?? ''}
            onChange={(e) => setChapterFilter(e.target.value || null)}
          >
            <option value="">すべての編・章 ({articles.length}条)</option>
            {genomeBase.chapterNames.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>

          <div
            className="segmented viz-segmented-3"
            role="group"
            aria-label="参照アーチ方向フィルタ"
          >
            <button
              type="button"
              className={directionFilter === 'both' ? 'active' : ''}
              aria-pressed={directionFilter === 'both'}
              onClick={() => setDirectionFilter('both')}
            >
              両方
            </button>
            <button
              type="button"
              className={directionFilter === 'forward' ? 'active' : ''}
              aria-pressed={directionFilter === 'forward'}
              onClick={() => setDirectionFilter('forward')}
            >
              前方
            </button>
            <button
              type="button"
              className={directionFilter === 'backward' ? 'active' : ''}
              aria-pressed={directionFilter === 'backward'}
              onClick={() => setDirectionFilter('backward')}
            >
              後方
            </button>
          </div>
        </div>

        <div className="chip-row">
          <span className="chip rose">
            枝番条文: {genomeBase.stats.branchCount}条 ({genomeBase.stats.branchRate}%)
          </span>
          <span className="chip active">前方参照: {genomeBase.stats.forwardArcCount}</span>
          <span className="chip amber">後方参照: {genomeBase.stats.backwardArcCount}</span>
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
          {genomeBase.chapterSpans.map((span, idx) => {
            const spanW = Math.max(0, span.endX - span.startX);
            return (
              <g key={`${span.label}-${idx}`}>
                <rect
                  x={span.startX}
                  y={genomeBase.axisY - 24}
                  width={spanW}
                  height={48}
                  fill={idx % 2 === 0 ? 'rgba(51, 65, 85, 0.25)' : 'rgba(15, 23, 42, 0.12)'}
                />
                {spanW >= 56 && (
                  <text
                    x={(span.startX + span.endX) / 2}
                    y={genomeBase.axisY + 46}
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize={9.5}
                  >
                    {truncateForSvgWidth(span.label, spanW - 8, 9.5)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Axis labels */}
          <text x={PAD_X} y={24} fill="#7dd3fc" fontSize={10.5} fontWeight={600}>
            ▲ 前方参照（後の条文への先読み・準用）
          </text>
          <text x={PAD_X} y={SVG_H - 14} fill="#fcd34d" fontSize={10.5} fontWeight={600}>
            ▼ 後方参照（総則・定義など前の条文への戻り参照）
          </text>

          {/* Reference arcs */}
          <g fill="none" pointerEvents="none">
            {arcs.map((arc) => {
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
            y1={genomeBase.axisY}
            x2={SVG_W - 24}
            y2={genomeBase.axisY}
            stroke="rgba(148, 163, 184, 0.45)"
            strokeWidth={1}
          />

          {/* Article bars in statutory order */}
          {genomeBase.bars.map((bar) => {
            const isSelected = bar.articleNum === focusedArticleNum;
            const color = GENOME_BAR_COLORS[bar.kind];
            const hitW = Math.max(bar.width, slotHitWidth);
            const barOpacity =
              activeFocus && !isSelected && hoveredBar?.articleNum !== bar.articleNum ? 0.72 : 1;
            const barTooltip = `${bar.title}（被参照 ${bar.inDegree} / 参照 ${bar.outDegree} / 他法令 ${bar.externalCount}${bar.isBranch ? ' ・枝番' : ''}）`;
            return (
              <g
                key={bar.articleNum}
                role="button"
                tabIndex={0}
                aria-label={`${bar.title} をフォーカス`}
                className="viz-interactive"
                onMouseEnter={() => setHoveredBar(bar)}
                onMouseLeave={() => setHoveredBar(null)}
                onFocus={() => setHoveredBar(bar)}
                onBlur={() =>
                  setHoveredBar((prev) => (prev?.articleNum === bar.articleNum ? null : prev))
                }
                onClick={() => onSelectArticle(bar.articleNum)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectArticle(bar.articleNum);
                  }
                }}
              >
                <title>{barTooltip}</title>
                <rect
                  x={bar.x - hitW / 2}
                  y={genomeBase.axisY - 18}
                  width={hitW}
                  height={36}
                  fill="transparent"
                />
                <rect
                  x={bar.x - bar.width / 2}
                  y={genomeBase.axisY - bar.height / 2}
                  width={bar.width}
                  height={bar.height}
                  rx={Math.min(2, bar.width / 2)}
                  fill={isSelected ? '#ffffff' : color}
                  stroke={isSelected ? '#38bdf8' : 'none'}
                  strokeWidth={isSelected ? 1.5 : 0}
                  opacity={barOpacity}
                  pointerEvents="none"
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div className="viz-footer">
        <div className="viz-legend">
          {GENOME_LEGEND_ITEMS.map((item) => (
            <span key={item.kind}>
              <i style={{ background: item.color }} /> {item.label}
            </span>
          ))}
        </div>
        <div className="viz-tooltip">
          {hoveredBar ? (
            <>
              <strong>{hoveredBar.title}</strong>
              <span className="viz-sep">｜</span>
              <span>
                被参照 {hoveredBar.inDegree} / 参照 {hoveredBar.outDegree} / 他法令{' '}
                {hoveredBar.externalCount}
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
