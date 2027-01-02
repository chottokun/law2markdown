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
import { LAW_TYPE_ORDER } from './analyticsHelpers';
import type { LawComplexityMetric, SqlQueryResult } from './types';
import { CHART_THEME, getEraColor, getLawTypeColor } from './vizTheme';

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

export type BubbleXKey = 'year' | 'article_count' | 'out_weight' | 'avg_chars';
export type BubbleYKey =
  | 'branch_rate'
  | 'in_weight'
  | 'avg_chars'
  | 'max_bracket_depth'
  | 'article_count'
  | 'yomikae_count';
export type BubbleSizeKey = 'article_count' | 'in_weight' | 'out_weight' | 'term_count';

export interface BubbleDatum {
  x: number;
  y: number;
  r: number;
  law: LawComplexityMetric;
}

export interface BubbleDataset {
  label: string;
  data: BubbleDatum[];
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
  hoverBorderColor: string;
  hoverBorderWidth: number;
}

export const BUBBLE_X_OPTIONS: { key: BubbleXKey; label: string; unit: string }[] = [
  { key: 'year', label: '公布年', unit: '年' },
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'out_weight', label: '他法令参照数', unit: '件' },
  { key: 'avg_chars', label: '平均文字数', unit: '字' },
];

export const BUBBLE_Y_OPTIONS: {
  key: BubbleYKey;
  label: string;
  unit: string;
  needsDetail?: boolean;
  needsBracket?: boolean;
}[] = [
  { key: 'branch_rate', label: '枝番率', unit: '%', needsDetail: true },
  { key: 'in_weight', label: '他法令被参照数', unit: '件' },
  { key: 'avg_chars', label: '平均文字数', unit: '字', needsDetail: true },
  { key: 'max_bracket_depth', label: '最大括弧深さ', unit: '重', needsBracket: true },
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'yomikae_count', label: '読替え件数', unit: '件', needsDetail: true },
];

export const BUBBLE_SIZE_OPTIONS: {
  key: BubbleSizeKey;
  label: string;
  unit: string;
  needsDetail?: boolean;
}[] = [
  { key: 'article_count', label: '条文数', unit: '条' },
  { key: 'in_weight', label: '他法令被参照数', unit: '件' },
  { key: 'out_weight', label: '他法令参照数', unit: '件' },
  { key: 'term_count', label: '定義用語数', unit: '語', needsDetail: true },
];

export const BUBBLE_PRESETS: {
  id: string;
  label: string;
  x: BubbleXKey;
  y: BubbleYKey;
  size: BubbleSizeKey;
  needsDetail?: boolean;
}[] = [
  { id: 'hist-impact', label: '歴史 × 影響力', x: 'year', y: 'in_weight', size: 'article_count' },
  {
    id: 'hist-branch',
    label: '歴史 × 枝番率',
    x: 'year',
    y: 'branch_rate',
    size: 'article_count',
    needsDetail: true,
  },
  {
    id: 'scale-chars',
    label: '規模 × 平均文字数',
    x: 'article_count',
    y: 'avg_chars',
    size: 'in_weight',
    needsDetail: true,
  },
  { id: 'scale-ext', label: '規模 × 他法令参照', x: 'article_count', y: 'in_weight', size: 'out_weight' },
];

export interface SqlChartSpec {
  labelCol: string;
  numericCol: string;
}

