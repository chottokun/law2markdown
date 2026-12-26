export type TabId = 'viewer' | 'graph' | 'diff' | 'glossary' | 'audit' | 'analytics';

export type DbStatus = 'idle' | 'initializing' | 'ready' | 'error';

export interface LawCatalogEntry {
  law_id: string;
  law_num: string;
  law_title: string;
  article_count: number;
}

export interface ChildAnchor {
  id: string;
  level: string;
  label: string;
  start_offset?: number;
  end_offset?: number;
}

export interface ArticleSummary {
  law_id: string;
  article_num: string;
  hierarchy_path: string;
  title: string;
  outbound_references: string[];
  inbound_references: string[];
  external_references?: string[];
  defined_terms: string[];
}

export interface ArticleDetail extends ArticleSummary {
  law_num: string;
  law_title: string;
  content: string;
  child_anchors_json: string;
  yomikae_rules_json?: string;
}

export interface SearchResultEntry {
  law_id: string;
  law_num: string;
  law_title: string;
  article_num: string;
  hierarchy_path: string;
  title: string;
  snippet: string;
}

export interface AnalyticsSummary {
  totalArticles: number;
  totalLaws: number;
  totalLawVersions: number;
  totalOutboundEdges: number;
  totalExternalEdges?: number;
  totalDefinedTerms: number;
  eraDistribution: { era: string; count: number }[];
  lawTypeDistribution?: { lawType: string; count: number }[];
  topLawsByArticles: { law_id: string; law_title: string; law_num: string; count: number }[];
  topLawsByTerms: { law_id: string; law_title: string; count: number }[];
  topLawsByExternalInbound?: { law_id: string; law_title: string; count: number }[];
  topLawsByExternalOutbound?: { law_id: string; law_title: string; count: number }[];
}

export interface SqlQueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  elapsedMs: number;
  truncated: boolean;
}

export interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

export interface ArticleContentRow {
  article_num: string;
  hierarchy_path: string;
  title: string;
  content: string;
}

export interface PopularTermEntry {
  term: string;
  law_count: number;
  occurrence_count: number;
}

export interface TermDefinitionHit {
  law_id: string;
  law_num: string;
  law_title: string;
  article_num: string;
  hierarchy_path: string;
  title: string;
  matched_terms: string[];
  snippet: string;
}

export interface YomikaeRuleItem {
  source_article_id: string;
  source_paragraph: number | null;
  target_law_id: string;
  target_article_num: string;
  target_paragraph: number | null;
  before_text: string;
  after_text: string;
  kind: string;
}

export interface ExternalInboundHit {
  law_id: string;
  law_title: string;
  article_num: string;
  title: string;
  matched_ref: string;
}

export interface MacroGraphNode {
  law_id: string;
  law_title: string;
  law_num: string;
  law_type: string;
  article_count: number;
  in_weight: number;
  out_weight: number;
}

export interface MacroGraphEdge {
  source: string;
  target: string;
  weight: number;
}

export interface MacroGraphData {
  nodes: MacroGraphNode[];
  edges: MacroGraphEdge[];
}

export interface IntegrityIssueItem {
  category: string;
  severity: 'warning' | 'error' | string;
  law_id: string;
  law_title: string;
  location: string;
  article_num: string;
  message: string;
  evidence: string;
}

export interface IntegrityLawStat {
  law_id: string;
  law_title: string;
  total: number;
  by_category: Record<string, number>;
}

export interface IntegritySummary {
  generated_at: string;
  laws_checked: number;
  articles_checked: number;
  total_issues: number;
  counts_by_category: Record<string, number>;
  top_laws: IntegrityLawStat[];
  issues: IntegrityIssueItem[];
}

export interface LawComplexityMetric {
  law_id: string;
  law_title: string;
  law_num: string;
  law_type: string;
  year: number | null;
  article_count: number;
  branch_count: number | null;
  branch_rate: number | null;
  avg_chars: number | null;
  max_bracket_depth: number | null;
  avg_bracket_depth: number | null;
  in_weight: number;
  out_weight: number;
  internal_edges: number | null;
  term_count: number | null;
  yomikae_count: number | null;
}
