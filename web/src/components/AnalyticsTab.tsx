import {
  ArcElement,
  BarController,
  BarElement,
  BubbleController,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  type ChartType,
  type DefaultDataPoint,
  DoughnutController,
  Legend,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import { BarChart3, Download, Play, Sparkles, Table2, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeLawTypeDistribution, LAW_TYPE_ORDER } from '../lib/analyticsHelpers';
import { SQL_PRESETS } from '../lib/constants';
import {
  enrichComplexityMetricsWithDuckDb,
  fetchAnalyticsSummary,
  fetchLawComplexityMetrics,
  runSandboxSql,
} from '../lib/queries';
import { rowsToCsv } from '../lib/sqlSafety';
import type {
  AnalyticsSummary,
  LawCatalogEntry,
  LawComplexityMetric,
  SqlQueryResult,
} from '../lib/types';

Chart.register(
  BarController,
  BubbleController,
  DoughnutController,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  ArcElement,
  Tooltip,
  Legend,
);

type BubbleXKey = 'year' | 'article_count' | 'out_weight' | 'avg_chars';
type BubbleYKey =
  | 'branch_rate'
  | 'in_weight'
  | 'avg_chars'
  | 'max_bracket_depth'
  | 'article_count'
  | 'yomikae_count';
type BubbleSizeKey = 'article_count' | 'in_weight' | 'out_weight' | 'term_count';

interface BubbleDatum {
  x: number;
  y: number;
  r: number;
  law: LawComplexityMetric;
}

const BUBBLE_X_OPTIONS: { key: BubbleXKey; label: string; unit: string }[] = [
  { key: 'year', label: '公布年', unit: '年' },
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'out_weight', label: '他法令参照数', unit: '件' },
  { key: 'avg_chars', label: '平均文字数', unit: '字' },
];

const BUBBLE_Y_OPTIONS: { key: BubbleYKey; label: string; unit: string; needsDetail?: boolean; needsBracket?: boolean }[] = [
  { key: 'branch_rate', label: '枝番率', unit: '%', needsDetail: true },
  { key: 'in_weight', label: '他法令被参照数', unit: '件' },
  { key: 'avg_chars', label: '平均文字数', unit: '字', needsDetail: true },
  { key: 'max_bracket_depth', label: '最大括弧深さ', unit: '重', needsBracket: true },
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'yomikae_count', label: '読替え件数', unit: '件', needsDetail: true },
];

const BUBBLE_SIZE_OPTIONS: { key: BubbleSizeKey; label: string; unit: string; needsDetail?: boolean }[] = [
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'in_weight', label: '他法令被参照数', unit: '件' },
  { key: 'out_weight', label: '他法令参照数', unit: '件' },
  { key: 'term_count', label: '定義用語数', unit: '語', needsDetail: true },
];

const LAW_TYPE_COLORS: Record<string, { fill: string; stroke: string }> = {
  憲法: { fill: 'rgba(244, 63, 94, 0.58)', stroke: '#f43f5e' },
  法律: { fill: 'rgba(56, 189, 248, 0.55)', stroke: '#38bdf8' },
  政令: { fill: 'rgba(245, 158, 11, 0.58)', stroke: '#f59e0b' },
  勅令: { fill: 'rgba(148, 163, 184, 0.55)', stroke: '#94a3b8' },
  府省令: { fill: 'rgba(16, 185, 129, 0.55)', stroke: '#10b981' },
  規則: { fill: 'rgba(167, 139, 250, 0.58)', stroke: '#a78bfa' },
  その他: { fill: 'rgba(100, 116, 139, 0.55)', stroke: '#64748b' },
};

const BUBBLE_PRESETS: {
  id: string;
  label: string;
  x: BubbleXKey;
  y: BubbleYKey;
  size: BubbleSizeKey;
  needsDetail?: boolean;
}[] = [
  { id: 'hist-impact', label: '歴史 × 影響力', x: 'year', y: 'in_weight', size: 'article_count' },
  { id: 'hist-branch', label: '歴史 × 枝番率', x: 'year', y: 'branch_rate', size: 'article_count', needsDetail: true },
  { id: 'scale-chars', label: '規模 × 平均文字数', x: 'article_count', y: 'avg_chars', size: 'in_weight', needsDetail: true },
  { id: 'scale-ext', label: '規模 × 他法令参照', x: 'article_count', y: 'in_weight', size: 'out_weight' },
];

