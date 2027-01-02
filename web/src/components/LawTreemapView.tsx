import { useId, useMemo, useState, useEffect } from 'react';
import type { ArticleSummary } from '../lib/types';
import {
  buildLawTreemap,
  type TreemapMetric,
  type TreemapTile,
} from '../lib/vizLayouts';
import {
  getTreemapMetricMeta,
  sanitizeSvgId,
  TREEMAP_METRICS,
  truncateForSvgWidth,
} from '../lib/vizTheme';

interface LawTreemapViewProps {
  articles: ArticleSummary[];
  selectedArticleNum: string | null;
  onSelectArticle: (articleNum: string) => void;
}

const SVG_W = 960;
const SVG_H = 520;

export function LawTreemapView({
  articles,
  selectedArticleNum,
  onSelectArticle,
}: LawTreemapViewProps) {
  const rawId = useId();
  const svgPrefix = sanitizeSvgId(rawId);

  const [metric, setMetric] = useState<TreemapMetric>('inbound');
  const [chapterFilter, setChapterFilter] = useState<string | null>(null);
  const [hovered, setHovered] = useState<TreemapTile | null>(null);

  useEffect(() => {
    setChapterFilter(null);
    setHovered(null);
  }, [articles]);

  const metricMeta = getTreemapMetricMeta(metric);
  const layout = useMemo(
    () => buildLawTreemap(articles, metric, SVG_W, SVG_H, chapterFilter),
    [articles, metric, chapterFilter],
  );

  const fillForTile = (tile: TreemapTile): string => {
    const ratio = layout.maxMetric > 0 ? Math.min(1, tile.metricValue / layout.maxMetric) : 0;
    const alpha = tile.metricValue === 0 ? 0.14 : 0.24 + ratio * 0.68;
    return `rgba(${metricMeta.colorRgb}, ${alpha.toFixed(2)})`;
  };

  const formatTileMetric = (tile: TreemapTile): string => {
    if (metric === 'branch' && tile.kind === 'chapter') {
      return `枝番 ${tile.branchCount}条 (${tile.metricValue}%)`;
    }
    if (metric === 'branch' && tile.kind === 'article') {
      return tile.isBranch ? '枝番条文' : '本条';
    }
    return `${metricMeta.label}: ${tile.metricValue}${metricMeta.unit}`;
  };

  const activateTile = (tile: TreemapTile) => {
    if (tile.kind === 'chapter') {
      setChapterFilter(tile.chapter);
    } else if (tile.articleNum) {
      onSelectArticle(tile.articleNum);
    }
  };

  const scaleSummaryText =
    metric === 'branch' && !layout.isChapterAggregated
      ? layout.maxMetric > 0
        ? '濃さ = 枝番条文（本条 / 枝番）'
        : '濃さ = 枝番条文（枝番なし）'
      : `濃さ = ${metricMeta.label}（最大 ${layout.maxMetric}${metricMeta.unit}）`;

  return (
    <div
      className="viz-stage"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setHovered(null);
          if (chapterFilter !== null) {
            setChapterFilter(null);
          }
        }
      }}
    >
      <div className="viz-subbar">
        <div className="chip-row" role="group" aria-label="ヒートマップ指標">
          {TREEMAP_METRICS.map((opt) => {
            const active = metric === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                className={`chip ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => setMetric(opt.key)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="viz-breadcrumb">
          <button
            type="button"
            className={`chip ${chapterFilter === null ? 'active' : ''}`}
            aria-pressed={chapterFilter === null}
            onClick={() => setChapterFilter(null)}
          >
            全体 ({articles.length}条)
          </button>
          {chapterFilter && (
            <>
              <span className="viz-sep">›</span>
              <span className="chip amber">{chapterFilter}</span>
            </>
          )}
          {layout.isChapterAggregated && !chapterFilter && (
            <span className="viz-hint">※大規模法令のため章集約表示（クリックで展開）</span>
          )}
        </div>
      </div>

      <div className="viz-svg-wrap">
        <svg
          className="viz-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label="法令階層 Treemap ヒートマップ"
        >
          <defs>
            {!layout.isChapterAggregated &&
              !chapterFilter &&
              layout.chapters.map((ch, idx) =>
                ch.headerHeight > 0 ? (
                  <clipPath key={`clip-ch-${idx}`} id={`${svgPrefix}-ch-${idx}`}>
                    <rect
                      x={ch.x + 2}
                      y={ch.y}
                      width={Math.max(0, ch.width - 4)}
                      height={ch.headerHeight}
                    />
                  </clipPath>
                ) : null,
              )}
            {layout.tiles.map((tile, idx) => (
              <clipPath key={`clip-tile-${idx}`} id={`${svgPrefix}-tile-${idx}`}>
                <rect
                  x={tile.x + 2}
                  y={tile.y + 1}
                  width={Math.max(0, tile.width - 4)}
                  height={Math.max(0, tile.height - 2)}
                />
              </clipPath>
            ))}
          </defs>

          {!layout.isChapterAggregated &&
            !chapterFilter &&
            layout.chapters.map((ch, idx) => (
              <g key={`frame-${ch.label}`}>
                <rect
                  x={ch.x}
                  y={ch.y}
                  width={ch.width}
                  height={ch.height}
                  rx={4}
                  fill="rgba(15, 23, 42, 0.72)"
                  stroke="rgba(148, 163, 184, 0.25)"
                  strokeWidth={1}
                />
                {ch.headerHeight > 0 && (
                  <g
                    role="button"
                    tabIndex={0}
                    aria-label={`${ch.label} にドリルダウン`}
                    className="viz-interactive"
                    clipPath={`url(#${svgPrefix}-ch-${idx})`}
                    onClick={() => setChapterFilter(ch.label)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setChapterFilter(ch.label);
                      }
                    }}
                  >
                    <title>{`${ch.label} (${ch.articleCount}条) — クリックしてドリルダウン`}</title>
                    <text
                      x={ch.x + 6}
                      y={ch.y + 12}
                      fill="#cbd5e1"
                      fontSize={10}
                      fontWeight={600}
                    >
                      {truncateForSvgWidth(`${ch.label} (${ch.articleCount})`, ch.width - 12, 10)}
                    </text>
                  </g>
                )}
              </g>
            ))}

          {layout.tiles.map((tile, idx) => {
            const isSelected = tile.kind === 'article' && tile.articleNum === selectedArticleNum;
            const showLabel = tile.width >= 44 && tile.height >= 20;
            const showSub = tile.width >= 76 && tile.height >= 36;
            const labelFontSize = tile.kind === 'chapter' ? 11.5 : 10;
            const label = truncateForSvgWidth(tile.label, tile.width - 12, labelFontSize);
            const subLabel =
              tile.kind === 'chapter'
                ? `${tile.articleCount}条 / ${formatTileMetric(tile)}`
                : formatTileMetric(tile);
            const truncatedSub = truncateForSvgWidth(subLabel, tile.width - 12, 9.5);
            return (
              <g
                key={tile.id}
                role="button"
                tabIndex={0}
                aria-label={
                  tile.kind === 'chapter' ? `${tile.label} を展開` : `${tile.title} を選択`
                }
                className="viz-interactive"
                onMouseEnter={() => setHovered(tile)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(tile)}
                onBlur={() => setHovered((prev) => (prev?.id === tile.id ? null : prev))}
                onClick={() => activateTile(tile)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    activateTile(tile);
                  }
                }}
              >
                <title>{`${tile.title} — ${formatTileMetric(tile)}`}</title>
                <rect
                  x={tile.x + 0.5}
                  y={tile.y + 0.5}
                  width={Math.max(0, tile.width - 1)}
                  height={Math.max(0, tile.height - 1)}
                  rx={3}
                  fill={fillForTile(tile)}
                  stroke={
                    isSelected
                      ? '#ffffff'
                      : hovered?.id === tile.id
                        ? '#e2e8f0'
                        : 'rgba(15, 23, 42, 0.7)'
                  }
                  strokeWidth={isSelected ? 2.2 : hovered?.id === tile.id ? 1.5 : 0.8}
                />
                {(showLabel || showSub) && (
                  <g clipPath={`url(#${svgPrefix}-tile-${idx})`} pointerEvents="none">
                    {showLabel && (
                      <text
                        x={tile.x + 6}
                        y={tile.y + 15}
                        fill="#f8fafc"
                        fontSize={labelFontSize}
                        fontWeight={tile.kind === 'chapter' ? 700 : 500}
                      >
                        {label}
                      </text>
                    )}
                    {showSub && (
                      <text
                        x={tile.x + 6}
                        y={tile.y + 30}
                        fill="rgba(241, 245, 249, 0.85)"
                        fontSize={9.5}
                      >
                        {truncatedSub}
                      </text>
                    )}
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="viz-footer">
        <div className="viz-scale-legend" aria-label="ヒートマップ濃淡スケール">
          <span>0</span>
          <span
            className="viz-scale-swatch"
            style={{
              background: `linear-gradient(90deg, rgba(${metricMeta.colorRgb}, 0.14), rgba(${metricMeta.colorRgb}, 0.92))`,
            }}
          />
          <span>
            {metric === 'branch' && !layout.isChapterAggregated
              ? '枝番'
              : `${layout.maxMetric}${metricMeta.unit}`}
          </span>
        </div>
        <div className="viz-tooltip">
          {hovered ? (
            <>
              <strong>{hovered.title}</strong>
              <span className="viz-sep">｜</span>
              <span>{formatTileMetric(hovered)}</span>
              {hovered.kind === 'chapter' && (
                <>
                  <span className="viz-sep">｜</span>
                  <span>クリックで章内を展開</span>
                </>
              )}
            </>
          ) : (
            <span>面積 = 条文数 / {scaleSummaryText}・タイルをクリックして詳細表示</span>
          )}
        </div>
      </div>
    </div>
  );
}
