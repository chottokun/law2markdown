import { useEffect, useMemo, useState } from 'react';
import type { ArticleSummary } from '../lib/types';
import {
  buildLawTreemap,
  type TreemapMetric,
  type TreemapTile,
} from '../lib/vizLayouts';

interface LawTreemapViewProps {
  articles: ArticleSummary[];
  selectedArticleNum: string | null;
  onSelectArticle: (articleNum: string) => void;
}

const METRIC_OPTIONS: { key: TreemapMetric; label: string; unit: string; colorRgb: string }[] = [
  { key: 'inbound', label: '被参照ハブ', unit: '件', colorRgb: '245, 158, 11' },
  { key: 'outbound', label: '参照元', unit: '件', colorRgb: '56, 189, 248' },
  { key: 'external', label: '他法令参照', unit: '件', colorRgb: '16, 185, 129' },
  { key: 'terms', label: '定義用語', unit: '語', colorRgb: '167, 139, 250' },
  { key: 'branch', label: '枝番分布', unit: '%', colorRgb: '244, 63, 94' },
];

const SVG_W = 960;
const SVG_H = 520;

export function LawTreemapView({
  articles,
  selectedArticleNum,
  onSelectArticle,
}: LawTreemapViewProps) {
  const [metric, setMetric] = useState<TreemapMetric>('inbound');
  const [chapterFilter, setChapterFilter] = useState<string | null>(null);
  const [hovered, setHovered] = useState<TreemapTile | null>(null);

  useEffect(() => {
    setChapterFilter(null);
    setHovered(null);
  }, [articles]);

  const metricMeta = METRIC_OPTIONS.find((m) => m.key === metric) ?? METRIC_OPTIONS[0];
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

  return (
    <div className="viz-stage">
      <div className="viz-subbar">
        <div className="chip-row" role="group" aria-label="ヒートマップ指標">
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`chip ${metric === opt.key ? 'active' : ''}`}
              onClick={() => setMetric(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="viz-breadcrumb">
          <button
            type="button"
            className={`chip ${chapterFilter === null ? 'active' : ''}`}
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
          {!layout.isChapterAggregated &&
            !chapterFilter &&
            layout.chapters.map((ch) => (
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
                {ch.width >= 68 && ch.height >= 42 && (
                  <text
                    x={ch.x + 6}
                    y={ch.y + 12}
                    fill="#cbd5e1"
                    fontSize={10}
                    fontWeight={600}
                    style={{ cursor: chapterFilter ? 'default' : 'pointer' }}
                    onClick={() => !chapterFilter && setChapterFilter(ch.label)}
                  >
                    {ch.label.length > 16 ? `${ch.label.slice(0, 16)}…` : ch.label} ({ch.articleCount})
                  </text>
                )}
              </g>
            ))}

          {layout.tiles.map((tile) => {
            const isSelected = tile.kind === 'article' && tile.articleNum === selectedArticleNum;
            const showLabel = tile.width >= 44 && tile.height >= 20;
            const showSub = tile.width >= 76 && tile.height >= 36;
            const maxChars = Math.max(3, Math.floor(tile.width / 11));
            const label =
              tile.label.length > maxChars ? `${tile.label.slice(0, maxChars - 1)}…` : tile.label;
            return (
              <g
                key={tile.id}
                role="button"
                tabIndex={0}
                aria-label={tile.kind === 'chapter' ? `${tile.label} を展開` : `${tile.title} を選択`}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHovered(tile)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => {
                  if (tile.kind === 'chapter') {
                    setChapterFilter(tile.chapter);
                  } else if (tile.articleNum) {
                    onSelectArticle(tile.articleNum);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (tile.kind === 'chapter') {
                      setChapterFilter(tile.chapter);
                    } else if (tile.articleNum) {
                      onSelectArticle(tile.articleNum);
                    }
                  }
                }}
              >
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
                {showLabel && (
                  <text
                    x={tile.x + 6}
                    y={tile.y + 15}
                    fill="#f8fafc"
                    fontSize={tile.kind === 'chapter' ? 11.5 : 10}
                    fontWeight={tile.kind === 'chapter' ? 700 : 500}
                    pointerEvents="none"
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
                    pointerEvents="none"
                  >
                    {tile.kind === 'chapter'
                      ? `${tile.articleCount}条 / ${formatTileMetric(tile)}`
                      : formatTileMetric(tile)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="viz-footer">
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
            <span>
              面積 = 条文数 / 濃さ = {metricMeta.label}（最大 {layout.maxMetric}
              {metric === 'branch' && layout.isChapterAggregated ? '%' : metricMeta.unit === '%' ? '' : metricMeta.unit}
              ）・タイルをクリックして詳細表示
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
