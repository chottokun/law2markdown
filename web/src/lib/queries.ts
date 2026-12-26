import {
  buildFallbackComplexityMetrics,
  classifyLawTypeFromLawNum,
  deduplicateLawCatalog,
  deduplicateLawRanking,
  getBaseLawKey,
} from './analyticsHelpers';
import { INTEGRITY_JSON_URL, SUMMARY_JSON_URL } from './constants';
import { getDuckDb } from './duckdb';
import { extractEraFromLawNum, parseExternalReference } from './graphBuilder';
import { stripHtmlTags } from './sanitize';
import { validateReadOnlySql } from './sqlSafety';
import type {
  AnalyticsSummary,
  ArticleContentRow,
  ArticleDetail,
  ArticleSummary,
  ExternalInboundHit,
  IntegrityIssueItem,
  IntegrityLawStat,
  IntegritySummary,
  LawCatalogEntry,
  LawComplexityMetric,
  MacroGraphData,
  MacroGraphEdge,
  MacroGraphNode,
  PopularTermEntry,
  SearchResultEntry,
  SqlQueryResult,
  TermDefinitionHit,
} from './types';

interface TableCapabilities {
  hasExternalReferences: boolean;
  hasYomikaeRules: boolean;
}

let catalogCache: LawCatalogEntry[] | null = null;
let analyticsCache: AnalyticsSummary | null = null;
let topTermsCache: PopularTermEntry[] | null = null;
let summaryFetchPromise: Promise<boolean> | null = null;
let tableCapabilities: TableCapabilities | null = null;
let macroGraphCache: MacroGraphData | null = null;
let lawComplexityCache: LawComplexityMetric[] | null = null;
let integritySummaryCache: IntegritySummary | null | undefined = undefined;

export function resetQueryCaches(): void {
  catalogCache = null;
  analyticsCache = null;
  topTermsCache = null;
  summaryFetchPromise = null;
  tableCapabilities = null;
  macroGraphCache = null;
  lawComplexityCache = null;
  integritySummaryCache = undefined;
}

async function getTableCapabilities(): Promise<TableCapabilities> {
  if (tableCapabilities !== null) {
    return tableCapabilities;
  }
  try {
    const { conn } = await getDuckDb();
    const table = await conn.query('DESCRIBE laws_articles');
    const rows = table.toArray() as Record<string, unknown>[];
    const colNames = new Set(rows.map((r) => String(r.column_name ?? '')));
    tableCapabilities = {
      hasExternalReferences: colNames.has('external_references'),
      hasYomikaeRules: colNames.has('yomikae_rules_json'),
    };
  } catch {
    tableCapabilities = { hasExternalReferences: false, hasYomikaeRules: false };
  }
  return tableCapabilities;
}

async function tryLoadRemoteSummary(): Promise<boolean> {
  if (catalogCache && analyticsCache) {
    return true;
  }
  if (summaryFetchPromise) {
    return summaryFetchPromise;
  }

  summaryFetchPromise = (async () => {
    if (typeof fetch !== 'function') return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(SUMMARY_JSON_URL, { signal: controller.signal });
      if (!res.ok) return false;
      const payload = (await res.json()) as {
        catalog?: LawCatalogEntry[];
        analytics?: AnalyticsSummary;
        macroGraph?: MacroGraphData;
        lawComplexity?: LawComplexityMetric[];
      };
      if (
        !Array.isArray(payload?.catalog) ||
        !payload?.analytics ||
        typeof payload.analytics.totalArticles !== 'number'
      ) {
        return false;
      }
      catalogCache = payload.catalog;
      analyticsCache = payload.analytics;
      if (
        payload.macroGraph &&
        Array.isArray(payload.macroGraph.nodes) &&
        Array.isArray(payload.macroGraph.edges)
      ) {
        macroGraphCache = payload.macroGraph;
      }
      if (Array.isArray(payload.lawComplexity)) {
        lawComplexityCache = payload.lawComplexity;
      }
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  })();

  return summaryFetchPromise;
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'bigint') return Number(val);
  return Number(val ?? 0) || 0;
}

function toStringArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v));
  if (
    typeof val === 'object' &&
    'toArray' in val &&
    typeof (val as { toArray: unknown }).toArray === 'function'
  ) {
    return Array.from((val as { toArray: () => unknown[] }).toArray(), (v) => String(v));
  }
  if (typeof Symbol !== 'undefined' && Symbol.iterator in Object(val)) {
    return Array.from(val as Iterable<unknown>, (v) => String(v));
  }
  return [];
}

function normalizeCellValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') {
    return val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(val)
      : val.toString();
  }
  if (
    typeof val === 'object' &&
    'toArray' in val &&
    typeof (val as { toArray: unknown }).toArray === 'function'
  ) {
    return Array.from((val as { toArray: () => unknown[] }).toArray(), normalizeCellValue);
  }
  return val;
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 全法令一覧（メタデータ＋条文数）を取得する。content カラムは読み込まない。
 */
export async function fetchLawCatalog(): Promise<LawCatalogEntry[]> {
  if (catalogCache) {
    return catalogCache;
  }
  if (await tryLoadRemoteSummary() && catalogCache) {
    return catalogCache;
  }

  const { conn } = await getDuckDb();
  const table = await conn.query(`
    SELECT
      law_id,
      MIN(law_num) AS law_num,
      MIN(law_title) AS law_title,
      COUNT(*) AS article_count
    FROM laws_articles
    GROUP BY law_id
    ORDER BY article_count DESC, law_title ASC
  `);

  const rows = table.toArray() as Record<string, unknown>[];
  catalogCache = rows.map((row) => ({
    law_id: String(row.law_id ?? ''),
    law_num: String(row.law_num ?? ''),
    law_title: String(row.law_title ?? ''),
    article_count: toNumber(row.article_count),
  }));
  return catalogCache;
}

/**
 * 指定法令の条文一覧（本文以外のメタデータ・参照関係・定義用語）を取得する。
 */
export async function fetchLawArticles(lawId: string): Promise<ArticleSummary[]> {
  const caps = await getTableCapabilities();
  const { conn } = await getDuckDb();
  const extSelect = caps.hasExternalReferences ? ',\n      external_references' : '';
  const stmt = await conn.prepare(`
    SELECT
      law_id,
      article_num,
      hierarchy_path,
      title,
      outbound_references,
      inbound_references${extSelect},
      defined_terms
    FROM laws_articles
    WHERE law_id = ?
      AND article_num IS NOT NULL
      AND TRIM(article_num) <> ''
  `);

  try {
    const table = await stmt.query(lawId);
    const rows = table.toArray() as Record<string, unknown>[];
    const items: ArticleSummary[] = rows.map((row) => ({
      law_id: String(row.law_id ?? ''),
      article_num: String(row.article_num ?? ''),
      hierarchy_path: String(row.hierarchy_path ?? ''),
      title: String(row.title ?? ''),
      outbound_references: toStringArray(row.outbound_references),
      inbound_references: toStringArray(row.inbound_references),
      external_references: caps.hasExternalReferences
        ? toStringArray(row.external_references)
        : [],
      defined_terms: toStringArray(row.defined_terms),
    }));

    items.sort((a, b) => compareArticleNums(a.article_num, b.article_num));
    return items;
  } finally {
    await stmt.close();
  }
}

function compareArticleNums(a: string, b: string): number {
  const partsA = a.split('_').map((p) => Number.parseInt(p, 10));
  const partsB = b.split('_').map((p) => Number.parseInt(p, 10));
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const va = partsA[i] ?? 0;
    const vb = partsB[i] ?? 0;
    if (Number.isNaN(va) || Number.isNaN(vb)) {
      return a.localeCompare(b, 'ja');
    }
    if (va !== vb) return va - vb;
  }
  return 0;
}

/**
 * 単一条文の本文（content）を含む詳細を取得する。
 */
