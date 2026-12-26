import { CORE_LAWS } from './constants';
import type { LawCatalogEntry, LawComplexityMetric, MacroGraphData } from './types';

/**
 * e-Gov の改正版別 law_id（例: `325AC0000000226_20250401_...`）から
 * 同一法令を表すベースキーを抽出する。
 */
export function getBaseLawKey(lawId: string, lawNum: string, lawTitle: string): string {
  const prefix = lawId.split('_')[0]?.trim();
  if (prefix) return prefix;
  return lawNum.trim() || lawTitle.trim();
}

/**
 * 同一法令の改正版・未施行版を1件の代表エントリへ集約する。
 * law_id 昇順の先頭（現行・最早施行版）を代表として残し、article_count 降順で返す。
 */
export function deduplicateLawCatalog(catalog: LawCatalogEntry[]): LawCatalogEntry[] {
  const byKey = new Map<string, LawCatalogEntry>();

  for (const entry of catalog) {
    const key = getBaseLawKey(entry.law_id, entry.law_num, entry.law_title);
    const existing = byKey.get(key);
    if (!existing || entry.law_id.localeCompare(existing.law_id) < 0) {
      byKey.set(key, entry);
    }
  }

  return Array.from(byKey.values()).sort(
    (a, b) => b.article_count - a.article_count || a.law_title.localeCompare(b.law_title, 'ja'),
  );
}

/**
 * ランキング行から同一法令（law_id プレフィックス / law_title）の重複を除外して上位 limit 件を返す。
 */
export function deduplicateLawRanking<
  T extends { law_id: string; law_title: string; count: number },
>(rows: T[], limit: number): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const row of rows) {
    const key = getBaseLawKey(row.law_id, '', row.law_title);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
    if (result.length >= limit) break;
  }

  return result;
}

export const LAW_TYPE_ORDER = [
  '憲法',
  '法律',
  '政令',
  '勅令',
  '府省令',
  '規則',
  'その他',
] as const;

/**
 * 法令番号文字列から法令種別（憲法・法律・政令・勅令・府省令・規則・その他）を判定する。
 */
export function classifyLawTypeFromLawNum(lawNum: string): string {
  if (lawNum.includes('憲法')) return '憲法';
  if (lawNum.includes('法律')) return '法律';
  if (lawNum.includes('政令')) return '政令';
  if (lawNum.includes('勅令')) return '勅令';
  if (
    lawNum.includes('府省令') ||
    lawNum.includes('省令') ||
    lawNum.includes('府令') ||
    lawNum.includes('庁令')
  ) {
    return '府省令';
  }
  if (lawNum.includes('規則')) return '規則';
  return 'その他';
}

/**
 * カタログ（基本法令単位に重複集約済み）から法令種別ごとの件数を算出する。
 */