function getMetricNumber(
  law: LawComplexityMetric,
  key: BubbleXKey | BubbleYKey | BubbleSizeKey,
): number | null {
  const raw = law[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

interface AnalyticsTabProps {
  catalog?: LawCatalogEntry[];
  onOpenLawInViewer: (lawId: string, articleNum?: string) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

function triggerDownload(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function createSafeChart<TType extends ChartType, TData = DefaultDataPoint<TType>>(
  canvas: HTMLCanvasElement | null,
  config: ChartConfiguration<TType, TData>,
): Chart | null {
  if (!canvas) return null;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    return new Chart(canvas, config as ChartConfiguration);
  } catch {
    return null;
  }
}

export function AnalyticsTab({
  catalog = [],
  onOpenLawInViewer,
  onNotify,
}: AnalyticsTabProps) {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [complexityMetrics, setComplexityMetrics] = useState<LawComplexityMetric[]>([]);
  const [enrichingComplexity, setEnrichingComplexity] = useState(false);

  const [bubbleX, setBubbleX] = useState<BubbleXKey>('year');
  const [bubbleY, setBubbleY] = useState<BubbleYKey>('in_weight');
  const [bubbleSize, setBubbleSize] = useState<BubbleSizeKey>('article_count');
  const [bubbleLawType, setBubbleLawType] = useState<string>('all');
  const userChangedYRef = useRef(false);

  const [sqlText, setSqlText] = useState(SQL_PRESETS[0].sql);
  const [sqlResult, setSqlResult] = useState<SqlQueryResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);
  const [sqlViewMode, setSqlViewMode] = useState<'table' | 'chart'>('table');

  const eraCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lawTypeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const topArticlesCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const topTermsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const externalInboundCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bubbleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sqlChartCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingSummary(true);
    fetchLawComplexityMetrics()
      .then((metrics) => {
        if (cancelled) return;
        setComplexityMetrics(metrics);
        if (!userChangedYRef.current && metrics.some((m) => m.branch_rate !== null)) {
          setBubbleY('branch_rate');
        }
      })
      .catch(() => {
        // Non-fatal: overview KPIs/charts still render without complexity metrics.
      });

    fetchAnalyticsSummary()
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
          setLoadingSummary(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify('error', err instanceof Error ? err.message : '統計データの集計に失敗しました');
          setLoadingSummary(false);
        }
      });
    return () => {
      cancelled = true;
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

  const bubbleDatasets = useMemo(() => {
    const filtered = complexityMetrics.filter((law) => {
      if (bubbleLawType !== 'all' && law.law_type !== bubbleLawType) return false;
      const x = getMetricNumber(law, bubbleX);
      const y = getMetricNumber(law, bubbleY);
      return x !== null && y !== null;
    });

    const maxSizeVal = Math.max(
      1,
      ...filtered.map((law) => getMetricNumber(law, bubbleSize) ?? law.article_count),
    );

    const byType = new Map<string, BubbleDatum[]>();
    for (const law of filtered) {
      const x = getMetricNumber(law, bubbleX)!;
      const y = getMetricNumber(law, bubbleY)!;
      const sizeRaw = getMetricNumber(law, bubbleSize) ?? law.article_count;
      const r = Math.max(4.5, Math.min(24, 4.5 + Math.sqrt(Math.max(0, sizeRaw) / maxSizeVal) * 19.5));
      const list = byType.get(law.law_type) ?? [];
      list.push({ x, y, r, law });
      byType.set(law.law_type, list);
    }

    const orderedTypes = [
      ...LAW_TYPE_ORDER.filter((t) => byType.has(t)),
      ...Array.from(byType.keys()).filter((t) => !(LAW_TYPE_ORDER as readonly string[]).includes(t)),
    ];

    return orderedTypes.map((lawType) => {
      const palette = LAW_TYPE_COLORS[lawType] ?? LAW_TYPE_COLORS.その他;
      return {
        label: lawType,
        data: byType.get(lawType)!,
        backgroundColor: palette.fill,
        borderColor: palette.stroke,
        borderWidth: 1.2,
        hoverBorderColor: '#ffffff',
        hoverBorderWidth: 2,
      };
    });
  }, [complexityMetrics, bubbleLawType, bubbleX, bubbleY, bubbleSize]);

  const topYOutliers = useMemo(() => {
    return complexityMetrics
      .filter((law) => {
        if (bubbleLawType !== 'all' && law.law_type !== bubbleLawType) return false;
        return getMetricNumber(law, bubbleX) !== null && getMetricNumber(law, bubbleY) !== null;
      })
      .sort((a, b) => (getMetricNumber(b, bubbleY) ?? 0) - (getMetricNumber(a, bubbleY) ?? 0))
      .slice(0, 5);
  }, [complexityMetrics, bubbleLawType, bubbleX, bubbleY]);

  const handleEnrichComplexity = async () => {
    setEnrichingComplexity(true);
    try {
      const enriched = await enrichComplexityMetricsWithDuckDb(complexityMetrics);
      setComplexityMetrics(enriched);
      if (!userChangedYRef.current && enriched.some((m) => m.branch_rate !== null)) {
        setBubbleY('branch_rate');
      }
      onNotify('success', 'DuckDB で枝番率・平均文字数・定義用語数を補完集計しました');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : '複雑度指標の追加集計に失敗しました',
      );
    } finally {
      setEnrichingComplexity(false);
    }
  };

  const lawTypeDist = useMemo(() => {
    const dist =
      summary?.lawTypeDistribution && summary.lawTypeDistribution.length > 0
        ? summary.lawTypeDistribution
        : computeLawTypeDistribution(catalog);
    return dist.filter((d) => d.count > 0);
  }, [summary?.lawTypeDistribution, catalog]);

  // サマリー用 Chart.js インスタンス描画
  useEffect(() => {
    if (loadingSummary || !summary) return;
    const charts: Chart[] = [];

    const pushChart = (chart: Chart | null) => {
      if (chart) charts.push(chart);
    };

    pushChart(
      createSafeChart(eraCanvasRef.current, {
        type: 'bar',
        data: {
          labels: summary.eraDistribution.map((d) => d.era),
          datasets: [
            {
              label: '法令数',
              data: summary.eraDistribution.map((d) => d.count),
              backgroundColor: ['#64748b', '#94a3b8', '#38bdf8', '#818cf8', '#10b981', '#475569'],
              borderRadius: 6,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: '#cbd5e1' }, grid: { display: false } },
            y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.12)' } },
          },
        },
      }),
    );

    if (lawTypeDist.length > 0) {
      pushChart(
        createSafeChart(lawTypeCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: lawTypeDist.map((d) => d.lawType),
            datasets: [
              {
                label: '法令数',
                data: lawTypeDist.map((d) => d.count),
                backgroundColor: [
                  '#f43f5e',
                  '#38bdf8',
                  '#f59e0b',
                  '#94a3b8',
                  '#10b981',
                  '#a78bfa',
                  '#64748b',
                ],
                borderColor: '#111827',
                borderWidth: 2,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '58%',
            plugins: {
              legend: {
                position: 'right',
                labels: { color: '#cbd5e1', boxWidth: 12, padding: 12 },
              },
            },
          },
        }),
      );
    }

    pushChart(
      createSafeChart(topArticlesCanvasRef.current, {
        type: 'bar',
        data: {
          labels: summary.topLawsByArticles.map((d) =>
            d.law_title.length > 14 ? `${d.law_title.slice(0, 14)}…` : d.law_title,
          ),
          datasets: [
            {
              label: '条文数',
              data: summary.topLawsByArticles.map((d) => d.count),
              backgroundColor: '#38bdf8',
              borderRadius: 4,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          onClick: (_evt, elements) => {
            if (elements.length > 0) {
              const target = summary.topLawsByArticles[elements[0].index];
              if (target) onOpenLawInViewer(target.law_id);
            }
          },
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.12)' } },
            y: { ticks: { color: '#cbd5e1', font: { size: 11 } }, grid: { display: false } },
          },
        },
      }),
    );

    pushChart(
      createSafeChart(topTermsCanvasRef.current, {
        type: 'bar',
        data: {
          labels: summary.topLawsByTerms.map((d) =>
            d.law_title.length > 14 ? `${d.law_title.slice(0, 14)}…` : d.law_title,
          ),
          datasets: [
            {
              label: '定義用語数',
              data: summary.topLawsByTerms.map((d) => d.count),
              backgroundColor: '#10b981',
              borderRadius: 4,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          onClick: (_evt, elements) => {
            if (elements.length > 0) {
              const target = summary.topLawsByTerms[elements[0].index];
              if (target) onOpenLawInViewer(target.law_id);
            }
          },
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.12)' } },
            y: { ticks: { color: '#cbd5e1', font: { size: 11 } }, grid: { display: false } },
          },
        },
      }),
    );

    const extInbound = summary.topLawsByExternalInbound ?? [];
    if (extInbound.length > 0) {
      pushChart(
        createSafeChart(externalInboundCanvasRef.current, {
          type: 'bar',
          data: {
            labels: extInbound.map((d) =>
              d.law_title.length > 14 ? `${d.law_title.slice(0, 14)}…` : d.law_title,
            ),
            datasets: [
              {
                label: '他法令からの被参照数',
                data: extInbound.map((d) => d.count),
                backgroundColor: '#f59e0b',
                borderRadius: 4,
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            onClick: (_evt, elements) => {
              if (elements.length > 0) {
                const target = extInbound[elements[0].index];
                if (target) onOpenLawInViewer(target.law_id);
              }
            },
            plugins: { legend: { display: false } },
            scales: {
              x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.12)' } },
              y: { ticks: { color: '#cbd5e1', font: { size: 11 } }, grid: { display: false } },
            },
          },
        }),
      );
    }

    return () => {
      for (const chart of charts) {
        chart.destroy();
      }
    };
  }, [loadingSummary, summary, lawTypeDist]);

  // 法令複雑度バブルマップ描画
  useEffect(() => {
    if (loadingSummary || !summary || !bubbleCanvasRef.current || bubbleDatasets.length === 0) {
      return;
    }
    const xMeta = BUBBLE_X_OPTIONS.find((o) => o.key === bubbleX) ?? BUBBLE_X_OPTIONS[0];
    const yMeta = BUBBLE_Y_OPTIONS.find((o) => o.key === bubbleY) ?? BUBBLE_Y_OPTIONS[1];
    const sMeta = BUBBLE_SIZE_OPTIONS.find((o) => o.key === bubbleSize) ?? BUBBLE_SIZE_OPTIONS[0];

    const chart = createSafeChart<'bubble', BubbleDatum[]>(bubbleCanvasRef.current, {
      type: 'bubble',
      data: {
        datasets: bubbleDatasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_evt, elements) => {
          if (elements.length === 0) return;
          const hit = elements[0];
          const ds = bubbleDatasets[hit.datasetIndex];
          const datum = ds?.data[hit.index];
          if (datum?.law.law_id) {
            onOpenLawInViewer(datum.law.law_id);
          }
        },
        plugins: {
          legend: {
            position: 'top',
            labels: { color: '#cbd5e1', boxWidth: 10, padding: 12 },
          },
          tooltip: {
            callbacks: {
              title: (items) => {
                const raw = items[0]?.raw as BubbleDatum | undefined;
                return raw ? raw.law.law_title : '';
              },
              label: (ctx) => {
                const raw = ctx.raw as BubbleDatum | undefined;
                if (!raw) return '';
                const sVal = getMetricNumber(raw.law, bubbleSize) ?? raw.law.article_count;
                return [
                  `${raw.law.law_type}・${raw.law.law_num}`,
                  `${xMeta.label}: ${raw.x.toLocaleString()}${xMeta.unit}`,
                  `${yMeta.label}: ${raw.y.toLocaleString()}${yMeta.unit}`,
                  `サイズ (${sMeta.label}): ${sVal.toLocaleString()}${sMeta.unit}`,
                ];
              },
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `${xMeta.label} (${xMeta.unit})`, color: '#cbd5e1' },
            ticks: {
              color: '#94a3b8',
              callback: (v) => (bubbleX === 'year' ? String(v) : Number(v).toLocaleString()),
            },
            grid: { color: 'rgba(148,163,184,0.12)' },
          },
          y: {
            title: { display: true, text: `${yMeta.label} (${yMeta.unit})`, color: '#cbd5e1' },
            ticks: { color: '#94a3b8' },
            grid: { color: 'rgba(148,163,184,0.12)' },
          },
        },
      },
    });

    return () => {
      chart?.destroy();
    };
  }, [loadingSummary, summary, bubbleDatasets, bubbleX, bubbleY, bubbleSize]);

  const sqlChartSpec = useMemo(() => {
    if (!sqlResult || sqlResult.rows.length < 2 || sqlResult.rows.length > 50) {
      return null;
    }
    const cols = sqlResult.columns;
    const numericCol = cols.find((col) => {
      if (col === 'law_id' || col === 'article_num') return false;
      let numericHits = 0;
      for (const row of sqlResult.rows) {
        const v = row[col];
        if (typeof v === 'number' && Number.isFinite(v)) {
          numericHits++;
        } else if (typeof v === 'bigint') {
          numericHits++;
        } else if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) {
          numericHits++;
        }
      }
      return numericHits === sqlResult.rows.length;
    });
    if (!numericCol) return null;

    const labelCol =
      cols.find((c) => c === 'law_title' || c === 'title') ??
      cols.find((c) => c !== numericCol && c !== 'law_id' && c !== 'article_num') ??
      cols.find((c) => c !== numericCol);
    if (!labelCol) return null;
    return { labelCol, numericCol };
  }, [sqlResult]);

  useEffect(() => {
    if (sqlViewMode !== 'chart' || !sqlResult || !sqlChartSpec) return;
    const topRows = sqlResult.rows.slice(0, 25);
    const chart = createSafeChart(sqlChartCanvasRef.current, {
      type: 'bar',
      data: {
        labels: topRows.map((row) => {
          const raw = String(row[sqlChartSpec.labelCol] ?? '');
          return raw.length > 20 ? `${raw.slice(0, 20)}…` : raw;
        }),
        datasets: [
          {
            label: sqlChartSpec.numericCol,
            data: topRows.map((row) => Number(row[sqlChartSpec.numericCol] ?? 0)),
            backgroundColor: '#38bdf8',
            borderRadius: 4,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_evt, elements) => {
          if (elements.length > 0) {
            const row = topRows[elements[0].index];
            const lid = typeof row?.law_id === 'string' ? row.law_id : '';
            const art = typeof row?.article_num === 'string' ? row.article_num : undefined;
            if (lid) onOpenLawInViewer(lid, art);
          }
        },
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.12)' } },
          y: { ticks: { color: '#cbd5e1', font: { size: 11 } }, grid: { display: false } },
        },
      },
    });
    return () => {
      chart?.destroy();
    };
  }, [sqlViewMode, sqlResult, sqlChartSpec]);

  const handleRunSql = async () => {
    setSqlError(null);
    setRunningSql(true);
    try {
      const result = await runSandboxSql(sqlText);
      setSqlResult(result);
      setSqlViewMode('table');
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'クエリの実行に失敗しました');
    } finally {
      setRunningSql(false);
    }
  };

  const hasLawIdCol = sqlResult?.columns.includes('law_id') ?? false;
  const hasArticleNumCol = sqlResult?.columns.includes('article_num') ?? false;
  const activeYMeta = BUBBLE_Y_OPTIONS.find((o) => o.key === bubbleY) ?? BUBBLE_Y_OPTIONS[1];

  return (
    <div className="analytics-scroll">
      <div className="analytics-container">
        {loadingSummary || !summary ? (
          <div className="panel-card">
            <div className="empty-state">全法令データセットを集計中です...</div>
          </div>
        ) : (
          <>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">
                  収録法令数（改正版計 {summary.totalLawVersions.toLocaleString()} 件）
                </div>
                <div className="kpi-value">{summary.totalLaws.toLocaleString()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">総条文レコード数</div>
                <div className="kpi-value">{summary.totalArticles.toLocaleString()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">抽出された条文参照数</div>
                <div className="kpi-value">{summary.totalOutboundEdges.toLocaleString()}</div>
              </div>
              {summary.totalExternalEdges !== undefined && (
                <div className="kpi-card">
                  <div className="kpi-label">他法令参照エッジ数</div>
                  <div className="kpi-value">{summary.totalExternalEdges.toLocaleString()}</div>
                </div>
              )}
              <div className="kpi-card">
                <div className="kpi-label">抽出された定義用語数</div>
                <div className="kpi-value">{summary.totalDefinedTerms.toLocaleString()}</div>
              </div>
            </div>

            <div className="charts-grid">
              <div className="panel-card">
                <h3>元号別の法令分布</h3>
                <div className="chart-wrap">
                  <canvas ref={eraCanvasRef} />
                </div>
              </div>
              {lawTypeDist.length > 0 && (
                <div className="panel-card">
                  <h3>法令種別の分布</h3>
                  <div className="chart-wrap">
                    <canvas ref={lawTypeCanvasRef} />
                  </div>
                </div>
              )}
              <div className="panel-card">
                <h3>
                  <span>条文数 Top 15 法令</span>
                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>棒クリックで開く</span>
                </h3>
                <div className="chart-wrap">
                  <canvas ref={topArticlesCanvasRef} />
                </div>
              </div>
              <div className="panel-card">
                <h3>
                  <span>定義用語数 Top 10 法令</span>
                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>棒クリックで開く</span>
                </h3>
                <div className="chart-wrap">
                  <canvas ref={topTermsCanvasRef} />
                </div>
              </div>
              {(summary.topLawsByExternalInbound?.length ?? 0) > 0 && (
                <div className="panel-card">
                  <h3>
                    <span>他法令からの被参照数 Top 15</span>
                    <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>棒クリックで開く</span>
                  </h3>
                  <div className="chart-wrap">
                    <canvas ref={externalInboundCanvasRef} />
                  </div>
                </div>
              )}
            </div>

            {complexityMetrics.length > 0 && (
              <section className="panel-card" aria-label="日本法令 複雑度バブルマップ">
                <h3>
                  <span>日本法令 複雑度バブルマップ（主要 {complexityMetrics.length} 法令）</span>
                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                    バブルクリックで条文ビューワーを開く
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
                          disabled={disabled}
                          title={disabled ? '先に「DuckDB で枝番率・文字数を追加集計」を実行してください' : preset.label}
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
                        {enrichingComplexity
                          ? '集計中...'
                          : 'DuckDB で枝番率・文字数を追加集計'}
                      </button>
                    )}
                  </div>
                </div>

                {bubbleDatasets.length === 0 ? (
                  <div className="empty-state" style={{ padding: '2rem 0' }}>
                    現在の軸・種別フィルタに該当するデータがありません。
                  </div>
                ) : (
                  <div className="chart-wrap bubble-chart-wrap">
                    <canvas ref={bubbleCanvasRef} />
                  </div>
                )}

                {topYOutliers.length > 0 && (
                  <div style={{ marginTop: '0.8rem' }}>
                    <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginBottom: '0.35rem' }}>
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
                            onClick={() => onOpenLawInViewer(law.law_id)}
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
            )}
          </>
        )}

        <section className="panel-card">
          <h3>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <Terminal size={16} color="#38bdf8" />
              DuckDB-Wasm SQL Sandbox（テーブル名: <code>laws_articles</code>）
            </span>
          </h3>

          <div className="chip-row" style={{ marginBottom: '0.75rem' }}>
            {SQL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="chip"
                title={preset.description}
                onClick={() => setSqlText(preset.sql)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <textarea
            className="sql-editor"
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleRunSql();
              }
            }}
            spellCheck={false}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.6rem',
              marginTop: '0.65rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn primary"
                disabled={runningSql}
                onClick={handleRunSql}
              >
                <Play size={14} />
                {runningSql ? '実行中...' : 'SQL を実行 (Ctrl+Enter)'}
              </button>
              {sqlResult && (
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                  {sqlResult.rows.length} 行取得 ({sqlResult.elapsedMs} ms)
                  {sqlResult.truncated ? ' ※最大500行まで表示' : ''}
                </span>
              )}
            </div>

            {sqlResult && sqlResult.rows.length > 0 && (
              <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                {sqlChartSpec && (
                  <div className="segmented" style={{ width: 'auto' }}>
                    <button
                      type="button"
                      className={sqlViewMode === 'table' ? 'active' : ''}
                      onClick={() => setSqlViewMode('table')}
                    >
                      <Table2 size={13} style={{ marginRight: '0.25rem', verticalAlign: '-2px' }} />
                      テーブル
                    </button>
                    <button
                      type="button"
                      className={sqlViewMode === 'chart' ? 'active' : ''}
                      onClick={() => setSqlViewMode('chart')}
                    >
                      <BarChart3 size={13} style={{ marginRight: '0.25rem', verticalAlign: '-2px' }} />
                      チャート
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    triggerDownload(
                      'laws_query_result.csv',
                      'text/csv;charset=utf-8',
                      rowsToCsv(sqlResult.columns, sqlResult.rows),
                    )
                  }
                >
                  <Download size={14} />
                  CSV
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    triggerDownload(
                      'laws_query_result.json',
                      'application/json;charset=utf-8',
                      JSON.stringify(sqlResult.rows, null, 2),
                    )
                  }
                >
                  <Download size={14} />
                  JSON
                </button>
              </div>
            )}
          </div>

          {sqlError && (
            <div className="error-banner" style={{ marginTop: '0.75rem' }}>
              {sqlError}
            </div>
          )}

          {sqlResult && sqlResult.columns.length > 0 && (
            sqlViewMode === 'chart' && sqlChartSpec ? (
              <div className="chart-wrap" style={{ marginTop: '0.85rem', height: '320px' }}>
                <canvas ref={sqlChartCanvasRef} />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      {sqlResult.columns.map((col) => (
                        <th key={col}>{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sqlResult.rows.map((row, idx) => {
                      const rowLawId =
                        hasLawIdCol && row.law_id !== null && row.law_id !== undefined
                          ? String(row.law_id)
                          : '';
                      const rowArticleNum =
                        hasArticleNumCol &&
                        row.article_num !== null &&
                        row.article_num !== undefined
                          ? String(row.article_num)
                          : '';

                      return (
                        <tr key={idx}>
                          {sqlResult.columns.map((col) => {
                            const val = row[col];
                            const display =
                              val === null || val === undefined
                                ? ''
                                : Array.isArray(val) || typeof val === 'object'
                                  ? JSON.stringify(val)
                                  : String(val);

                            if (col === 'law_id' && rowLawId) {
                              return (
                                <td key={col} title={display}>
                                  <button
                                    type="button"
                                    className="sql-link-btn"
                                    onClick={() =>
                                      onOpenLawInViewer(rowLawId, rowArticleNum || undefined)
                                    }
                                  >
                                    {display}
                                  </button>
                                </td>
                              );
                            }

                            if (col === 'article_num' && rowLawId && rowArticleNum) {
                              return (
                                <td key={col} title={display}>
                                  <button
                                    type="button"
                                    className="sql-link-btn"
                                    onClick={() => onOpenLawInViewer(rowLawId, rowArticleNum)}
                                  >
                                    {display}
                                  </button>
                                </td>
                              );
                            }

                            return (
                              <td key={col} title={display}>
                                {display}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          )}
        </section>
      </div>
    </div>
  );
}
