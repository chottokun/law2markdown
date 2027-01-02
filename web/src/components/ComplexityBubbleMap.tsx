import { Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LAW_TYPE_ORDER } from '../lib/analyticsHelpers';
import {
  BUBBLE_PRESETS,
  BUBBLE_SIZE_OPTIONS,
  BUBBLE_X_OPTIONS,
  BUBBLE_Y_OPTIONS,
  type BubbleSizeKey,
  type BubbleXKey,
  type BubbleYKey,
  buildBubbleDatasets,
  buildComplexityBubbleChartConfig,
  getMetricNumber,
  getTopBubbleOutliers,
} from '../lib/chartBuilders';
import { enrichComplexityMetricsWithDuckDb } from '../lib/queries';
import type { LawComplexityMetric } from '../lib/types';
import { ChartCanvas } from './ChartCanvas';

export interface ComplexityBubbleMapProps {
  complexityMetrics: LawComplexityMetric[];
  onOpenLawInViewer: (lawId: string) => void;
  onMetricsUpdate: (metrics: LawComplexityMetric[]) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

export function ComplexityBubbleMap({
  complexityMetrics,
  onOpenLawInViewer,
  onMetricsUpdate,
  onNotify,
}: ComplexityBubbleMapProps) {
  const [enrichingComplexity, setEnrichingComplexity] = useState(false);
  const [bubbleX, setBubbleX] = useState<BubbleXKey>('year');
  const [bubbleY, setBubbleY] = useState<BubbleYKey>(() =>
    complexityMetrics.some((m) => m.branch_rate !== null) ? 'branch_rate' : 'in_weight',
  );
  const [bubbleSize, setBubbleSize] = useState<BubbleSizeKey>('article_count');
  const [bubbleLawType, setBubbleLawType] = useState<string>('all');

  const userChangedYRef = useRef(false);
  const isMountedRef = useRef(true);
  const onOpenLawRef = useRef(onOpenLawInViewer);
  onOpenLawRef.current = onOpenLawInViewer;
  const onMetricsUpdateRef = useRef(onMetricsUpdate);
  onMetricsUpdateRef.current = onMetricsUpdate;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const hasDetailedMetrics = useMemo(
    () => complexityMetrics.some((m) => m.branch_rate !== null),
    [complexityMetrics],
  );
  const hasBracketDepth = useMemo(
    () => complexityMetrics.some((m) => m.max_bracket_depth !== null),
    [complexityMetrics],
  );

  useEffect(() => {
    if (!userChangedYRef.current && hasDetailedMetrics) {
      setBubbleY('branch_rate');
    }
  }, [hasDetailedMetrics]);

  const bubbleDatasets = useMemo(
    () =>
      buildBubbleDatasets(complexityMetrics, {
        xKey: bubbleX,
        yKey: bubbleY,
        sizeKey: bubbleSize,
        lawTypeFilter: bubbleLawType,
      }),
    [complexityMetrics, bubbleX, bubbleY, bubbleSize, bubbleLawType],
  );

  const plottedCount = useMemo(
    () => bubbleDatasets.reduce((sum, ds) => sum + ds.data.length, 0),
    [bubbleDatasets],
  );

  const topYOutliers = useMemo(
    () =>
      getTopBubbleOutliers(complexityMetrics, {
        xKey: bubbleX,
        yKey: bubbleY,
        lawTypeFilter: bubbleLawType,
        limit: 5,
      }),
    [complexityMetrics, bubbleX, bubbleY, bubbleLawType],
  );

  const bubbleChartConfig = useMemo(
    () =>
      buildComplexityBubbleChartConfig({
        datasets: bubbleDatasets,
        xKey: bubbleX,
        yKey: bubbleY,
        sizeKey: bubbleSize,
        onSelectLaw: (lawId) => onOpenLawRef.current(lawId),
      }),
    [bubbleDatasets, bubbleX, bubbleY, bubbleSize],
  );

  const handleEnrichComplexity = async () => {
    setEnrichingComplexity(true);
    try {
      const enriched = await enrichComplexityMetricsWithDuckDb(complexityMetrics);
      if (!isMountedRef.current) return;
      onMetricsUpdateRef.current(enriched);
      if (!userChangedYRef.current && enriched.some((m) => m.branch_rate !== null)) {
        setBubbleY('branch_rate');
      }
      onNotifyRef.current('success', 'DuckDB で枝番率・平均文字数・定義用語数を補完集計しました');
    } catch (err) {
      if (!isMountedRef.current) return;
      onNotifyRef.current(
        'error',
        err instanceof Error ? err.message : '複雑度指標の追加集計に失敗しました',
      );
    } finally {
      if (isMountedRef.current) {
        setEnrichingComplexity(false);
      }
    }
  };

  const activeYMeta = BUBBLE_Y_OPTIONS.find((o) => o.key === bubbleY) ?? BUBBLE_Y_OPTIONS[1];

  return (
    <section className="panel-card" aria-label="日本法令 複雑度バブルマップ">
      <h3>
        <span>日本法令 複雑度バブルマップ（主要 {complexityMetrics.length} 法令）</span>
        <span className="panel-card-hint">
          表示中 {plottedCount} / {complexityMetrics.length} 法令・バブルクリックで条文ビューワーを開く
        </span>
      </h3>

      <div className="bubble-controls">
        <div className="chip-row" role="group" aria-label="複雑度プリセット">
          {BUBBLE_PRESETS.map((preset) => {
            const disabled = Boolean(preset.needsDetail && !hasDetailedMetrics);
            const isActive =
              bubbleX === preset.x && bubbleY === preset.y && bubbleSize === preset.size;
            return (
              <button
                key={preset.id}
                type="button"
                className={`chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                disabled={disabled}
                title={
                  disabled
                    ? '先に「DuckDB で枝番率・文字数を追加集計」を実行してください'
                    : preset.label
                }
                onClick={() => {
                  userChangedYRef.current = true;
                  setBubbleX(preset.x);
                  setBubbleY(preset.y);
                  setBubbleSize(preset.size);
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="bubble-axis-bar">
          <label className="bubble-axis-label">
            X軸
            <select
              className="select-box"
              aria-label="バブルマップX軸"
              value={bubbleX}
              onChange={(e) => setBubbleX(e.target.value as BubbleXKey)}
            >
              {BUBBLE_X_OPTIONS.map((opt) => (
                <option
                  key={opt.key}
                  value={opt.key}
                  disabled={opt.key === 'avg_chars' && !hasDetailedMetrics}
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="bubble-axis-label">
            Y軸
            <select
              className="select-box"
              aria-label="バブルマップY軸"
              value={bubbleY}
              onChange={(e) => {
                userChangedYRef.current = true;
                setBubbleY(e.target.value as BubbleYKey);
              }}
            >
              {BUBBLE_Y_OPTIONS.map((opt) => (
                <option
                  key={opt.key}
                  value={opt.key}
                  disabled={
                    Boolean(opt.needsDetail && !hasDetailedMetrics) ||
                    Boolean(opt.needsBracket && !hasBracketDepth)
                  }
                >
                  {opt.label}
                  {opt.needsBracket && !hasBracketDepth ? ' (次回ビルド対応)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="bubble-axis-label">
            サイズ
            <select
              className="select-box"
              aria-label="バブルマップサイズ"
              value={bubbleSize}
              onChange={(e) => setBubbleSize(e.target.value as BubbleSizeKey)}
            >
              {BUBBLE_SIZE_OPTIONS.map((opt) => (
                <option
                  key={opt.key}
                  value={opt.key}
                  disabled={Boolean(opt.needsDetail && !hasDetailedMetrics)}
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="bubble-axis-label">
            種別
            <select
              className="select-box"
              aria-label="バブルマップ法令種別"
              value={bubbleLawType}
              onChange={(e) => setBubbleLawType(e.target.value)}
            >
              <option value="all">すべて</option>
              {LAW_TYPE_ORDER.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          {!hasDetailedMetrics && (
            <button
              type="button"
              className="btn"
              disabled={enrichingComplexity}
              onClick={() => void handleEnrichComplexity()}
            >
              <Sparkles size={14} />
              {enrichingComplexity ? '集計中...' : 'DuckDB で枝番率・文字数を追加集計'}
            </button>
          )}
        </div>
      </div>

      {bubbleDatasets.length === 0 ? (
        <div className="empty-state bubble-empty-state">
          現在の軸・種別フィルタに該当するデータがありません。
        </div>
      ) : (
        <div className="chart-wrap bubble-chart-wrap">
          <ChartCanvas
            config={bubbleChartConfig}
            ariaLabel="日本法令 複雑度バブルマップ"
          />
        </div>
      )}

      {topYOutliers.length > 0 && (
        <div className="bubble-outliers">
          <div className="bubble-outliers-label">
            Y軸（{activeYMeta.label}）上位 5 法令（クリックで開く）
          </div>
          <div className="chip-row">
            {topYOutliers.map((law) => {
              const yVal = getMetricNumber(law, bubbleY) ?? 0;
              return (
                <button
                  key={law.law_id}
                  type="button"
                  className="chip"
                  onClick={() => onOpenLawRef.current(law.law_id)}
                >
                  {law.law_title} ({yVal.toLocaleString()}
                  {activeYMeta.unit})
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