export async function fetchArticleDetail(
  lawId: string,
  articleNum: string,
): Promise<ArticleDetail | null> {
  const caps = await getTableCapabilities();
  const { conn } = await getDuckDb();
  const extSelect = caps.hasExternalReferences ? ',\n      external_references' : '';
  const yomikaeSelect = caps.hasYomikaeRules ? ',\n      yomikae_rules_json' : '';
  const stmt = await conn.prepare(`
    SELECT
      law_id,
      law_num,
      law_title,
      article_num,
      hierarchy_path,
      title,
      content,
      outbound_references,
      inbound_references${extSelect},
      defined_terms,
      child_anchors_json${yomikaeSelect}
    FROM laws_articles
    WHERE law_id = ? AND article_num = ?
    LIMIT 1
  `);

  try {
    const table = await stmt.query(lawId, articleNum);
    const rows = table.toArray() as Record<string, unknown>[];
    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      law_id: String(row.law_id ?? ''),
      law_num: String(row.law_num ?? ''),
      law_title: String(row.law_title ?? ''),
      article_num: String(row.article_num ?? ''),
      hierarchy_path: String(row.hierarchy_path ?? ''),
      title: String(row.title ?? ''),
      content: String(row.content ?? ''),
      outbound_references: toStringArray(row.outbound_references),
      inbound_references: toStringArray(row.inbound_references),
      external_references: caps.hasExternalReferences
        ? toStringArray(row.external_references)
        : [],
      defined_terms: toStringArray(row.defined_terms),
      child_anchors_json: String(row.child_anchors_json ?? '[]'),
      yomikae_rules_json: caps.hasYomikaeRules
        ? String(row.yomikae_rules_json ?? '[]')
        : '[]',
    };
  } finally {
    await stmt.close();
  }
}

/**
 * 全法令を横断して条文タイトル・本文のキーワード検索を実行する。
 */
export async function searchArticles(
  keyword: string,
  limit = 50,
): Promise<SearchResultEntry[]> {
  const trimmed = keyword.trim();
  if (!trimmed) return [];

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const pattern = `%${escapeLikePattern(trimmed)}%`;

  const { conn } = await getDuckDb();
  const stmt = await conn.prepare(`
    SELECT
      law_id,
      law_num,
      law_title,
      article_num,
      hierarchy_path,
      title,
      SUBSTR(content, 1, 260) AS snippet
    FROM laws_articles
    WHERE title ILIKE ? ESCAPE '\\' OR content ILIKE ? ESCAPE '\\'
    LIMIT CAST(? AS INTEGER)
  `);

  try {
    const table = await stmt.query(pattern, pattern, safeLimit);
    const rows = table.toArray() as Record<string, unknown>[];
    return rows.map((row) => ({
      law_id: String(row.law_id ?? ''),
      law_num: String(row.law_num ?? ''),
      law_title: String(row.law_title ?? ''),
      article_num: String(row.article_num ?? ''),
      hierarchy_path: String(row.hierarchy_path ?? ''),
      title: String(row.title ?? ''),
      snippet: stripHtmlTags(String(row.snippet ?? '')).replace(/\s+/g, ' ').slice(0, 180),
    }));
  } finally {
    await stmt.close();
  }
}

/**
 * アナリティクス画面用の全体サマリ・分布・ランキングを集計する（content カラム不使用）。
 */
export async function fetchAnalyticsSummary(): Promise<AnalyticsSummary> {
  if (analyticsCache) {
    return analyticsCache;
  }
  if (await tryLoadRemoteSummary() && analyticsCache) {
    return analyticsCache;
  }

  const catalog = await fetchLawCatalog();
  const uniqueCatalog = deduplicateLawCatalog(catalog);
  const totalLawVersions = catalog.length;
  const totalLaws = uniqueCatalog.length;
  const totalArticles = catalog.reduce((acc, item) => acc + item.article_count, 0);

  const eraOrder = ['明治', '大正', '昭和', '平成', '令和', 'その他'];
  const eraMap = new Map<string, number>(eraOrder.map((e) => [e, 0]));
  for (const law of uniqueCatalog) {
    const era = extractEraFromLawNum(law.law_num);
    eraMap.set(era, (eraMap.get(era) ?? 0) + 1);
  }
  const eraDistribution = eraOrder.map((era) => ({ era, count: eraMap.get(era) ?? 0 }));

  const topLawsByArticles = uniqueCatalog.slice(0, 15).map((item) => ({
    law_id: item.law_id,
    law_title: item.law_title,
    law_num: item.law_num,
    count: item.article_count,
  }));

  const { conn } = await getDuckDb();
  const totalsTable = await conn.query(`
    SELECT
      COALESCE(SUM(LEN(outbound_references)), 0) AS total_edges,
      COALESCE(SUM(LEN(defined_terms)), 0) AS total_terms
    FROM laws_articles
  `);
  const totalsRow = (totalsTable.toArray()[0] ?? {}) as Record<string, unknown>;

  const topTermsTable = await conn.query(`
    SELECT law_id, law_title, term_count
    FROM (
      SELECT
        law_id,
        MIN(law_title) AS law_title,
        SUM(LEN(defined_terms)) AS term_count,
        ROW_NUMBER() OVER (
          PARTITION BY split_part(law_id, '_', 1)
          ORDER BY SUM(LEN(defined_terms)) DESC, law_id ASC
        ) AS rn
      FROM laws_articles
      GROUP BY law_id
      HAVING SUM(LEN(defined_terms)) > 0
    )
    WHERE rn = 1
    ORDER BY term_count DESC
    LIMIT 30
  `);
  const topLawsByTerms = deduplicateLawRanking(
    (topTermsTable.toArray() as Record<string, unknown>[]).map((row) => ({
      law_id: String(row.law_id ?? ''),
      law_title: String(row.law_title ?? ''),
      count: toNumber(row.term_count),
    })),
    10,
  );

  analyticsCache = {
    totalArticles,
    totalLaws,
    totalLawVersions,
    totalOutboundEdges: toNumber(totalsRow.total_edges),
    totalDefinedTerms: toNumber(totalsRow.total_terms),
    eraDistribution,
    topLawsByArticles,
    topLawsByTerms,
  };
  return analyticsCache;
}

