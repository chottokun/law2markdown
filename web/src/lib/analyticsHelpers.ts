import type { LawCatalogEntry } from './types';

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