export function getMetricNumber(
  law: LawComplexityMetric,
  key: BubbleXKey | BubbleYKey | BubbleSizeKey,
): number | null {
  const raw = law[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function createSafeChart<TType extends ChartType, TData = DefaultDataPoint<TType>>(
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

function setPointerCursor(
  event: { native?: Event | null },
  hasElements: boolean,
): void {
  const target = event.native?.target;
  if (target instanceof HTMLElement) {
    target.style.cursor = hasElements ? 'pointer' : 'default';
  }
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

export function buildEraBarChartConfig(
  eraDistribution: { era: string; count: number }[],
): ChartConfiguration<'bar'> {
  return {
    type: 'bar',
    data: {
      labels: eraDistribution.map((d) => d.era),
      datasets: [
        {
          label: '法令数',
          data: eraDistribution.map((d) => d.count),
          backgroundColor: eraDistribution.map((d) => getEraColor(d.era)),
          borderRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: CHART_THEME.tickPrimary }, grid: { display: false } },
        y: { ticks: { color: CHART_THEME.tickSecondary }, grid: { color: CHART_THEME.grid } },
      },
    },
  };
}

export function buildLawTypeDoughnutChartConfig(
  lawTypeDist: { lawType: string; count: number }[],
): ChartConfiguration<'doughnut'> {
  return {
    type: 'doughnut',
    data: {
      labels: lawTypeDist.map((d) => d.lawType),
      datasets: [
        {
          label: '法令数',
          data: lawTypeDist.map((d) => d.count),
          backgroundColor: lawTypeDist.map((d) => getLawTypeColor(d.lawType).stroke),
          borderColor: CHART_THEME.cardBorder,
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
          labels: { color: CHART_THEME.tickPrimary, boxWidth: 12, padding: 12 },
        },
      },
    },
  };
}

export interface RankingItem {
  law_id: string;
  law_title: string;
  count: number;
}

export function buildHorizontalRankingBarChartConfig({
  items,
  datasetLabel,
  color,
  onSelectItem,
}: {
  items: RankingItem[];
  datasetLabel: string;
  color: string;
  onSelectItem: (item: RankingItem) => void;
}): ChartConfiguration<'bar'> {
  return {
    type: 'bar',
    data: {
      labels: items.map((d) => truncateLabel(d.law_title, 14)),
      datasets: [
        {
          label: datasetLabel,
          data: items.map((d) => d.count),
          backgroundColor: color,
          borderRadius: 4,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      onHover: (evt, elements) => setPointerCursor(evt, elements.length > 0),
      onClick: (_evt, elements) => {
        if (elements.length > 0) {
          const target = items[elements[0].index];
          if (target) onSelectItem(target);
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (tooltipItems) => {
              const idx = tooltipItems[0]?.dataIndex;
              if (idx === undefined) return '';
              return items[idx]?.law_title ?? '';
            },
          },
        },
      },
      scales: {
        x: { ticks: { color: CHART_THEME.tickSecondary }, grid: { color: CHART_THEME.grid } },
        y: { ticks: { color: CHART_THEME.tickPrimary, font: { size: 11 } }, grid: { display: false } },
      },
    },
  };
}

export function buildBubbleDatasets(
  metrics: LawComplexityMetric[],
  {
    xKey,
    yKey,
    sizeKey,
    lawTypeFilter,
  }: {
    xKey: BubbleXKey;
    yKey: BubbleYKey;
    sizeKey: BubbleSizeKey;
    lawTypeFilter: string;
  },
): BubbleDataset[] {
  const filtered = metrics.filter((law) => {
    if (lawTypeFilter !== 'all' && law.law_type !== lawTypeFilter) return false;
    return getMetricNumber(law, xKey) !== null && getMetricNumber(law, yKey) !== null;
  });

  if (filtered.length === 0) return [];

  let maxSizeVal = 1;
  for (const law of filtered) {
    const val = getMetricNumber(law, sizeKey) ?? 0;
    if (val > maxSizeVal) {
      maxSizeVal = val;
    }
  }

  const byType = new Map<string, BubbleDatum[]>();
  for (const law of filtered) {
    const x = getMetricNumber(law, xKey)!;
    const y = getMetricNumber(law, yKey)!;
    const sizeRaw = getMetricNumber(law, sizeKey) ?? 0;
    const r = Math.max(
      4.5,
      Math.min(24, 4.5 + Math.sqrt(Math.max(0, sizeRaw) / maxSizeVal) * 19.5),
    );
    const list = byType.get(law.law_type) ?? [];
    list.push({ x, y, r, law });
    byType.set(law.law_type, list);
  }

  const orderedTypes = [
    ...LAW_TYPE_ORDER.filter((t) => byType.has(t)),
    ...Array.from(byType.keys()).filter((t) => !(LAW_TYPE_ORDER as readonly string[]).includes(t)),
  ];

  return orderedTypes.map((lawType) => {
    const palette = getLawTypeColor(lawType);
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
}

export function getTopBubbleOutliers(
  metrics: LawComplexityMetric[],
  {
    xKey,
    yKey,
    lawTypeFilter,
    limit = 5,
  }: {
    xKey: BubbleXKey;
    yKey: BubbleYKey;
    lawTypeFilter: string;
    limit?: number;
  },
): LawComplexityMetric[] {
  return metrics
    .filter((law) => {
      if (lawTypeFilter !== 'all' && law.law_type !== lawTypeFilter) return false;
      return getMetricNumber(law, xKey) !== null && getMetricNumber(law, yKey) !== null;
    })
    .sort((a, b) => (getMetricNumber(b, yKey) ?? 0) - (getMetricNumber(a, yKey) ?? 0))
    .slice(0, limit);
}

export function buildComplexityBubbleChartConfig({
  datasets,
  xKey,
  yKey,
  sizeKey,
  onSelectLaw,
}: {
  datasets: BubbleDataset[];
  xKey: BubbleXKey;
  yKey: BubbleYKey;
  sizeKey: BubbleSizeKey;
  onSelectLaw: (lawId: string) => void;
}): ChartConfiguration<'bubble', BubbleDatum[]> {
  const xMeta = BUBBLE_X_OPTIONS.find((o) => o.key === xKey) ?? BUBBLE_X_OPTIONS[0];
  const yMeta = BUBBLE_Y_OPTIONS.find((o) => o.key === yKey) ?? BUBBLE_Y_OPTIONS[1];
  const sMeta = BUBBLE_SIZE_OPTIONS.find((o) => o.key === sizeKey) ?? BUBBLE_SIZE_OPTIONS[0];

  const formatMetric = (value: number, key: BubbleXKey | BubbleYKey, unit: string) =>
    key === 'year' ? `${value}${unit}` : `${value.toLocaleString()}${unit}`;

  return {
    type: 'bubble',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onHover: (evt, elements) => setPointerCursor(evt, elements.length > 0),
      onClick: (_evt, elements) => {
        if (elements.length === 0) return;
        const hit = elements[0];
        const ds = datasets[hit.datasetIndex];
        const datum = ds?.data[hit.index];
        if (datum?.law.law_id) {
          onSelectLaw(datum.law.law_id);
        }
      },
      plugins: {
        legend: {
          position: 'top',
          labels: { color: CHART_THEME.tickPrimary, boxWidth: 10, padding: 12 },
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
              const sVal = getMetricNumber(raw.law, sizeKey);
              const sizeLine =
                sVal === null
                  ? `サイズ (${sMeta.label}): データなし`
                  : `サイズ (${sMeta.label}): ${sVal.toLocaleString()}${sMeta.unit}`;
              return [
                `${raw.law.law_type}・${raw.law.law_num}`,
                `${xMeta.label}: ${formatMetric(raw.x, xKey, xMeta.unit)}`,
                `${yMeta.label}: ${formatMetric(raw.y, yKey, yMeta.unit)}`,
                sizeLine,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          title: { display: true, text: `${xMeta.label} (${xMeta.unit})`, color: CHART_THEME.tickPrimary },
          ticks: {
            color: CHART_THEME.tickSecondary,
            callback: (v) => (xKey === 'year' ? String(v) : Number(v).toLocaleString()),
          },
          grid: { color: CHART_THEME.grid },
        },
        y: {
          title: { display: true, text: `${yMeta.label} (${yMeta.unit})`, color: CHART_THEME.tickPrimary },
          ticks: { color: CHART_THEME.tickSecondary },
          grid: { color: CHART_THEME.grid },
        },
      },
    },
  };
}

export function detectSqlChartSpec(sqlResult: SqlQueryResult | null): SqlChartSpec | null {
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
      } else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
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
}

export function buildSqlBarChartConfig(
  sqlResult: SqlQueryResult,
  spec: SqlChartSpec,
  onSelectRow: (lawId: string, articleNum?: string) => void,
): ChartConfiguration<'bar'> {
  const topRows = sqlResult.rows.slice(0, 25);
  const fullLabels = topRows.map((row) => String(row[spec.labelCol] ?? ''));
  const hasLawId = sqlResult.columns.includes('law_id');

  return {
    type: 'bar',
    data: {
      labels: fullLabels.map((raw) => truncateLabel(raw, 20)),
      datasets: [
        {
          label: spec.numericCol,
          data: topRows.map((row) => Number(row[spec.numericCol] ?? 0)),
          backgroundColor: CHART_THEME.primaryBar,
          borderRadius: 4,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      onHover: (evt, elements) => {
        if (!hasLawId) {
          setPointerCursor(evt, false);
          return;
        }
        const hitRow = elements.length > 0 ? topRows[elements[0].index] : undefined;
        const clickable = typeof hitRow?.law_id === 'string' && hitRow.law_id.length > 0;
        setPointerCursor(evt, clickable);
      },
      onClick: (_evt, elements) => {
        if (!hasLawId || elements.length === 0) return;
        const row = topRows[elements[0].index];
        const lid = typeof row?.law_id === 'string' ? row.law_id : '';
        const art = typeof row?.article_num === 'string' ? row.article_num : undefined;
        if (lid) onSelectRow(lid, art);
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (tooltipItems) => {
              const idx = tooltipItems[0]?.dataIndex;
              if (idx === undefined) return '';
              return fullLabels[idx] ?? '';
            },
          },
        },
      },
      scales: {
        x: { ticks: { color: CHART_THEME.tickSecondary }, grid: { color: CHART_THEME.grid } },
        y: { ticks: { color: CHART_THEME.tickPrimary, font: { size: 11 } }, grid: { display: false } },
      },
    },
  };
}
