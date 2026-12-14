import { BookOpen, Search, ShieldAlert, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchIntegritySummary, parseIntegrityJsonPayload } from '../lib/queries';
import type { IntegritySummary, LawCatalogEntry } from '../lib/types';

interface AuditTabProps {
  catalog: LawCatalogEntry[];
  onOpenInViewer: (lawId: string, articleNum?: string) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  missing_ref_target: '参照先不在',
  deleted_ref_target: '削除条文参照',
  yomikae_target_mismatch: '読替え字句不一致',
  duplicate_number: '番号重複',
  numbering_order: '番号逆転',
  num_title_mismatch: 'Num属性・見出し不一致',
  unbalanced_brackets: '括弧不対応',
  duplicate_punctuation: '句読点重複',
  malformed_article_ref: '条番号表記異常',
  obsolete_law_title: '旧題名引用',
};

function getCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

export function AuditTab({ catalog, onOpenInViewer, onNotify }: AuditTabProps) {
  const [summary, setSummary] = useState<IntegritySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceLabel, setSourceLabel] = useState('HF Dataset (laws_integrity.json)');

  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedSeverity, setSelectedSeverity] = useState('all');
  const [selectedLawFilter, setSelectedLawFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(100);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const lawIdSet = useMemo(() => new Set(catalog.map((l) => l.law_id)), [catalog]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchIntegritySummary()
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
          if (res) {
            setSourceLabel('HF Dataset (laws_integrity.json)');
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSummary(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setVisibleLimit(100);
  }, [selectedCategory, selectedSeverity, selectedLawFilter, searchQuery]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text);
      const normalized = parseIntegrityJsonPayload(parsedJson);
      if (!normalized) {
        onNotify(
          'error',
          '有効な整合性監査 JSON（law2md audit --json-out）形式ではありません。',
        );
        return;
      }
      setSummary(normalized);
      setSourceLabel(file.name);
      setSelectedCategory('all');
      setSelectedSeverity('all');
      setSelectedLawFilter('');
      setSearchQuery('');
      setVisibleLimit(100);
      onNotify(
        'success',
        `${file.name} を読み込みました（${normalized.total_issues.toLocaleString()} 件の課題）`,
      );
    } catch {
      onNotify('error', 'JSON ファイルの読み込みまたはパースに失敗しました。');
    }
  };

  const categoryEntries = useMemo(() => {
    if (!summary) return [];
    return Object.entries(summary.counts_by_category).sort((a, b) => b[1] - a[1]);
  }, [summary]);

  const filteredIssues = useMemo(() => {
    if (!summary) return [];
    const q = searchQuery.trim().toLowerCase();
    return summary.issues.filter((issue) => {
      if (selectedCategory !== 'all' && issue.category !== selectedCategory) return false;
      if (selectedSeverity !== 'all' && issue.severity !== selectedSeverity) return false;
      if (selectedLawFilter && issue.law_id !== selectedLawFilter) return false;
      if (q) {
        const hay = `${issue.law_title} ${issue.law_id} ${issue.location} ${issue.message} ${issue.evidence}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary, selectedCategory, selectedSeverity, selectedLawFilter, searchQuery]);

  const visibleIssues = useMemo(
    () => filteredIssues.slice(0, visibleLimit),
    [filteredIssues, visibleLimit],
  );

  return (
    <div className="analytics-scroll audit-layout">
      <div className="analytics-container">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="監査JSONファイルを選択"
          style={{ display: 'none' }}
          onChange={handleFileSelected}
        />

        {loading ? (
          <div className="panel-card">
            <div className="empty-state">原本整合性監査データを読み込み中です...</div>
          </div>
        ) : !summary ? (
          <div className="panel-card">
            <div className="audit-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <ShieldAlert size={18} color="#f59e0b" />
                <h3 style={{ margin: 0 }}>原本整合性監査レポート (未公開 / 未読込)</h3>
              </div>
              <button
                type="button"
                className="btn primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                ローカルJSONを読み込む
              </button>
            </div>
            <p style={{ fontSize: '0.86rem', color: '#cbd5e1', lineHeight: 1.7, margin: '0.75rem 0' }}>
              Hugging Face 上の <code>laws_integrity.json</code> が未公開か取得できませんでした。
              CLI コマンドで生成した JSON レポートを直接読み込んでブラウザ上で分析できます。
            </p>
            <pre
              style={{
                background: 'var(--bg-app)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                padding: '0.75rem',
                fontSize: '0.8rem',
                overflowX: 'auto',
              }}
            >
              uv run law2md audit all_xml.zip --json-out audit.json
            </pre>
          </div>
        ) : (
          <>
            <div className="panel-card audit-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <ShieldAlert size={18} color="#f59e0b" />
                <span style={{ fontWeight: 600, fontSize: '0.95rem' }}>原本整合性監査ダッシュボード</span>
                <span className="chip">{sourceLabel}</span>
                {summary.generated_at && (
                  <span style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                    生成日時: {summary.generated_at}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                JSONを読み込む
              </button>
            </div>

            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">検査法令数</div>
                <div className="kpi-value">{summary.laws_checked.toLocaleString()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">検査条文数</div>
                <div className="kpi-value">{summary.articles_checked.toLocaleString()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">検出課題総数</div>
                <div className="kpi-value">{summary.total_issues.toLocaleString()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">検出カテゴリ数</div>
                <div className="kpi-value">{categoryEntries.length}</div>
              </div>
            </div>

            {summary.top_laws.length > 0 && (
              <section className="panel-card">
                <h3>
                  <span>検出件数が多い法令 (上位 {Math.min(15, summary.top_laws.length)} 件)</span>
                  <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                    行クリックで課題一覧を絞込
                  </span>
                </h3>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>法令名</th>
                        <th>法令ID</th>
                        <th>件数</th>
                        <th>主なカテゴリ</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.top_laws.slice(0, 15).map((stat) => {
                        const topCats = Object.entries(stat.by_category)
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 3)
                          .map(([cat, n]) => `${getCategoryLabel(cat)} (${n})`)
                          .join(', ');
                        const isSelected = selectedLawFilter === stat.law_id;
                        return (
                          <tr key={stat.law_id}>
                            <td>
                              <button
                                type="button"
                                className="sql-link-btn"
                                onClick={() =>
                                  setSelectedLawFilter((prev) =>
                                    prev === stat.law_id ? '' : stat.law_id,
                                  )
                                }
                              >
                                {stat.law_title || stat.law_id}
                                {isSelected ? ' ✓' : ''}
                              </button>
                            </td>
                            <td>{stat.law_id}</td>
                            <td>{stat.total.toLocaleString()}</td>
                            <td>{topCats}</td>
                            <td>
                              {lawIdSet.has(stat.law_id) ? (
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => onOpenInViewer(stat.law_id)}
                                >
                                  <BookOpen size={13} />
                                  ビューワーで開く
                                </button>
                              ) : (
                                <span style={{ fontSize: '0.75rem', color: '#64748b' }}>-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="panel-card">
              <h3>
                <span>
                  検出課題一覧 ({filteredIssues.length.toLocaleString()} /{' '}
                  {summary.issues.length.toLocaleString()} 件)
                </span>
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${selectedCategory === 'all' ? 'active' : ''}`}
                    onClick={() => setSelectedCategory('all')}
                  >
                    すべて ({summary.issues.length})
                  </button>
                  {categoryEntries.map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      className={`chip ${selectedCategory === cat ? 'active' : ''}`}
                      onClick={() => setSelectedCategory(cat)}
                    >
                      {getCategoryLabel(cat)} ({count})
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div className="segmented" style={{ width: 'auto', gridTemplateColumns: 'repeat(3, auto)' }}>
                    <button
                      type="button"
                      className={selectedSeverity === 'all' ? 'active' : ''}
                      onClick={() => setSelectedSeverity('all')}
                    >
                      すべて
                    </button>
                    <button
                      type="button"
                      className={selectedSeverity === 'error' ? 'active' : ''}
                      onClick={() => setSelectedSeverity('error')}
                    >
                      error
                    </button>
                    <button
                      type="button"
                      className={selectedSeverity === 'warning' ? 'active' : ''}
                      onClick={() => setSelectedSeverity('warning')}
                    >
                      warning
                    </button>
                  </div>

                  <div className="input-box" style={{ flex: 1, minWidth: '220px' }}>
                    <Search size={14} color="#94a3b8" />
                    <input
                      type="text"
                      placeholder="法令名・ID・箇所・メッセージで絞込..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  {selectedLawFilter && (
                    <button
                      type="button"
                      className="chip amber"
                      onClick={() => setSelectedLawFilter('')}
                    >
                      法令絞込: {selectedLawFilter} ×
                    </button>
                  )}
                </div>
              </div>

              {filteredIssues.length === 0 ? (
                <div className="empty-state">条件に一致する課題はありません</div>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>重要度</th>
                          <th>カテゴリ</th>
                          <th>法令名</th>
                          <th>箇所</th>
                          <th>内容・証跡</th>
                          <th>条文</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleIssues.map((issue, idx) => {
                          const canOpen = lawIdSet.has(issue.law_id);
                          return (
                            <tr key={`${issue.law_id}-${issue.location}-${idx}`}>
                              <td>
                                <span
                                  className={`severity-badge ${
                                    issue.severity === 'error' ? 'error' : 'warning'
                                  }`}
                                >
                                  {issue.severity}
                                </span>
                              </td>
                              <td>{getCategoryLabel(issue.category)}</td>
                              <td title={issue.law_id}>{issue.law_title || issue.law_id}</td>
                              <td>{issue.location}</td>
                              <td
                                style={{ whiteSpace: 'normal', maxWidth: '420px' }}
                                title={issue.evidence || issue.message}
                              >
                                <div>{issue.message}</div>
                                {issue.evidence && (
                                  <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: '0.15rem' }}>
                                    {issue.evidence}
                                  </div>
                                )}
                              </td>
                              <td>
                                {canOpen ? (
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() =>
                                      onOpenInViewer(
                                        issue.law_id,
                                        issue.article_num || undefined,
                                      )
                                    }
                                  >
                                    <BookOpen size={13} />
                                    条文を開く
                                  </button>
                                ) : (
                                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                    データ外
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {filteredIssues.length > visibleLimit && (
                    <div style={{ marginTop: '0.75rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setVisibleLimit((v) => v + 100)}
                      >
                        さらに表示（残り {(filteredIssues.length - visibleLimit).toLocaleString()} 件）
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