/**
 * SQL Sandbox 用に読み取り専用クエリを検証・実行し、最大 500 行まで結果を返す。
 */
export async function runSandboxSql(rawSql: string): Promise<SqlQueryResult> {
  const check = validateReadOnlySql(rawSql);
  if (!check.ok) {
    throw new Error(check.error ?? '許可されていない SQL クエリです。');
  }

  const cleanSql = rawSql.trim().replace(/;+\s*$/, '');
  const { conn } = await getDuckDb();

  const started = performance.now();
  const table = await conn.query(cleanSql);
  const elapsedMs = Math.round(performance.now() - started);

  const columns = table.schema.fields.map((f) => f.name);
  const allRows = table.toArray() as Record<string, unknown>[];
  const MAX_ROWS = 500;
  const truncated = allRows.length > MAX_ROWS;

  const rows = allRows.slice(0, MAX_ROWS).map((row) => {
    const out: Record<string, unknown> = {};
    for (const col of columns) {
      out[col] = normalizeCellValue(row[col]);
    }
    return out;
  });

  return {
    columns,
    rows,
    elapsedMs,
    truncated,
  };
}

/**
 * 指定法令の全条文と本文を取得する（新旧 Diff 比較用）。
 */
export async function fetchLawArticlesWithContent(lawId: string): Promise<ArticleContentRow[]> {
  const { conn } = await getDuckDb();
  const stmt = await conn.prepare(`
    SELECT
      article_num,
      hierarchy_path,
      title,
      content
    FROM laws_articles
    WHERE law_id = ?
      AND article_num IS NOT NULL
      AND TRIM(article_num) <> ''
  `);

  try {
    const table = await stmt.query(lawId);
    const rows = table.toArray() as Record<string, unknown>[];
    const items: ArticleContentRow[] = rows.map((row) => ({
      article_num: String(row.article_num ?? ''),
      hierarchy_path: String(row.hierarchy_path ?? ''),
      title: String(row.title ?? ''),
      content: String(row.content ?? ''),
    }));
    items.sort((a, b) => compareArticleNums(a.article_num, b.article_num));
    return items;
  } finally {
    await stmt.close();
  }
}

/**
 * 多くの法令で共通して定義されている法定用語ランキングを取得する。
 */
export async function fetchTopDefinedTerms(limit = 30): Promise<PopularTermEntry[]> {
  if (topTermsCache) {
    return topTermsCache.slice(0, limit);
  }

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const { conn } = await getDuckDb();
  const stmt = await conn.prepare(`
    SELECT
      term,
      COUNT(DISTINCT split_part(law_id, '_', 1)) AS law_count,
      COUNT(*) AS occurrence_count
    FROM (
      SELECT law_id, UNNEST(defined_terms) AS term
      FROM laws_articles
      WHERE LEN(defined_terms) > 0
    )
    WHERE TRIM(term) <> ''
    GROUP BY term
    ORDER BY law_count DESC, occurrence_count DESC
    LIMIT CAST(? AS INTEGER)
  `);

  try {
    const table = await stmt.query(safeLimit);
    const rows = table.toArray() as Record<string, unknown>[];
    topTermsCache = rows.map((row) => ({
      term: String(row.term ?? ''),
      law_count: toNumber(row.law_count),
      occurrence_count: toNumber(row.occurrence_count),
    }));
    return topTermsCache;
  } finally {
    await stmt.close();
  }
}

