import type { GenomeBar, TreemapMetric } from './vizLayouts';

export interface LawTypeColor {
  fill: string;
  stroke: string;
  border: string;
}

export const LAW_TYPE_PALETTE: Record<string, LawTypeColor> = {
  憲法: {
    fill: 'rgba(244, 63, 94, 0.58)',
    stroke: '#f43f5e',
    border: '#fda4af',
  },
  法律: {
    fill: 'rgba(56, 189, 248, 0.55)',
    stroke: '#38bdf8',
    border: '#7dd3fc',
  },
  政令: {
    fill: 'rgba(245, 158, 11, 0.58)',
    stroke: '#f59e0b',
    border: '#fcd34d',
  },
  勅令: {
    fill: 'rgba(148, 163, 184, 0.55)',
    stroke: '#94a3b8',
    border: '#cbd5e1',
  },
  府省令: {
    fill: 'rgba(16, 185, 129, 0.55)',
    stroke: '#10b981',
    border: '#6ee7b7',
  },
  規則: {
    fill: 'rgba(167, 139, 250, 0.58)',
    stroke: '#a78bfa',
    border: '#c4b5fd',
  },
  その他: {
    fill: 'rgba(100, 116, 139, 0.55)',
    stroke: '#64748b',
    border: '#94a3b8',
  },
};

export function getLawTypeColor(lawType: string): LawTypeColor {
  return Object.prototype.hasOwnProperty.call(LAW_TYPE_PALETTE, lawType)
    ? LAW_TYPE_PALETTE[lawType]
    : LAW_TYPE_PALETTE.その他;
}

export const ERA_COLORS: Record<string, string> = {
  明治: '#64748b',
  大正: '#94a3b8',
  昭和: '#38bdf8',
  平成: '#818cf8',
  令和: '#10b981',
  その他: '#475569',
};

export function getEraColor(era: string): string {
  return Object.prototype.hasOwnProperty.call(ERA_COLORS, era)
    ? ERA_COLORS[era]
    : ERA_COLORS.その他;
}

export const CHART_THEME = {
  tickPrimary: '#cbd5e1',
  tickSecondary: '#94a3b8',
  grid: 'rgba(148,163,184,0.12)',
  cardBorder: '#111827',
  primaryBar: '#38bdf8',
  termsBar: '#10b981',
  externalInboundBar: '#f59e0b',
} as const;

export interface TreemapMetricMeta {
  key: TreemapMetric;
  label: string;
  unit: string;
  colorRgb: string;
  hex: string;
}

export const TREEMAP_METRICS: readonly TreemapMetricMeta[] = [
  { key: 'inbound', label: '被参照ハブ', unit: '件', colorRgb: '245, 158, 11', hex: '#f59e0b' },
  { key: 'outbound', label: '参照元', unit: '件', colorRgb: '56, 189, 248', hex: '#38bdf8' },
  { key: 'external', label: '他法令参照', unit: '件', colorRgb: '16, 185, 129', hex: '#10b981' },
  { key: 'terms', label: '定義用語', unit: '語', colorRgb: '167, 139, 250', hex: '#a78bfa' },
  { key: 'branch', label: '枝番分布', unit: '%', colorRgb: '244, 63, 94', hex: '#f43f5e' },
];

export function getTreemapMetricMeta(metric: TreemapMetric): TreemapMetricMeta {
  return TREEMAP_METRICS.find((m) => m.key === metric) ?? TREEMAP_METRICS[0];
}

export const GENOME_BAR_COLORS: Record<GenomeBar['kind'], string> = {
  branch: '#f43f5e',
  hub: '#f59e0b',
  external: '#10b981',
  defined: '#a78bfa',
  normal: '#38bdf8',
};

export interface GenomeLegendItem {
  kind: GenomeBar['kind'];
  label: string;
  color: string;
}

export const GENOME_LEGEND_ITEMS: readonly GenomeLegendItem[] = [
  { kind: 'normal', label: '通常', color: GENOME_BAR_COLORS.normal },
  { kind: 'branch', label: '枝番（改正追加）', color: GENOME_BAR_COLORS.branch },
  { kind: 'hub', label: '被参照ハブ', color: GENOME_BAR_COLORS.hub },
  { kind: 'external', label: '他法令参照', color: GENOME_BAR_COLORS.external },
  { kind: 'defined', label: '用語定義', color: GENOME_BAR_COLORS.defined },
];

export interface CascadeTierDefinition {
  tier: number;
  label: string;
  color: string;
}

export const CASCADE_TIER_DEFINITIONS: readonly CascadeTierDefinition[] = [
  { tier: 0, label: '憲法', color: LAW_TYPE_PALETTE.憲法.stroke },
  { tier: 1, label: '法律', color: LAW_TYPE_PALETTE.法律.stroke },
  { tier: 2, label: '政令・勅令', color: LAW_TYPE_PALETTE.政令.stroke },
  { tier: 3, label: '府省令', color: LAW_TYPE_PALETTE.府省令.stroke },
  { tier: 4, label: '規則・その他', color: LAW_TYPE_PALETTE.規則.stroke },
];

/**
 * 条番号文字列（例: `12`, `12_2`, `12_2_3`）を短縮表示ラベル（例: `第12条`, `第12条の2`, `第12条の2の3`）に整形する。
 */
export function formatShortArticleLabel(articleNum: string): string {
  if (!articleNum) return '';
  const parts = articleNum.split('_');
  if (parts.length === 1) return `第${parts[0]}条`;
  return `第${parts[0]}条の${parts.slice(1).join('の')}`;
}

function estimateCharWidth(char: string, fontSizePx: number): number {
  const code = char.codePointAt(0) ?? 0;
  return code <= 0x7f ? fontSizePx * 0.58 : fontSizePx * 1.0;
}

/**
 * SVG の利用可能幅（px）とフォントサイズ（px）に基づき、収まらない文字列を末尾 `…` で省略する。
 * 全角文字は 1.0em、ASCII 半角文字は 0.58em として概算する。
 */
export function truncateForSvgWidth(
  text: string,
  availablePx: number,
  fontSizePx: number,
): string {
  if (!text) return '';
  if (availablePx <= 0 || fontSizePx <= 0) return '';

  const chars = Array.from(text);
  let totalWidth = 0;
  for (const ch of chars) {
    totalWidth += estimateCharWidth(ch, fontSizePx);
  }
  if (totalWidth <= availablePx) {
    return text;
  }

  const ellipsisWidth = fontSizePx * 1.0;
  if (availablePx <= ellipsisWidth) {
    return '…';
  }

  let accWidth = 0;
  let result = '';
  for (const ch of chars) {
    const w = estimateCharWidth(ch, fontSizePx);
    if (accWidth + w + ellipsisWidth > availablePx) {
      break;
    }
    accWidth += w;
    result += ch;
  }
  return result ? `${result}…` : '…';
}

/**
 * React `useId()` 由来などの文字列から `:` 等の特殊文字を除去し、安全な SVG ID プレフィックスを返す。
 */
export function sanitizeSvgId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) return 'svg-id';
  return /^[a-zA-Z_]/.test(cleaned) ? cleaned : `s-${cleaned}`;
}