export function computeLawTypeDistribution(
  catalog: LawCatalogEntry[],
): { lawType: string; count: number }[] {
  const unique = deduplicateLawCatalog(catalog);
  const counts = new Map<string, number>(LAW_TYPE_ORDER.map((t) => [t, 0]));
  for (const law of unique) {
    const t = classifyLawTypeFromLawNum(law.law_num);
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return LAW_TYPE_ORDER.map((lawType) => ({ lawType, count: counts.get(lawType) ?? 0 }));
}

const ERA_OFFSETS: Record<string, number> = {
  明治: 1867,
  大正: 1911,
  昭和: 1925,
  平成: 1988,
  令和: 2018,
};

const YEAR_KANJI_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const YEAR_KANJI_UNITS: Record<string, number> = {
  十: 10,
  百: 100,
};

function parseEraYearNumber(raw: string): number {
  if (raw === '元') return 1;
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  if (Array.from(raw).every((ch) => ch in YEAR_KANJI_DIGITS)) {
    return Array.from(raw).reduce((acc, ch) => acc * 10 + YEAR_KANJI_DIGITS[ch], 0);
  }
  let total = 0;
  let curr = 0;
  let hasDigit = false;
  for (const ch of raw) {
    if (ch in YEAR_KANJI_DIGITS) {
      curr = YEAR_KANJI_DIGITS[ch];
      hasDigit = true;
    } else if (ch in YEAR_KANJI_UNITS) {
      total += (hasDigit ? curr : 1) * YEAR_KANJI_UNITS[ch];
      curr = 0;
      hasDigit = false;
    }
  }
  return total + (hasDigit ? curr : 0);
}

/**
 * 法令番号文字列（例: `明治二十九年法律第八十九号`, `令和元年法律第一号`）から公布年（西暦）を抽出する。
 */
export function parsePromulgationYearFromLawNum(lawNum: string): number | null {
  const match = /^(明治|大正|昭和|平成|令和)(元|[〇零一二三四五六七八九十百\d]+)年/.exec(
    lawNum.trim(),
  );
  if (!match) return null;
  const offset = ERA_OFFSETS[match[1]];
  if (offset === undefined) return null;
  const eraYear = parseEraYearNumber(match[2]);
  if (eraYear <= 0) return null;
  const year = offset + eraYear;
  return year >= 1868 && year <= 2100 ? year : null;
}

/**
 * 旧形式の laws_summary.json（lawComplexity 未収録）向けに、カタログと macroGraph から
 * 複雑度バブルマップ用の初期指標リストを生成する。
 */
export function buildFallbackComplexityMetrics(
  catalog: LawCatalogEntry[],
  macroGraph: MacroGraphData | null,
  limit = 300,
): LawComplexityMetric[] {
  const unique = deduplicateLawCatalog(catalog);
  const byBase = new Map<string, LawCatalogEntry>();
  for (const law of unique) {
    byBase.set(getBaseLawKey(law.law_id, law.law_num, law.law_title), law);
  }

  const macroByBase = new Map<string, { inWeight: number; outWeight: number }>();
  for (const node of macroGraph?.nodes ?? []) {
    const baseKey = getBaseLawKey(node.law_id, node.law_num, node.law_title);
    macroByBase.set(baseKey, { inWeight: node.in_weight, outWeight: node.out_weight });
  }

  const selected: LawCatalogEntry[] = [];
  const seen = new Set<string>();
  const addEntry = (entry: LawCatalogEntry | undefined) => {
    if (!entry || seen.has(entry.law_id) || selected.length >= limit) return;
    seen.add(entry.law_id);
    selected.push(entry);
  };

  for (const core of CORE_LAWS) {
    addEntry(byBase.get(core.idPrefix));
  }
  for (const law of unique.slice(0, Math.min(150, limit))) {
    addEntry(law);
  }
  const hubSorted = Array.from(macroByBase.entries())
    .sort((a, b) => b[1].inWeight + b[1].outWeight - (a[1].inWeight + a[1].outWeight))
    .map(([base]) => byBase.get(base));
  for (const law of hubSorted) {
    if (selected.length >= limit) break;
    addEntry(law);
  }
  for (const law of unique) {
    if (selected.length >= limit) break;
    addEntry(law);
  }

  return selected
    .sort((a, b) => b.article_count - a.article_count || a.law_id.localeCompare(b.law_id))
    .map((law) => {
      const baseKey = getBaseLawKey(law.law_id, law.law_num, law.law_title);
      const weights = macroByBase.get(baseKey);
      return {
        law_id: law.law_id,
        law_title: law.law_title,
        law_num: law.law_num,
        law_type: classifyLawTypeFromLawNum(law.law_num),
        year: parsePromulgationYearFromLawNum(law.law_num),
        article_count: law.article_count,
        branch_count: null,
        branch_rate: null,
        avg_chars: null,
        max_bracket_depth: null,
        avg_bracket_depth: null,
        in_weight: weights?.inWeight ?? 0,
        out_weight: weights?.outWeight ?? 0,
        internal_edges: null,
        term_count: null,
        yomikae_count: null,
      };
    });
}