/**
 * 指定用語（部分一致）を定義している条文を全法令から横断検索し、改正版重複を除外して返す。
 */
export async function searchDefinedTerms(
  termQuery: string,
  limit = 60,
): Promise<TermDefinitionHit[]> {
  const trimmed = termQuery.trim();
  if (!trimmed) return [];

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const fetchLimit = safeLimit * 3;
  const pattern = `%${escapeLikePattern(trimmed)}%`;
  const lowerQuery = trimmed.toLowerCase();

  const { conn } = await getDuckDb();
  const stmt = await conn.prepare(`
    SELECT
      law_id,
      law_num,
      law_title,
      article_num,
      hierarchy_path,
      title,
      defined_terms,
      SUBSTR(content, 1, 500) AS snippet
    FROM laws_articles
    WHERE LEN(defined_terms) > 0
      AND array_to_string(defined_terms, ' || ') ILIKE ? ESCAPE '\\'
      AND article_num IS NOT NULL
      AND TRIM(article_num) <> ''
    LIMIT CAST(? AS INTEGER)
  `);

  try {
    const table = await stmt.query(pattern, fetchLimit);
    const rows = table.toArray() as Record<string, unknown>[];
    const seen = new Set<string>();
    const results: TermDefinitionHit[] = [];

    for (const row of rows) {
      const terms = toStringArray(row.defined_terms);
      const matchedTerms = terms.filter((t) => t.toLowerCase().includes(lowerQuery));
      if (matchedTerms.length === 0) continue;

      const lawId = String(row.law_id ?? '');
      const lawNum = String(row.law_num ?? '');
      const lawTitle = String(row.law_title ?? '');
      const articleNum = String(row.article_num ?? '');
      const dedupeKey = `${getBaseLawKey(lawId, lawNum, lawTitle)}::${articleNum}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      results.push({
        law_id: lawId,
        law_num: lawNum,
        law_title: lawTitle,
        article_num: articleNum,
        hierarchy_path: String(row.hierarchy_path ?? ''),
        title: String(row.title ?? ''),
        matched_terms: matchedTerms,
        snippet: stripHtmlTags(String(row.snippet ?? '')).replace(/\s+/g, ' ').slice(0, 240),
      });
      if (results.length >= safeLimit) break;
    }

    return results;
  } finally {
    await stmt.close();
  }
}

/**
 * 指定法令（または特定条文）を他法令から参照している外部条文（external_references）を逆引き取得する。
 * 旧 Parquet スキーマで external_references 列がない場合は空配列を返す。
 */
export async function fetchExternalInboundReferences(
  lawId: string,
  articleNum?: string,
  limit = 40,
): Promise<ExternalInboundHit[]> {
  const caps = await getTableCapabilities();
  if (!caps.hasExternalReferences) {
    return [];
  }

  const baseId = getBaseLawKey(lawId, '', '');
  if (!baseId) return [];
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const pattern = `%${escapeLikePattern(baseId)}%`;

  const { conn } = await getDuckDb();
  const stmt = await conn.prepare(`
    SELECT
      law_id,
      law_title,
      article_num,
      title,
      external_references
    FROM laws_articles
    WHERE LEN(external_references) > 0
      AND array_to_string(external_references, ' || ') LIKE ? ESCAPE '\\'
      AND split_part(law_id, '_', 1) <> ?
      AND article_num IS NOT NULL
      AND TRIM(article_num) <> ''
    LIMIT 250
  `);

  try {
    const table = await stmt.query(pattern, baseId);
    const rows = table.toArray() as Record<string, unknown>[];
    const seen = new Set<string>();
    const hits: ExternalInboundHit[] = [];

    for (const row of rows) {
      const refs = toStringArray(row.external_references);
      const matched = refs.find((ref) => {
        const parsed = parseExternalReference(ref);
        if (getBaseLawKey(parsed.lawId, '', '') !== baseId) return false;
        if (!articleNum) return true;
        return parsed.articleNum === null || parsed.articleNum === articleNum;
      });
      if (!matched) continue;

      const hitLawId = String(row.law_id ?? '');
      const hitArtNum = String(row.article_num ?? '');
      const dedupeKey = `${hitLawId}::${hitArtNum}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      hits.push({
        law_id: hitLawId,
        law_title: String(row.law_title ?? ''),
        article_num: hitArtNum,
        title: String(row.title ?? ''),
        matched_ref: matched,
      });
      if (hits.length >= safeLimit) break;
    }

    return hits;
  } finally {
    await stmt.close();
  }
}

