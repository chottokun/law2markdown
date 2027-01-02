import { describe, expect, it } from 'vitest';
import {
  CASCADE_TIER_DEFINITIONS,
  CHART_THEME,
  ERA_COLORS,
  formatShortArticleLabel,
  GENOME_BAR_COLORS,
  GENOME_LEGEND_ITEMS,
  getEraColor,
  getLawTypeColor,
  getTreemapMetricMeta,
  LAW_TYPE_PALETTE,
  sanitizeSvgId,
  TREEMAP_METRICS,
  truncateForSvgWidth,
} from './vizTheme';

describe('vizTheme palettes and metadata', () => {
  it('returns configured law type palette entries and falls back to その他 for unknown or prototype keys', () => {
    expect(getLawTypeColor('憲法')).toEqual(LAW_TYPE_PALETTE.憲法);
    expect(getLawTypeColor('法律')).toEqual(LAW_TYPE_PALETTE.法律);
    expect(getLawTypeColor('政令')).toEqual(LAW_TYPE_PALETTE.政令);
    expect(getLawTypeColor('勅令')).toEqual(LAW_TYPE_PALETTE.勅令);
    expect(getLawTypeColor('府省令')).toEqual(LAW_TYPE_PALETTE.府省令);
    expect(getLawTypeColor('規則')).toEqual(LAW_TYPE_PALETTE.規則);
    expect(getLawTypeColor('未知の種別')).toEqual(LAW_TYPE_PALETTE.その他);
    expect(getLawTypeColor('toString')).toEqual(LAW_TYPE_PALETTE.その他);
  });

  it('returns era colors and falls back safely for unknown or prototype keys', () => {
    expect(getEraColor('明治')).toBe(ERA_COLORS.明治);
    expect(getEraColor('大正')).toBe(ERA_COLORS.大正);
    expect(getEraColor('昭和')).toBe(ERA_COLORS.昭和);
    expect(getEraColor('平成')).toBe(ERA_COLORS.平成);
    expect(getEraColor('令和')).toBe(ERA_COLORS.令和);
    expect(getEraColor('不明')).toBe(ERA_COLORS.その他);
    expect(getEraColor('constructor')).toBe(ERA_COLORS.その他);
  });

  it('provides consistent Treemap, Genome, Cascade, and Chart theme definitions', () => {
    expect(TREEMAP_METRICS.map((m) => m.key)).toEqual([
      'inbound',
      'outbound',
      'external',
      'terms',
      'branch',
    ]);
    expect(getTreemapMetricMeta('terms').unit).toBe('語');
    expect(getTreemapMetricMeta('branch').label).toBe('枝番分布');
    expect(GENOME_LEGEND_ITEMS).toHaveLength(Object.keys(GENOME_BAR_COLORS).length);
    for (const item of GENOME_LEGEND_ITEMS) {
      expect(item.color).toBe(GENOME_BAR_COLORS[item.kind]);
    }
    expect(CASCADE_TIER_DEFINITIONS).toHaveLength(5);
    expect(CASCADE_TIER_DEFINITIONS[0].color).toBe(LAW_TYPE_PALETTE.憲法.stroke);
    expect(CASCADE_TIER_DEFINITIONS[1].color).toBe(LAW_TYPE_PALETTE.法律.stroke);
    expect(CHART_THEME.tickPrimary).toBe('#cbd5e1');
  });
});

describe('formatShortArticleLabel', () => {
  it('formats standard, branch, multi-branch, and empty article numbers', () => {
    expect(formatShortArticleLabel('')).toBe('');
    expect(formatShortArticleLabel('1')).toBe('第1条');
    expect(formatShortArticleLabel('12')).toBe('第12条');
    expect(formatShortArticleLabel('12_2')).toBe('第12条の2');
    expect(formatShortArticleLabel('12_2_3')).toBe('第12条の2の3');
  });
});

describe('truncateForSvgWidth', () => {
  it('keeps text intact when it fits and truncates with ellipsis based on CJK vs ASCII widths', () => {
    expect(truncateForSvgWidth('', 100, 10)).toBe('');
    expect(truncateForSvgWidth('民法', 0, 10)).toBe('');
    expect(truncateForSvgWidth('民法', 100, 0)).toBe('');

    // CJK: 2 chars * 10px = 20px fits in 20px
    expect(truncateForSvgWidth('民法', 20, 10)).toBe('民法');
    // ASCII: 4 chars * 5.8px = 23.2px fits in 25px
    expect(truncateForSvgWidth('ABCD', 25, 10)).toBe('ABCD');
    // Long Japanese title truncated cleanly
    const truncatedJa = truncateForSvgWidth('特定商取引に関する法律施行規則', 60, 10);
    expect(truncatedJa.endsWith('…')).toBe(true);
    expect(truncatedJa.length).toBeLessThan('特定商取引に関する法律施行規則'.length);
    expect(truncatedJa).toBe('特定商取引…');
    // Very narrow width returns ellipsis only
    expect(truncateForSvgWidth('民法', 8, 10)).toBe('…');
    // Mixed ASCII/CJK width allows more ASCII chars than pure CJK
    expect(truncateForSvgWidth('abcde民法', 42, 10)).toBe('abcde…');
  });
});

describe('sanitizeSvgId', () => {
  it('strips unsafe characters such as colons and guarantees a valid SVG ID prefix', () => {
    expect(sanitizeSvgId(':r1:')).toBe('r1');
    expect(sanitizeSvgId('123:abc')).toBe('s-123abc');
    expect(sanitizeSvgId(':::')).toBe('svg-id');
    expect(sanitizeSvgId('valid_id-1')).toBe('valid_id-1');
  });
});
