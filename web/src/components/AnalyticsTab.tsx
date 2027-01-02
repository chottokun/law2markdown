import { BarChart3, Download, Play, Table2, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeLawTypeDistribution } from '../lib/analyticsHelpers';
import {
  buildEraBarChartConfig,
  buildHorizontalRankingBarChartConfig,
  buildLawTypeDoughnutChartConfig,
  buildSqlBarChartConfig,
  detectSqlChartSpec,
} from '../lib/chartBuilders';
import { SQL_PRESETS } from '../lib/constants';
import {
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
import { CHART_THEME } from '../lib/vizTheme';
import { ChartCanvas } from './ChartCanvas';
import { ComplexityBubbleMap } from './ComplexityBubbleMap';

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

export function AnalyticsTab({
  catalog = [],
  onOpenLawInViewer,
  onNotify,
}: AnalyticsTabProps) {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [complexityMetrics, setComplexityMetrics] = useState<LawComplexityMetric[]>([]);

  const [sqlText, setSqlText] = useState(SQL_PRESETS[0].sql);
  const [sqlResult, setSqlResult] = useState<SqlQueryResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);
  const [sqlViewMode, setSqlViewMode] = useState<'table' | 'chart'>('table');

  const onOpenLawRef = useRef(onOpenLawInViewer);
  onOpenLawRef.current = onOpenLawInViewer;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    let cancelled = false;
    setLoadingSummary(true);
    fetchLawComplexityMetrics()
      .then((metrics) => {
        if (!cancelled) {
          setComplexityMetrics(metrics);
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
          onNotifyRef.current(
            'error',
            err instanceof Error ? err.message : '統計データの集計に失敗しました',
          );
          setLoadingSummary(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const lawTypeDist = useMemo(() => {
    const dist =
      summary?.lawTypeDistribution && summary.lawTypeDistribution.length > 0
        ? summary.lawTypeDistribution
        : computeLawTypeDistribution(catalog);
    return dist.filter((d) => d.count > 0);
  }, [summary?.lawTypeDistribution, catalog]);

  const eraChartConfig = useMemo(
    () => (summary ? buildEraBarChartConfig(summary.eraDistribution) : null),
    [summary],
  );

  const lawTypeChartConfig = useMemo(
    () => (lawTypeDist.length > 0 ? buildLawTypeDoughnutChartConfig(lawTypeDist) : null),
    [lawTypeDist],
  );

  const topArticlesChartConfig = useMemo(
    () =>
      summary
        ? buildHorizontalRankingBarChartConfig({
            items: summary.topLawsByArticles,
            datasetLabel: '条文数',
            color: CHART_THEME.primaryBar,
            onSelectItem: (item) => onOpenLawRef.current(item.law_id),
          })
        : null,
    [summary],
  );

  const topTermsChartConfig = useMemo(
    () =>
      summary
        ? buildHorizontalRankingBarChartConfig({
            items: summary.topLawsByTerms,
            datasetLabel: '定義用語数',
            color: CHART_THEME.termsBar,
            onSelectItem: (item) => onOpenLawRef.current(item.law_id),
          })
        : null,
    [summary],
  );

  const externalInboundChartConfig = useMemo(() => {
    const extInbound = summary?.topLawsByExternalInbound ?? [];
    if (extInbound.length === 0) return null;
    return buildHorizontalRankingBarChartConfig({
      items: extInbound,
      datasetLabel: '他法令からの被参照数',
      color: CHART_THEME.externalInboundBar,
      onSelectItem: (item) => onOpenLawRef.current(item.law_id),
    });
  }, [summary]);

  const sqlChartSpec = useMemo(() => detectSqlChartSpec(sqlResult), [sqlResult]);

  const sqlChartConfig = useMemo(
    () =>
      sqlResult && sqlChartSpec
        ? buildSqlBarChartConfig(sqlResult, sqlChartSpec, (lawId, articleNum) =>
            onOpenLawRef.current(lawId, articleNum),
          )
        : null,
    [sqlResult, sqlChartSpec],
  );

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
              {eraChartConfig && (
                <div className="panel-card">
                  <h3>元号別の法令分布</h3>
                  <div className="chart-wrap">
                    <ChartCanvas config={eraChartConfig} ariaLabel="元号別の法令分布チャート" />
                  </div>
                </div>
              )}
              {lawTypeChartConfig && (
                <div className="panel-card">
                  <h3>法令種別の分布</h3>
                  <div className="chart-wrap">
                    <ChartCanvas config={lawTypeChartConfig} ariaLabel="法令種別の分布チャート" />
                  </div>
                </div>
              )}
              {topArticlesChartConfig && (
                <div className="panel-card">
                  <h3>
                    <span>条文数 Top 15 法令</span>
                    <span className="panel-card-hint">棒クリックで開く</span>
                  </h3>
                  <div className="chart-wrap">
                    <ChartCanvas
                      config={topArticlesChartConfig}
                      ariaLabel="条文数 Top 15 法令チャート"
                    />
                  </div>
                </div>
              )}
              {topTermsChartConfig && (
                <div className="panel-card">
                  <h3>
                    <span>定義用語数 Top 10 法令</span>
                    <span className="panel-card-hint">棒クリックで開く</span>
                  </h3>
                  <div className="chart-wrap">
                    <ChartCanvas
                      config={topTermsChartConfig}
                      ariaLabel="定義用語数 Top 10 法令チャート"
                    />
                  </div>
                </div>
              )}
              {externalInboundChartConfig && (
                <div className="panel-card">
                  <h3>
                    <span>他法令からの被参照数 Top 15</span>
                    <span className="panel-card-hint">棒クリックで開く</span>
                  </h3>
                  <div className="chart-wrap">
                    <ChartCanvas
                      config={externalInboundChartConfig}
                      ariaLabel="他法令からの被参照数 Top 15 チャート"
                    />
                  </div>
                </div>
              )}
            </div>

            {complexityMetrics.length > 0 && (
              <ComplexityBubbleMap
                complexityMetrics={complexityMetrics}
                onOpenLawInViewer={onOpenLawInViewer}
                onMetricsUpdate={setComplexityMetrics}
                onNotify={onNotify}
              />
            )}
          </>
        )}

        <section className="panel-card">
          <h3>
            <span className="sql-section-title">
              <Terminal size={16} color="#38bdf8" />
              DuckDB-Wasm SQL Sandbox（テーブル名: <code>laws_articles</code>）
            </span>
          </h3>

          <div className="chip-row sql-preset-row">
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
            aria-label="SQL クエリエディタ"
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

          <div className="sql-toolbar">
            <div className="sql-toolbar-left">
              <button
                type="button"
                className="btn primary"
                disabled={runningSql}
                onClick={() => void handleRunSql()}
              >
                <Play size={14} />
                {runningSql ? '実行中...' : 'SQL を実行 (Ctrl+Enter)'}
              </button>
              {sqlResult && (
                <span className="sql-meta-text">
                  {sqlResult.rows.length} 行取得 ({sqlResult.elapsedMs} ms)
                  {sqlResult.truncated ? ' ※最大500行まで表示' : ''}
                </span>
              )}
            </div>

            {sqlResult && sqlResult.rows.length > 0 && (
              <div className="sql-toolbar-right">
                {sqlChartSpec && (
                  <div className="segmented sql-view-segmented" role="group" aria-label="SQL 結果表示切替">
                    <button
                      type="button"
                      className={sqlViewMode === 'table' ? 'active' : ''}
                      aria-pressed={sqlViewMode === 'table'}
                      onClick={() => setSqlViewMode('table')}
                    >
                      <Table2 size={13} className="sql-toggle-icon" />
                      テーブル
                    </button>
                    <button
                      type="button"
                      className={sqlViewMode === 'chart' ? 'active' : ''}
                      aria-pressed={sqlViewMode === 'chart'}
                      onClick={() => setSqlViewMode('chart')}
                    >
                      <BarChart3 size={13} className="sql-toggle-icon" />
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

          {sqlError && <div className="error-banner sql-error-banner">{sqlError}</div>}

          {sqlResult && sqlResult.columns.length > 0 && (
            sqlViewMode === 'chart' && sqlChartConfig ? (
              <div className="chart-wrap sql-chart-wrap">
                <ChartCanvas config={sqlChartConfig} ariaLabel="SQL クエリ結果チャート" />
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