/**
 * 法令単位の相互参照集計グラフ（MacroGraphData）を取得する。
 * laws_summary.json に含まれる場合はそれを利用し、無ければ DuckDB から動的集計する。
 */
export async function fetchMacroGraph(): Promise<MacroGraphData | null> {
  await tryLoadRemoteSummary();
  if (macroGraphCache) {
    return macroGraphCache;
  }

  const caps = await getTableCapabilities();
  if (!caps.hasExternalReferences) {
    return null;
  }

  try {
    const catalog = await fetchLawCatalog();
    const uniqueLaws = deduplicateLawCatalog(catalog);
    const primaryById = new Map<string, LawCatalogEntry>();
    const primaryIdByBase = new Map<string, string>();
    for (const law of uniqueLaws) {
      primaryById.set(law.law_id, law);
      primaryIdByBase.set(getBaseLawKey(law.law_id, law.law_num, law.law_title), law.law_id);
    }

    const { conn } = await getDuckDb();
    const table = await conn.query(`
      SELECT
        src_law_id,
        target_raw,
        COUNT(*) AS weight
      FROM (
        SELECT
          law_id AS src_law_id,
          split_part(UNNEST(external_references), '#', 1) AS target_raw
        FROM laws_articles
        WHERE LEN(external_references) > 0
      )
      WHERE target_raw <> ''
      GROUP BY src_law_id, target_raw
      ORDER BY weight DESC
      LIMIT 3000
    `);

    const edgeMap = new Map<string, MacroGraphEdge>();
    const inWeights = new Map<string, number>();
    const outWeights = new Map<string, number>();

    for (const row of table.toArray() as Record<string, unknown>[]) {
      const srcBase = getBaseLawKey(String(row.src_law_id ?? ''), '', '');
      const tgtBase = getBaseLawKey(String(row.target_raw ?? ''), '', '');
      const srcPrimary = primaryIdByBase.get(srcBase);
      const tgtPrimary = primaryIdByBase.get(tgtBase);
      const w = toNumber(row.weight);
      if (!srcPrimary || !tgtPrimary || srcPrimary === tgtPrimary || w <= 0) continue;

      const key = `${srcPrimary}=>${tgtPrimary}`;
      const existing = edgeMap.get(key);
      if (existing) {
        existing.weight += w;
      } else {
        edgeMap.set(key, { source: srcPrimary, target: tgtPrimary, weight: w });
      }
      inWeights.set(tgtPrimary, (inWeights.get(tgtPrimary) ?? 0) + w);
      outWeights.set(srcPrimary, (outWeights.get(srcPrimary) ?? 0) + w);
    }

    const activeIds = Array.from(new Set([...inWeights.keys(), ...outWeights.keys()]))
      .sort((a, b) => {
        const degDiff =
          (inWeights.get(b) ?? 0) +
          (outWeights.get(b) ?? 0) -
          ((inWeights.get(a) ?? 0) + (outWeights.get(a) ?? 0));
        return degDiff || a.localeCompare(b);
      })
      .slice(0, 200);

    const activeSet = new Set(activeIds);
    const nodes: MacroGraphNode[] = activeIds
      .map((pid) => {
        const meta = primaryById.get(pid);
        if (!meta) return null;
        return {
          law_id: meta.law_id,
          law_title: meta.law_title,
          law_num: meta.law_num,
          law_type: classifyLawTypeFromLawNum(meta.law_num),
          article_count: meta.article_count,
          in_weight: inWeights.get(pid) ?? 0,
          out_weight: outWeights.get(pid) ?? 0,
        };
      })
      .filter((n): n is MacroGraphNode => n !== null);

    const edges = Array.from(edgeMap.values())
      .filter((e) => activeSet.has(e.source) && activeSet.has(e.target))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 1500);

    macroGraphCache = { nodes, edges };
    return macroGraphCache;
  } catch {
    return null;
  }
}

