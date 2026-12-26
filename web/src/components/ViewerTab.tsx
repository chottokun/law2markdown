import {
  BookOpen,
  Braces,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FoldVertical,
  GitCompare,
  Highlighter,
  ListTree,
  Network,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CORE_LAWS } from '../lib/constants';
import { computeLineDiff } from '../lib/diffUtils';
import { parseExternalReference, parseRefArticleKey } from '../lib/graphBuilder';
import { buildHierarchyTree, type HierarchyNode } from '../lib/hierarchyTree';
import { fetchArticleDetail, fetchLawArticles, searchArticles } from '../lib/queries';
import {
  analyzeLegalStructure,
  annotateDefinedTermsHtml,
  classifyMarkdownHref,
  enhanceLegalStructureHtml,
  parseChildAnchors,
  rewriteRelativeMarkdownLinksHtml,
} from '../lib/readerEnhancer';
import { renderSafeMarkdown, stripHtmlTags } from '../lib/sanitize';
import {
  applyYomikaeRules,
  groupYomikaeRulesByTarget,
  parseYomikaeRules,
  type YomikaeApplyResult,
  type YomikaeTargetGroup,
} from '../lib/yomikaeUtils';
import type {
  ArticleDetail,
  ArticleSummary,
  LawCatalogEntry,
  SearchResultEntry,
} from '../lib/types';

