import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  type ChartType,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { BarChart3, Download, Play, Table2, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeLawTypeDistribution } from '../lib/analyticsHelpers';
import { SQL_PRESETS } from '../lib/constants';
import { fetchAnalyticsSummary, runSandboxSql } from '../lib/queries';
import { rowsToCsv } from '../lib/sqlSafety';
import type { AnalyticsSummary, LawCatalogEntry, SqlQueryResult } from '../lib/types';

Chart.register(
  BarController,
  DoughnutController,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
);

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

function createSafeChart<TType extends ChartType>(
  canvas: HTMLCanvasElement | null,
  config: ChartConfiguration<TType>,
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
  const sqlChartCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingSummary(true);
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