const KANJI_DIGITS: Record<string, number> = {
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

const KANJI_UNITS: Record<string, number> = {
  十: 10,
  百: 100,
  千: 1000,
  万: 10000,
};

function kanjiToInt(kStr: string): number {
  if (!kStr) return 0;
  if (/^\d+$/.test(kStr)) return Number.parseInt(kStr, 10);
  if (Array.from(kStr).every((ch) => ch in KANJI_DIGITS)) {
    return Array.from(kStr).reduce((acc, ch) => acc * 10 + KANJI_DIGITS[ch], 0);
  }
  let total = 0;
  let sectionVal = 0;
  let currDigit = 1;
  let digitSet = false;
  for (const ch of kStr) {
    if (ch in KANJI_DIGITS) {
      currDigit = KANJI_DIGITS[ch];
      digitSet = true;
    } else if (ch in KANJI_UNITS) {
      const unit = KANJI_UNITS[ch];
      if (unit === 10000) {
        sectionVal += digitSet ? currDigit : 1;
        total += sectionVal * 10000;
        sectionVal = 0;
        currDigit = 1;
        digitSet = false;
      } else {
        if (!digitSet) currDigit = 1;
        sectionVal += currDigit * unit;
        currDigit = 0;
        digitSet = false;
      }
    }
  }
  if (digitSet) sectionVal += currDigit;
  return total + sectionVal;
}

function extractArticleNumFromLocation(loc: string): string {
  const m = /第([〇零一二三四五六七八九十百千万\d]+)条((?:の[〇零一二三四五六七八九十百千万\d]+)*)/.exec(
    loc,
  );
  if (!m) return '';
  const parts = [String(kanjiToInt(m[1]))];
  if (m[2]) {
    for (const sub of m[2].matchAll(/の([〇零一二三四五六七八九十百千万\d]+)/g)) {
      parts.push(String(kanjiToInt(sub[1])));
    }
  }
  return parts.join('_');
}

/**
 * Hugging Face の `laws_integrity.json` またはローカル CLI `law2md audit --json-out` 出力を正規化する。
 */
export function parseIntegrityJsonPayload(raw: unknown): IntegritySummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.laws_checked !== 'number' || !Array.isArray(obj.issues)) {
    return null;
  }

  const issues: IntegrityIssueItem[] = [];
  const computedCounts: Record<string, number> = {};
  const byLaw = new Map<string, IntegrityLawStat>();

  for (const item of obj.issues) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const category = String(r.category ?? 'unknown');
    const severity = String(r.severity ?? 'warning');
    const lawId = String(r.law_id ?? '');
    const lawTitle = String(r.law_title ?? '');
    const location = String(r.location ?? '');
    const rawArtNum = typeof r.article_num === 'string' ? r.article_num : '';
    const articleNum = rawArtNum || extractArticleNumFromLocation(location);

    issues.push({
      category,
      severity,
      law_id: lawId,
      law_title: lawTitle,
      location,
      article_num: articleNum,
      message: String(r.message ?? ''),
      evidence: String(r.evidence ?? ''),
    });

    computedCounts[category] = (computedCounts[category] ?? 0) + 1;
    let stat = byLaw.get(lawId);
    if (!stat) {
      stat = { law_id: lawId, law_title: lawTitle, total: 0, by_category: {} };
      byLaw.set(lawId, stat);
    }
    stat.total += 1;
    stat.by_category[category] = (stat.by_category[category] ?? 0) + 1;
  }

  const countsByCategory =
    obj.counts_by_category &&
    typeof obj.counts_by_category === 'object' &&
    !Array.isArray(obj.counts_by_category)
      ? Object.fromEntries(
          Object.entries(obj.counts_by_category as Record<string, unknown>).map(([k, v]) => [
            k,
            toNumber(v),
          ]),
        )
      : computedCounts;

  const topLaws: IntegrityLawStat[] = Array.isArray(obj.top_laws)
    ? (obj.top_laws as IntegrityLawStat[])
    : Array.from(byLaw.values())
        .sort((a, b) => b.total - a.total || a.law_id.localeCompare(b.law_id))
        .slice(0, 50);

  return {
    generated_at: typeof obj.generated_at === 'string' ? obj.generated_at : '',
    laws_checked: obj.laws_checked,
    articles_checked: toNumber(obj.articles_checked),
    total_issues:
      typeof obj.total_issues === 'number' ? obj.total_issues : issues.length,
    counts_by_category: countsByCategory,
    top_laws: topLaws,
    issues,
  };
}