interface ViewerTabProps {
  catalog: LawCatalogEntry[];
  selectedLawId: string | null;
  selectedArticleNum: string | null;
  onSelectLaw: (lawId: string, articleNum?: string) => void;
  onSelectArticle: (articleNum: string) => void;
  onOpenInGraph: (lawId: string, articleNum?: string) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

interface TreeBranchProps {
  node: HierarchyNode;
  selectedArticleNum: string | null;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
  onSelectArticle: (articleNum: string) => void;
}

function TreeBranch({
  node,
  selectedArticleNum,
  expandedIds,
  onToggle,
  onSelectArticle,
}: TreeBranchProps) {
  const isExpanded = expandedIds.has(node.id);
  return (
    <div>
      <button
        type="button"
        className="tree-group-btn"
        onClick={() => onToggle(node.id)}
      >
        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>{node.label}</span>
      </button>
      {isExpanded && (
        <div className="tree-children">
          {node.children.map((child) => (
            <TreeBranch
              key={child.id}
              node={child}
              selectedArticleNum={selectedArticleNum}
              expandedIds={expandedIds}
              onToggle={onToggle}
              onSelectArticle={onSelectArticle}
            />
          ))}
          {node.articles.map((art) => (
            <button
              key={art.article_num}
              type="button"
              className={`tree-article-btn ${
                selectedArticleNum === art.article_num ? 'active' : ''
              }`}
              title={art.title}
              onClick={() => onSelectArticle(art.article_num)}
            >
              {art.title.replace(/^[^\s]+\s+/, '') || `第${art.article_num}条`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ViewerTab({
  catalog,
  selectedLawId,
  selectedArticleNum,
  onSelectLaw,
  onSelectArticle,
  onOpenInGraph,
  onNotify,
}: ViewerTabProps) {
  const [sidebarMode, setSidebarMode] = useState<'laws' | 'search'>('laws');
  const [lawFilter, setLawFilter] = useState('');
  const [tocFilter, setTocFilter] = useState('');

  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(false);

  const [detail, setDetail] = useState<ArticleDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultEntry[]>([]);
  const [searching, setSearching] = useState(false);

  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set(['本則']));
  const [highlightTerms, setHighlightTerms] = useState(true);
  const [highlightStructure, setHighlightStructure] = useState(false);
  const [collapseParens, setCollapseParens] = useState(false);
  const [pendingAnchorId, setPendingAnchorId] = useState<string | null>(null);
  const readerBodyRef = useRef<HTMLDivElement | null>(null);
  const previewCacheRef = useRef<Map<string, ArticleDetail | null>>(new Map());
  const [previewState, setPreviewState] = useState<{
    loading: boolean;
    header: string;
    subtitle: string;
    snippet: string;
    lawId: string;
    articleNum: string;
    error?: string;
  } | null>(null);
  const [selectedYomikaeKey, setSelectedYomikaeKey] = useState<string | null>(null);
  const [yomikaeResults, setYomikaeResults] = useState<
    Record<
      string,
      {
        loading: boolean;
        targetDetail: ArticleDetail | null;
        applied: YomikaeApplyResult | null;
        viewMode: 'inline' | 'lines';
        error?: string;
      }
    >
  >({});

  const filteredLaws = useMemo(() => {
    const q = lawFilter.trim().toLowerCase();
    const matched = q
      ? catalog.filter(
          (l) =>
            l.law_title.toLowerCase().includes(q) ||
            l.law_num.toLowerCase().includes(q) ||
            l.law_id.toLowerCase().includes(q),
        )
      : catalog;
    return matched.slice(0, 200);
  }, [catalog, lawFilter]);

  const filteredArticles = useMemo(() => {
    const q = tocFilter.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.article_num.toLowerCase().includes(q) ||
        a.hierarchy_path.toLowerCase().includes(q),
    );
  }, [articles, tocFilter]);

  const lawTitleMap = useMemo(
    () => new Map(catalog.map((l) => [l.law_id, l.law_title])),
    [catalog],
  );
  const tree = useMemo(() => buildHierarchyTree(filteredArticles), [filteredArticles]);

  const articleNumSet = useMemo(
    () => new Set(articles.map((a) => a.article_num)),
    [articles],
  );

  const lawDefinedTermMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const art of articles) {
      for (const term of art.defined_terms) {
        if (term && !map.has(term)) {
          map.set(term, art.article_num);
        }
      }
    }
    return map;
  }, [articles]);

  const childAnchors = useMemo(
    () => parseChildAnchors(detail?.child_anchors_json),
    [detail?.child_anchors_json],
  );

  const structureStats = useMemo(
    () => (detail ? analyzeLegalStructure(detail.content) : null),
    [detail],
  );

  const yomikaeGroups = useMemo(
    () =>
      groupYomikaeRulesByTarget(
        parseYomikaeRules(detail?.yomikae_rules_json),
        detail?.law_id ?? selectedLawId ?? '',
      ),
    [detail?.yomikae_rules_json, detail?.law_id, selectedLawId],
  );

  // 法令切替時に条文メタデータ一覧を取得
  useEffect(() => {
    if (!selectedLawId) {
      setArticles([]);
      return;
    }
    let cancelled = false;
    setArticlesLoading(true);
    fetchLawArticles(selectedLawId)
      .then((list) => {
        if (cancelled) return;
        setArticles(list);
        const defaultExpand = new Set<string>();
        const firstTree = buildHierarchyTree(list);
        if (firstTree.children[0]) {
          defaultExpand.add(firstTree.children[0].id);
        }
        setExpandedIds(defaultExpand);

        if (list.length > 0) {
          const exists =
            selectedArticleNum && list.some((a) => a.article_num === selectedArticleNum);
          if (!exists) {
            onSelectArticle(list[0].article_num);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify('error', err instanceof Error ? err.message : '条文一覧の取得に失敗しました');
        }
      })
      .finally(() => {
        if (!cancelled) setArticlesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLawId]);

  // 選択中条文の本文を取得
  useEffect(() => {
    setPreviewState(null);
    setYomikaeResults({});
    if (!selectedLawId || !selectedArticleNum) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    fetchArticleDetail(selectedLawId, selectedArticleNum)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify('error', err instanceof Error ? err.message : '条文本文の取得に失敗しました');
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLawId, selectedArticleNum]);

  useEffect(() => {
    setSelectedYomikaeKey(yomikaeGroups[0]?.key ?? null);
  }, [yomikaeGroups]);

  // 選択条文を含むフォルダを自動展開
  useEffect(() => {
    if (!selectedArticleNum || articles.length === 0) return;
    const current = articles.find((a) => a.article_num === selectedArticleNum);
    if (!current) return;
    const segments = current.hierarchy_path
      .split(' > ')
      .map((s) => s.trim())
      .filter(Boolean);
    const folderSegments = segments.length > 2 ? segments.slice(1, -1) : ['本則'];
    setExpandedIds((prev) => {
      const next = new Set(prev);
      let acc = '';
      for (const seg of folderSegments) {
        acc = acc ? `${acc} > ${seg}` : seg;
        next.add(acc);
      }
      return next;
    });
  }, [selectedArticleNum, articles]);

  const jumpToAnchor = (anchorId: string): boolean => {
    const root = readerBodyRef.current;
    if (!root) return false;
    const targetEl = Array.from(root.querySelectorAll('[id]')).find(
      (el) => el.getAttribute('id') === anchorId,
    );
    if (!targetEl) return false;
    if (typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    targetEl.classList.remove('anchor-flash');
    targetEl.classList.add('anchor-flash');
    window.setTimeout(() => {
      targetEl.classList.remove('anchor-flash');
    }, 1800);
    return true;
  };

  useEffect(() => {
    if (!detail || !pendingAnchorId) return;
    jumpToAnchor(pendingAnchorId);
    setPendingAnchorId(null);
  }, [detail, pendingAnchorId]);

  const openPreview = async (lawId: string, articleNum: string, headerOverride?: string) => {
    const cacheKey = `${lawId}::${articleNum}`;
    const lawLabel = lawTitleMap.get(lawId) ?? lawId;
    const cached = previewCacheRef.current.get(cacheKey);
    if (cached !== undefined) {
      if (!cached) {
        setPreviewState({
          loading: false,
          header: headerOverride ?? `${lawLabel} 第${articleNum.replace(/_/g, 'の')}条`,
          subtitle: lawId,
          snippet: '条文データを取得できませんでした。',
          lawId,
          articleNum,
          error: 'not_found',
        });
        return;
      }
      setPreviewState({
        loading: false,
        header: headerOverride ?? cached.title,
        subtitle: cached.hierarchy_path || cached.law_num,
        snippet: stripHtmlTags(cached.content).replace(/\s+/g, ' ').slice(0, 380),
        lawId: cached.law_id,
        articleNum: cached.article_num,
      });
      return;
    }

    setPreviewState({
      loading: true,
      header: headerOverride ?? `${lawLabel} 第${articleNum.replace(/_/g, 'の')}条`,
      subtitle: lawId,
      snippet: '読み込み中...',
      lawId,
      articleNum,
    });
    try {
      const fetched = await fetchArticleDetail(lawId, articleNum);
      previewCacheRef.current.set(cacheKey, fetched);
      if (!fetched) {
        setPreviewState({
          loading: false,
          header: headerOverride ?? `${lawLabel} 第${articleNum.replace(/_/g, 'の')}条`,
          subtitle: lawId,
          snippet: '条文データが見つかりませんでした。',
          lawId,
          articleNum,
          error: 'not_found',
        });
        return;
      }
      setPreviewState({
        loading: false,
        header: headerOverride ?? fetched.title,
        subtitle: fetched.hierarchy_path || fetched.law_num,
        snippet: stripHtmlTags(fetched.content).replace(/\s+/g, ' ').slice(0, 380),
        lawId: fetched.law_id,
        articleNum: fetched.article_num,
      });
    } catch {
      setPreviewState({
        loading: false,
        header: headerOverride ?? `${lawLabel} 第${articleNum.replace(/_/g, 'の')}条`,
        subtitle: lawId,
        snippet: 'プレビューの読み込みに失敗しました。',
        lawId,
        articleNum,
        error: 'fetch_error',
      });
    }
  };

  const handleExpandYomikae = async (grp: YomikaeTargetGroup) => {
    setYomikaeResults((prev) => ({
      ...prev,
      [grp.key]: {
        loading: true,
        targetDetail: null,
        applied: null,
        viewMode: prev[grp.key]?.viewMode ?? 'inline',
      },
    }));
    try {
      const targetDetail = await fetchArticleDetail(grp.targetLawId, grp.targetArticleNum);
      if (!targetDetail) {
        setYomikaeResults((prev) => ({
          ...prev,
          [grp.key]: {
            loading: false,
            targetDetail: null,
            applied: null,
            viewMode: 'inline',
            error: '準用先の条文が見つかりませんでした。',
          },
        }));
        return;
      }
      const cleanOriginal = stripHtmlTags(targetDetail.content);
      const applied = applyYomikaeRules(cleanOriginal, grp.rules);
      setYomikaeResults((prev) => ({
        ...prev,
        [grp.key]: {
          loading: false,
          targetDetail,
          applied,
          viewMode: prev[grp.key]?.viewMode ?? 'inline',
        },
      }));
    } catch (err) {
      setYomikaeResults((prev) => ({
        ...prev,
        [grp.key]: {
          loading: false,
          targetDetail: null,
          applied: null,
          viewMode: 'inline',
          error: err instanceof Error ? err.message : '読替えの適用に失敗しました',
        },
      }));
    }
  };

  const handleToggleFolder = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCoreLawClick = (idPrefix: string, title: string) => {
    const match =
      catalog.find((l) => l.law_id.startsWith(idPrefix)) ??
      catalog.find((l) => l.law_title === title);
    if (match) {
      onSelectLaw(match.law_id);
    } else {
      onNotify('info', `「${title}」は現在のデータセットに見つかりませんでした。`);
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchKeyword.trim();
    if (!q) return;
    setSearching(true);
    try {
      const rows = await searchArticles(q, 50);
      setSearchResults(rows);
      if (rows.length === 0) {
        onNotify('info', `「${q}」に一致する条文は見つかりませんでした。`);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '検索に失敗しました');
    } finally {
      setSearching(false);
    }
  };

  const handleCopyRagContext = async () => {
    if (!detail) return;
    const cleanText = stripHtmlTags(detail.content);
    const promptText = [
      `## ${detail.law_title}（${detail.law_num}）`,
      `- 階層: ${detail.hierarchy_path}`,
      `- 条文ID: ${detail.law_id} / 第${detail.article_num}条`,
      '',
      cleanText,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(promptText);
      onNotify('success', 'RAG プロンプト用テキストをクリップボードにコピーしました');
    } catch {
      onNotify('error', 'クリップボードへのコピーに失敗しました');
    }
  };

  const resolveExternalLawId = (dirName: string, articleNum: string | null): string | null => {
    const dirPrefix = dirName.replace(/…$/, '');
    const extMatch = (detail?.external_references ?? [])
      .map((r) => parseExternalReference(r, lawTitleMap))
      .find((p) => {
        const t = lawTitleMap.get(p.lawId) ?? '';
        return (
          (t === dirName || (dirName.endsWith('…') && t.startsWith(dirPrefix))) &&
          (!articleNum || p.articleNum === articleNum)
        );
      });
    if (extMatch) return extMatch.lawId;
    const catMatch = catalog.find((l) => {
      const cleaned = l.law_title.replace(/[^\w\u3040-\u30ff\u4e00-\u9faf]/g, '');
      return (
        l.law_title === dirName ||
        cleaned === dirName ||
        (dirName.endsWith('…') &&
          (l.law_title.startsWith(dirPrefix) || cleaned.startsWith(dirPrefix)))
      );
    });
    return catMatch?.law_id ?? null;
  };

  // DOMPurify.sanitize() によるサニタイズ済み HTML のみを生成
  const sanitizedHtml = useMemo(() => {
    if (!detail) return '';
    let html = renderSafeMarkdown(detail.content);
    html = rewriteRelativeMarkdownLinksHtml(html, {
      currentLawId: selectedLawId,
      currentArticleNum: selectedArticleNum,
      resolveExternalLawId,
      termToDefArticle: lawDefinedTermMap,
    });
    if (highlightStructure || collapseParens) {
      html = enhanceLegalStructureHtml(html, {
        highlightParens: highlightStructure,
        collapseParens,
        highlightProviso: highlightStructure,
      });
    }
    if (highlightTerms && lawDefinedTermMap.size > 0) {
      html = annotateDefinedTermsHtml(html, lawDefinedTermMap);
    }
    return html;
  }, [
    detail,
    selectedLawId,
    selectedArticleNum,
    catalog,
    lawTitleMap,
    highlightTerms,
    highlightStructure,
    collapseParens,
    lawDefinedTermMap,
  ]);

  const handleReaderBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (!targetEl) return;

    const toggleBtn = targetEl.closest<HTMLElement>('[data-paren-toggle]');
    if (toggleBtn) {
      const parenId = toggleBtn.getAttribute('data-paren-toggle');
      const root = readerBodyRef.current;
      if (parenId && root) {
        const group = Array.from(root.querySelectorAll<HTMLElement>('.paren-group')).find(
          (el) => el.getAttribute('data-paren-id') === parenId,
        );
        if (group) {
          const nextCollapsed = group.getAttribute('data-collapsed') !== 'true';
          group.setAttribute('data-collapsed', nextCollapsed ? 'true' : 'false');
          const pill = group.querySelector<HTMLElement>('.paren-pill');
          if (pill) {
            pill.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
          }
        }
      }
      return;
    }

    const mark = targetEl.closest('mark.term-inline');
    if (mark) {
      const term = mark.getAttribute('data-term') ?? '';
      const defArt = mark.getAttribute('data-def-article') ?? '';
      if (selectedLawId && defArt) {
        void openPreview(selectedLawId, defArt, `定義規定「${term}」`);
      }
      return;
    }

    const anchor = targetEl.closest('a');
    if (!anchor) return;
    const rawHref = anchor.getAttribute('data-md-href') ?? anchor.getAttribute('href') ?? '';
    const classified = classifyMarkdownHref(rawHref);
    if (!classified) return;

    e.preventDefault();
    if (classified.kind === 'anchor') {
      if (classified.anchorId) jumpToAnchor(classified.anchorId);
      return;
    }

    if (classified.kind === 'article' && !classified.isExternal) {
      if (classified.articleNum) {
        if (classified.anchorId) setPendingAnchorId(classified.anchorId);
        onSelectArticle(classified.articleNum);
      }
      return;
    }

    if (
      (classified.kind === 'article' || classified.kind === 'law_index') &&
      classified.isExternal &&
      classified.dirName
    ) {
      const matchedLawId = resolveExternalLawId(classified.dirName, classified.articleNum);
      if (matchedLawId) {
        if (classified.anchorId) setPendingAnchorId(classified.anchorId);
        onSelectLaw(matchedLawId, classified.articleNum ?? undefined);
      } else {
        onNotify('info', `他法令「${classified.dirName}」は現在のデータセットに見つかりませんでした。`);
      }
      return;
    }

    if (classified.kind === 'law_index' && !classified.isExternal) {
      const firstArt = articles[0];
      if (firstArt && firstArt.article_num !== selectedArticleNum) {
        onSelectArticle(firstArt.article_num);
        onNotify('info', '法令の先頭条文へ移動しました');
      } else {
        readerBodyRef.current?.closest('.reader-scroll')?.scrollTo?.({ top: 0, behavior: 'smooth' });
        onNotify(
          'info',
          '現在この法令の先頭条文を表示しています（左の目次から全条文を参照できます）',
        );
      }
      return;
    }

    if (classified.kind === 'definitions') {
      const term = classified.anchorId || anchor.textContent?.trim() || '';
      const defArt = term ? lawDefinedTermMap.get(term) : undefined;
      if (selectedLawId && defArt) {
        void openPreview(selectedLawId, defArt, `定義規定「${term}」`);
      } else {
        onNotify('info', `「${term}」の定義は上部の「用語辞典」タブから検索できます`);
      }
      return;
    }

    if (classified.kind === 'unsupported_md') {
      onNotify(
        'info',
        `付録・附則などの個別ファイル（${classified.label}）は Web ビューワー未収録です（アーカイブ版または e-Gov 原文をご参照ください）`,
      );
    }
  };

  return (
    <div className="viewer-grid">
      {/* 左ペイン: 法令一覧 / 全文横断検索 */}
      <aside className="pane">
        <div className="pane-header">
          <div className="segmented">
            <button
              type="button"
              className={sidebarMode === 'laws' ? 'active' : ''}
              onClick={() => setSidebarMode('laws')}
            >
              法令一覧 ({catalog.length})
            </button>
            <button
              type="button"
              className={sidebarMode === 'search' ? 'active' : ''}
              onClick={() => setSidebarMode('search')}
            >
              全法令検索
            </button>
          </div>

          {sidebarMode === 'laws' ? (
            <>
              <div className="input-box">
                <Search size={14} color="#94a3b8" />
                <input
                  type="text"
                  placeholder="法令名・法令番号で絞込..."
                  value={lawFilter}
                  onChange={(e) => setLawFilter(e.target.value)}
                />
              </div>
              <div className="chip-row">
                {CORE_LAWS.slice(0, 8).map((core) => (
                  <button
                    key={core.idPrefix}
                    type="button"
                    className={`chip ${
                      selectedLawId?.startsWith(core.idPrefix) ? 'active' : ''
                    }`}
                    onClick={() => handleCoreLawClick(core.idPrefix, core.title)}
                  >
                    {core.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '0.4rem' }}>
              <div className="input-box" style={{ flex: 1 }}>
                <Search size={14} color="#94a3b8" />
                <input
                  type="text"
                  placeholder="例: 損害賠償, 個人情報..."
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                />
              </div>
              <button type="submit" className="btn primary" disabled={searching}>
                {searching ? '検索中' : '検索'}
              </button>
            </form>
          )}
        </div>

        <div className="pane-scroll">
          {sidebarMode === 'laws' ? (
            filteredLaws.length === 0 ? (
              <div className="empty-state">該当する法令がありません</div>
            ) : (
              <>
                {filteredLaws.map((law) => (
                  <button
                    key={law.law_id}
                    type="button"
                    className={`list-item ${selectedLawId === law.law_id ? 'active' : ''}`}
                    onClick={() => onSelectLaw(law.law_id)}
                  >
                    <span className="list-item-title">{law.law_title}</span>
                    <span className="list-item-meta">
                      <span>{law.law_num}</span>
                      <span>{law.article_count} 条</span>
                    </span>
                  </button>
                ))}
                {catalog.length > 200 && !lawFilter.trim() && (
                  <div className="empty-state" style={{ padding: '0.75rem', fontSize: '0.75rem' }}>
                    上位 200 件を表示中（全 {catalog.length} 件は検索で絞込）
                  </div>
                )}
              </>
            )
          ) : searchResults.length === 0 ? (
            <div className="empty-state">
              キーワードを入力して全 {catalog.length} 法令を横断検索できます
            </div>
          ) : (
            searchResults.map((hit) => (
              <button
                key={`${hit.law_id}-${hit.article_num}`}
                type="button"
                className="list-item"
                onClick={() => onSelectLaw(hit.law_id, hit.article_num)}
              >
                <span className="list-item-title">{hit.title}</span>
                <span className="list-item-meta">
                  <span>{hit.law_num}</span>
                </span>
                <span style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                  {hit.snippet}...
                </span>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* 中ペイン: 階層ツリー目次 */}
      <aside className="pane">
        <div className="pane-header">
          <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
            条文ツリー ({articles.length} 条)
          </div>
          <div className="input-box">
            <Search size={14} color="#94a3b8" />
            <input
              type="text"
              placeholder="条文番号・見出しで絞込..."
              value={tocFilter}
              onChange={(e) => setTocFilter(e.target.value)}
            />
          </div>
        </div>

        <div className="pane-scroll">
          {articlesLoading ? (
            <div className="empty-state">条文一覧を読み込み中...</div>
          ) : tree.children.length === 0 ? (
            <div className="empty-state">法令を選択してください</div>
          ) : (
            tree.children.map((child) => (
              <TreeBranch
                key={child.id}
                node={child}
                selectedArticleNum={selectedArticleNum}
                expandedIds={expandedIds}
                onToggle={handleToggleFolder}
                onSelectArticle={onSelectArticle}
              />
            ))
          )}
        </div>
      </aside>

      {/* 右ペイン: 条文本文リーダー */}
      <section className="pane">
        <div className="reader-scroll">
          {detailLoading ? (
            <div className="empty-state">条文データを取得中...</div>
          ) : !detail ? (
            <div className="empty-state">
              <BookOpen size={32} style={{ opacity: 0.5, marginBottom: '0.5rem' }} />
              <div>左のリストから法令・条文を選択してください</div>
            </div>
          ) : (
            <article className="reader-card">
              <div className="reader-breadcrumb">
                {detail.hierarchy_path} ・ {detail.law_num}
              </div>

              <div className="reader-toolbar">
                <div className="chip-row">
                  {detail.defined_terms.map((term) => (
                    <span key={term} className="chip emerald">
                      定義: {term}
                    </span>
                  ))}
                  {yomikaeGroups.length > 0 && (
                    <span className="chip violet">読替え {yomikaeGroups.length} 件</span>
                  )}
                  {structureStats && structureStats.maxParenDepth >= 2 && (
                    <span className="chip">括弧最大 {structureStats.maxParenDepth} 重</span>
                  )}
                  {structureStats && structureStats.provisoCount > 0 && (
                    <span className="chip amber">ただし書 {structureStats.provisoCount} 件</span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {structureStats &&
                    (structureStats.parenCount > 0 || structureStats.provisoCount > 0) && (
                      <button
                        type="button"
                        className={`btn ${highlightStructure ? 'active' : ''}`}
                        aria-pressed={highlightStructure}
                        onClick={() => setHighlightStructure((prev) => !prev)}
                      >
                        <Braces size={14} />
                        構造ハイライト
                      </button>
                    )}
                  {structureStats && structureStats.collapsibleCount > 0 && (
                    <button
                      type="button"
                      className={`btn ${collapseParens ? 'active' : ''}`}
                      aria-pressed={collapseParens}
                      onClick={() => setCollapseParens((prev) => !prev)}
                    >
                      <FoldVertical size={14} />
                      括弧を畳む
                    </button>
                  )}
                  {lawDefinedTermMap.size > 0 && (
                    <button
                      type="button"
                      className={`btn ${highlightTerms ? 'active' : ''}`}
                      aria-pressed={highlightTerms}
                      onClick={() => setHighlightTerms((prev) => !prev)}
                    >
                      <Highlighter size={14} />
                      用語ハイライト
                    </button>
                  )}
                  <button type="button" className="btn" onClick={handleCopyRagContext}>
                    <Copy size={14} />
                    RAG用にコピー
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => onOpenInGraph(detail.law_id, detail.article_num)}
                  >
                    <Network size={14} />
                    参照グラフで見る
                  </button>
                </div>
              </div>

              {childAnchors.length >= 2 && (
                <div className="anchor-bar" aria-label="条文内アンカー目次">
                  <span className="anchor-bar-label">
                    <ListTree size={13} />
                    項・号ジャンプ:
                  </span>
                  <div className="chip-row">
                    {childAnchors.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className="chip"
                        onClick={() => {
                          if (!jumpToAnchor(a.id)) {
                            onNotify(
                              'info',
                              `アンカー「${a.label}」の位置が本文に見つかりませんでした。`,
                            );
                          }
                        }}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {previewState && (
                <div className="preview-popover" role="region" aria-label={previewState.header}>
                  <div className="preview-popover-header">
                    <div>
                      <div className="preview-popover-title">{previewState.header}</div>
                      <div className="preview-popover-subtitle">{previewState.subtitle}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label="プレビューを閉じる"
                      onClick={() => setPreviewState(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <p className="preview-popover-body">{previewState.snippet}</p>
                  {!previewState.loading && !previewState.error && (
                    <div className="preview-popover-actions">
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => {
                          const { lawId, articleNum } = previewState;
                          setPreviewState(null);
                          if (lawId === selectedLawId) {
                            onSelectArticle(articleNum);
                          } else {
                            onSelectLaw(lawId, articleNum);
                          }
                        }}
                      >
                        この条文を開く
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* DOMPurify.sanitize によりサニタイズ済みの HTML のみ挿入する */}
              <div
                ref={readerBodyRef}
                className="markdown-body"
                onClick={handleReaderBodyClick}
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />

              {yomikaeGroups.length > 0 && (() => {
                const activeGroup =
                  yomikaeGroups.find((g) => g.key === selectedYomikaeKey) ?? yomikaeGroups[0];
                const activeRes = yomikaeResults[activeGroup.key];
                const targetLawTitle =
                  lawTitleMap.get(activeGroup.targetLawId) ?? activeGroup.targetLawId;
                const canOpenTarget =
                  activeGroup.targetLawId === selectedLawId ||
                  lawTitleMap.has(activeGroup.targetLawId);

                return (
                  <section className="yomikae-panel" aria-label="読替え・準用ルール">
                    <div className="yomikae-panel-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <GitCompare size={15} color="#a78bfa" />
                        <h4 style={{ margin: 0, fontSize: '0.88rem' }}>
                          読替え・準用シミュレーション ({yomikaeGroups.length} 件の準用先)
                        </h4>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn primary"
                          disabled={Boolean(activeRes?.loading)}
                          onClick={() => void handleExpandYomikae(activeGroup)}
                        >
                          <GitCompare size={14} />
                          {activeRes?.loading ? '展開中...' : '仮想展開して比較'}
                        </button>
                        {canOpenTarget && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              if (activeGroup.targetLawId === selectedLawId) {
                                onSelectArticle(activeGroup.targetArticleNum);
                              } else {
                                onSelectLaw(activeGroup.targetLawId, activeGroup.targetArticleNum);
                              }
                            }}
                          >
                            準用先条文を開く
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="chip-row">
                      {yomikaeGroups.map((grp) => {
                        const grpLaw = lawTitleMap.get(grp.targetLawId) ?? grp.targetLawId;
                        const grpArt = `第${grp.targetArticleNum.replace(/_/g, 'の')}条`;
                        const grpPara =
                          grp.targetParagraph !== null ? ` 第${grp.targetParagraph}項` : '';
                        return (
                          <button
                            key={grp.key}
                            type="button"
                            className={`chip ${grp.key === activeGroup.key ? 'active' : ''}`}
                            onClick={() => setSelectedYomikaeKey(grp.key)}
                          >
                            {grpLaw} {grpArt}
                            {grpPara} ({grp.rules.length})
                          </button>
                        );
                      })}
                    </div>

                    <ul className="yomikae-rule-list">
                      {activeGroup.rules.map((rule, idx) => (
                        <li key={`${idx}-${rule.before_text}`} className="yomikae-rule-item">
                          <span className="yomikae-rule-kind">{rule.kind}</span>
                          <code>{rule.before_text}</code>
                          <span>→</span>
                          <code>{rule.after_text}</code>
                        </li>
                      ))}
                    </ul>

                    {activeRes && (
                      <div className="yomikae-result">
                        {activeRes.loading ? (
                          <div style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
                            {targetLawTitle} 第{activeGroup.targetArticleNum.replace(/_/g, 'の')}条
                            を取得して読替えを適用中...
                          </div>
                        ) : activeRes.error ? (
                          <div style={{ fontSize: '0.82rem', color: '#fb7185' }}>
                            {activeRes.error}
                          </div>
                        ) : activeRes.applied && activeRes.targetDetail ? (
                          <>
                            <div className="yomikae-result-bar">
                              <span style={{ fontSize: '0.78rem', color: '#cbd5e1' }}>
                                適用: {activeRes.applied.appliedRules.length} 件 / 未一致:{' '}
                                {activeRes.applied.unmatchedRules.length} 件
                              </span>
                              <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                                <div className="segmented" style={{ width: 'auto' }}>
                                  <button
                                    type="button"
                                    className={activeRes.viewMode === 'inline' ? 'active' : ''}
                                    onClick={() =>
                                      setYomikaeResults((prev) => ({
                                        ...prev,
                                        [activeGroup.key]: {
                                          ...prev[activeGroup.key],
                                          viewMode: 'inline',
                                        },
                                      }))
                                    }
                                  >
                                    インライン差分
                                  </button>
                                  <button
                                    type="button"
                                    className={activeRes.viewMode === 'lines' ? 'active' : ''}
                                    onClick={() =>
                                      setYomikaeResults((prev) => ({
                                        ...prev,
                                        [activeGroup.key]: {
                                          ...prev[activeGroup.key],
                                          viewMode: 'lines',
                                        },
                                      }))
                                    }
                                  >
                                    行差分
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={async () => {
                                    const text = [
                                      `## [仮想読替展開] ${detail.law_title} → ${activeRes.targetDetail!.law_title} 第${activeRes.targetDetail!.article_num}条`,
                                      `- 読替え根拠: ${detail.title}`,
                                      '',
                                      activeRes.applied!.transformedText,
                                    ].join('\n');
                                    try {
                                      await navigator.clipboard.writeText(text);
                                      onNotify(
                                        'success',
                                        '仮想展開条文 (RAG用) をクリップボードにコピーしました',
                                      );
                                    } catch {
                                      onNotify('error', 'クリップボードへのコピーに失敗しました');
                                    }
                                  }}
                                >
                                  <Copy size={13} />
                                  仮想条文をコピー (RAG用)
                                </button>
                              </div>
                            </div>

                            {activeRes.viewMode === 'inline' ? (
                              <div className="yomikae-diff-body">
                                {activeRes.applied.segments.map((seg, idx) =>
                                  seg.kind === 'removed' ? (
                                    <del key={idx} className="yomikae-del">
                                      {seg.text}
                                    </del>
                                  ) : seg.kind === 'added' ? (
                                    <ins key={idx} className="yomikae-ins">
                                      {seg.text}
                                    </ins>
                                  ) : (
                                    <span key={idx}>{seg.text}</span>
                                  ),
                                )}
                              </div>
                            ) : (
                              <div className="diff-lines">
                                {computeLineDiff(
                                  activeRes.applied.originalText,
                                  activeRes.applied.transformedText,
                                ).map((line, idx) => (
                                  <div key={idx} className={`diff-line ${line.type}`}>
                                    <span className="diff-prefix">
                                      {line.type === 'added'
                                        ? '+'
                                        : line.type === 'removed'
                                          ? '-'
                                          : ' '}
                                    </span>
                                    <span>{line.text || ' '}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        ) : null}
                      </div>
                    )}
                  </section>
                );
              })()}

              <div className="refs-panel">
                <div>
                  <h4>この条文が参照している条文 ({detail.outbound_references.length})</h4>
                  {detail.outbound_references.length === 0 ? (
                    <span style={{ fontSize: '0.8rem', color: '#64748b' }}>なし</span>
                  ) : (
                    <div className="chip-row">
                      {detail.outbound_references.map((ref) => {
                        const target = parseRefArticleKey(ref);
                        const clickable = target && articleNumSet.has(target);
                        return (
                          <span key={ref} className="chip-pair">
                            <button
                              type="button"
                              className={`chip ${clickable ? 'active' : ''}`}
                              disabled={!clickable}
                              onClick={() => target && onSelectArticle(target)}
                            >
                              {ref}
                            </button>
                            {clickable && target && selectedLawId && (
                              <button
                                type="button"
                                className="chip-preview-btn"
                                aria-label={`${ref} をプレビュー`}
                                title="クイックプレビュー"
                                onClick={() => void openPreview(selectedLawId, target)}
                              >
                                <Eye size={12} />
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <h4>この条文を参照している条文 ({detail.inbound_references.length})</h4>
                  {detail.inbound_references.length === 0 ? (
                    <span style={{ fontSize: '0.8rem', color: '#64748b' }}>なし</span>
                  ) : (
                    <div className="chip-row">
                      {detail.inbound_references.map((ref) => {
                        const target = parseRefArticleKey(ref);
                        const clickable = target && articleNumSet.has(target);
                        return (
                          <span key={ref} className="chip-pair">
                            <button
                              type="button"
                              className={`chip ${clickable ? 'amber' : ''}`}
                              disabled={!clickable}
                              onClick={() => target && onSelectArticle(target)}
                            >
                              {ref}
                            </button>
                            {clickable && target && selectedLawId && (
                              <button
                                type="button"
                                className="chip-preview-btn"
                                aria-label={`${ref} をプレビュー`}
                                title="クイックプレビュー"
                                onClick={() => void openPreview(selectedLawId, target)}
                              >
                                <Eye size={12} />
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {(detail.external_references?.length ?? 0) > 0 && (
                  <div>
                    <h4>他法令参照 ({detail.external_references?.length ?? 0})</h4>
                    <div className="chip-row">
                      {(detail.external_references ?? []).map((ref) => {
                        const parsed = parseExternalReference(ref, lawTitleMap);
                        const hasLaw = lawTitleMap.has(parsed.lawId);
                        return hasLaw ? (
                          <span key={ref} className="chip-pair">
                            <button
                              type="button"
                              className="chip amber"
                              onClick={() =>
                                onSelectLaw(parsed.lawId, parsed.articleNum ?? undefined)
                              }
                            >
                              {parsed.label}
                            </button>
                            {parsed.articleNum && (
                              <button
                                type="button"
                                className="chip-preview-btn"
                                aria-label={`${parsed.label} をプレビュー`}
                                title="クイックプレビュー"
                                onClick={() =>
                                  void openPreview(parsed.lawId, parsed.articleNum!)
                                }
                              >
                                <Eye size={12} />
                              </button>
                            )}
                          </span>
                        ) : (
                          <span key={ref} className="chip amber">
                            {parsed.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </article>
          )}
        </div>
      </section>
    </div>
  );
}