/**
 * Hugging Face 上の原本整合性監査サマリー (`laws_integrity.json`) を取得する。
 * 未公開 (404) や通信失敗時は null を返す。
 */
export async function fetchIntegritySummary(): Promise<IntegritySummary | null> {
  if (integritySummaryCache !== undefined) {
    return integritySummaryCache;
  }
  if (typeof fetch !== 'function') {
    integritySummaryCache = null;
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(INTEGRITY_JSON_URL, { signal: controller.signal });
    if (!res.ok) {
      integritySummaryCache = null;
      return null;
    }
    const raw = await res.json();
    integritySummaryCache = parseIntegrityJsonPayload(raw);
    return integritySummaryCache;
  } catch {
    integritySummaryCache = null;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 法令複雑度バブルマップ用の指標リストを取得する。
 * `laws_summary.json` に `lawComplexity` が含まれる場合はそれを優先し、
 * 未収録の旧スキーマではカタログ＋`macroGraph` からフォールバック生成する。
 */
export async function fetchLawComplexityMetrics(): Promise<LawComplexityMetric[]> {
  await tryLoadRemoteSummary();
  if (lawComplexityCache && lawComplexityCache.length > 0) {
    return lawComplexityCache;
  }

  const catalog = await fetchLawCatalog();
  let macro: MacroGraphData | null = null;
  try {
    macro = await fetchMacroGraph();
  } catch {
    macro = null;
  }
  lawComplexityCache = buildFallbackComplexityMetrics(catalog, macro, 300);
  return lawComplexityCache;
}

/**
 * 旧形式データセット向けに DuckDB-Wasm の標準集計関数のみで枝番率・平均文字数・
 * 自法令参照数・定義用語数・読替え有無を補完する（JSON 拡張関数は使用しない）。
 */
export async function enrichComplexityMetricsWithDuckDb(
  baseMetrics: LawComplexityMetric[],
): Promise<LawComplexityMetric[]> {
  if (baseMetrics.length === 0) return baseMetrics;
  const caps = await getTableCapabilities();
  const yomikaeSelect = caps.hasYomikaeRules
    ? ",\n        SUM(CASE WHEN yomikae_rules_json IS NOT NULL AND yomikae_rules_json <> '[]' THEN 1 ELSE 0 END) AS yomikae_cnt"
    : '';

  const { conn } = await getDuckDb();
  const table = await conn.query(`
    SELECT
      law_id,
      COUNT(*) AS art_cnt,
      SUM(CASE WHEN strpos(article_num, '_') > 0 THEN 1 ELSE 0 END) AS branch_cnt,
      ROUND(AVG(LENGTH(split_part(content, chr(10) || '## ', 1)))) AS avg_chars,
      SUM(LEN(outbound_references)) AS internal_edges,
      SUM(LEN(defined_terms)) AS term_cnt${yomikaeSelect}
    FROM laws_articles
    WHERE article_num IS NOT NULL
      AND TRIM(article_num) <> ''
    GROUP BY law_id
  `);

  const byLawId = new Map<string, Record<string, unknown>>();
  for (const row of table.toArray() as Record<string, unknown>[]) {
    const lid = String(row.law_id ?? '');
    if (lid) byLawId.set(lid, row);
  }

  const enriched = baseMetrics.map((item) => {
    const row = byLawId.get(item.law_id);
    if (!row) return item;
    const artCnt = toNumber(row.art_cnt);
    const branchCnt = toNumber(row.branch_cnt);
    return {
      ...item,
      article_count: artCnt > 0 ? artCnt : item.article_count,
      branch_count: branchCnt,
      branch_rate: artCnt > 0 ? Math.round((branchCnt / artCnt) * 1000) / 10 : 0,
      avg_chars: toNumber(row.avg_chars),
      internal_edges: toNumber(row.internal_edges),
      term_count: toNumber(row.term_cnt),
      yomikae_count: caps.hasYomikaeRules ? toNumber(row.yomikae_cnt) : item.yomikae_count,
    };
  });

  lawComplexityCache = enriched;
  return enriched;
}
