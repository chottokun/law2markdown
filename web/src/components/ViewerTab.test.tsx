import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDetail, ArticleSummary, LawCatalogEntry } from '../lib/types';

const { fetchArticleDetailMock, fetchLawArticlesMock, searchArticlesMock } = vi.hoisted(() => ({
  fetchArticleDetailMock: vi.fn(),
  fetchLawArticlesMock: vi.fn(),
  searchArticlesMock: vi.fn(),
}));

vi.mock('../lib/queries', () => ({
  fetchArticleDetail: fetchArticleDetailMock,
  fetchLawArticles: fetchLawArticlesMock,
  searchArticles: searchArticlesMock,
}));

import { ViewerTab } from './ViewerTab';

const catalog: LawCatalogEntry[] = [
  {
    law_id: '501M60000000030',
    law_num: '令和元年総務省令第三十号',
    law_title: 'サンプル基本法施行規則',
    article_count: 1,
  },
  {
    law_id: '322AC0000000049',
    law_num: '昭和二十二年法律第四十九号',
    law_title: '労働基準法',
    article_count: 120,
  },
];

const summary: ArticleSummary = {
  law_id: '501M60000000030',
  article_num: '1',
  hierarchy_path: 'サンプル基本法施行規則 > 第一条',
  title: 'サンプル基本法施行規則 第一条',
  outbound_references: [],
  inbound_references: [],
  external_references: ['322AC0000000049#art_032_第三十二条', '999AC0000000001#art_5'],
  defined_terms: [],
};

describe('ViewerTab external_references', () => {
  beforeEach(() => {
    fetchLawArticlesMock.mockReset();
    fetchArticleDetailMock.mockReset();
    searchArticlesMock.mockReset();
  });

  it('renders external_references chips and navigates on catalog-present clicks', async () => {
    const detail: ArticleDetail = {
      ...summary,
      law_num: '令和元年総務省令第三十号',
      law_title: 'サンプル基本法施行規則',
      content: '労働基準法第三十二条を準用する。',
      child_anchors_json: '[]',
    };
    fetchLawArticlesMock.mockResolvedValue([summary]);
    fetchArticleDetailMock.mockResolvedValue(detail);

    const onSelectLaw = vi.fn();
    render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="1"
        onSelectLaw={onSelectLaw}
        onSelectArticle={vi.fn()}
        onOpenInGraph={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('他法令参照 (2)')).toBeInTheDocument();
    });

    const knownBtn = screen.getByRole('button', { name: '労働基準法 第32条' });
    fireEvent.click(knownBtn);
    expect(onSelectLaw).toHaveBeenCalledWith('322AC0000000049', '32');

    // Catalog-absent law is rendered as a non-clickable span, not a button
    expect(screen.queryByRole('button', { name: '999AC0000000001 第5条' })).toBeNull();
    expect(screen.getByText('999AC0000000001 第5条').tagName).toBe('SPAN');
  });

  it('hides the external_references section when empty', async () => {
    const emptySummary: ArticleSummary = {
      ...summary,
      external_references: [],
    };
    const emptyDetail: ArticleDetail = {
      ...emptySummary,
      law_num: '令和元年総務省令第三十号',
      law_title: 'サンプル基本法施行規則',
      content: '他法令参照なし。',
      child_anchors_json: '[]',
    };
    fetchLawArticlesMock.mockResolvedValue([emptySummary]);
    fetchArticleDetailMock.mockResolvedValue(emptyDetail);

    render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="1"
        onSelectLaw={vi.fn()}
        onSelectArticle={vi.fn()}
        onOpenInGraph={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('他法令参照なし。')).toBeInTheDocument();
    });
    expect(screen.queryByText(/他法令参照 \(/)).toBeNull();
  });
});

describe('ViewerTab interactive reader & yomikae', () => {
  beforeEach(() => {
    fetchLawArticlesMock.mockReset();
    fetchArticleDetailMock.mockReset();
    searchArticlesMock.mockReset();
  });

  const interactiveLawArticles: ArticleSummary[] = [
    {
      law_id: '501M60000000030',
      article_num: '1',
      hierarchy_path: 'サンプル基本法施行規則 > 第一条',
      title: 'サンプル基本法施行規則 第一条',
      outbound_references: ['art_002_第二条'],
      inbound_references: [],
      external_references: [],
      defined_terms: [],
    },
    {
      law_id: '501M60000000030',
      article_num: '2',
      hierarchy_path: 'サンプル基本法施行規則 > 第二条',
      title: 'サンプル基本法施行規則 第二条',
      outbound_references: [],
      inbound_references: [],
      external_references: [],
      defined_terms: ['事業場'],
    },
  ];

  const interactiveDetail1: ArticleDetail = {
    ...interactiveLawArticles[0],
    law_num: '令和元年総務省令第三十号',
    law_title: 'サンプル基本法施行規則',
    content: [
      '<a id="p1"></a>第1項 事業場においては[第二条](./art_002_第二条.md#p2)を適用する。',
      '',
      '<a id="p2"></a>第2項 使用者は記録を保存する。',
    ].join('\n'),
    child_anchors_json: JSON.stringify([
      { id: 'p1', level: 'paragraph', label: '第1項' },
      { id: 'p2', level: 'paragraph', label: '第2項' },
    ]),
    yomikae_rules_json: JSON.stringify([
      {
        source_article_id: 'art_001_第一条',
        source_paragraph: 2,
        target_law_id: '501M60000000030',
        target_article_num: '2',
        target_paragraph: null,
        before_text: '事業場',
        after_text: '作業所',
        kind: 'inline',
      },
    ]),
  };

  const interactiveDetail2: ArticleDetail = {
    ...interactiveLawArticles[1],
    law_num: '令和元年総務省令第三十号',
    law_title: 'サンプル基本法施行規則',
    content: '<a id="p2"></a>この省令において「事業場」とは、事業所をいう。',
    child_anchors_json: '[]',
    yomikae_rules_json: '[]',
  };

  it('supports child anchor jump, defined-term inline highlight + popover, internal link interception, and chip preview', async () => {
    fetchLawArticlesMock.mockResolvedValue(interactiveLawArticles);
    fetchArticleDetailMock.mockImplementation(async (_lawId: string, artNum: string) =>
      artNum === '2' ? interactiveDetail2 : interactiveDetail1,
    );

    const onSelectArticle = vi.fn();
    const { container } = render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="1"
        onSelectLaw={vi.fn()}
        onSelectArticle={onSelectArticle}
        onOpenInGraph={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    // Mini-TOC anchors
    await waitFor(() => {
      expect(screen.getByText('項・号ジャンプ:')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '第2項' }));
    expect(container.querySelector('#p2')?.classList.contains('anchor-flash')).toBe(true);

    // Inline defined term highlight & definition preview popover
    const termMark = container.querySelector('mark.term-inline');
    expect(termMark).not.toBeNull();
    expect(termMark?.textContent).toBe('事業場');
    fireEvent.click(termMark!);

    await waitFor(() => {
      expect(screen.getByText('定義規定「事業場」')).toBeInTheDocument();
      expect(screen.getByText(/事業所をいう。/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'この条文を開く' }));
    expect(onSelectArticle).toHaveBeenCalledWith('2');

    // Toggle highlight off removes <mark>
    fireEvent.click(screen.getByRole('button', { name: '用語ハイライト' }));
    expect(container.querySelector('mark.term-inline')).toBeNull();

    // Internal markdown link interception
    onSelectArticle.mockClear();
    const link = screen.getByRole('link', { name: '第二条' });
    fireEvent.click(link);
    expect(onSelectArticle).toHaveBeenCalledWith('2');

    // Quick preview button next to outbound reference chip
    fireEvent.click(screen.getByRole('button', { name: 'art_002_第二条 をプレビュー' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'サンプル基本法施行規則 第二条' })).toBeInTheDocument();
    });
  });

  it('expands yomikae rules against target article and renders inline and line diffs', async () => {
    fetchLawArticlesMock.mockResolvedValue(interactiveLawArticles);
    fetchArticleDetailMock.mockImplementation(async (_lawId: string, artNum: string) =>
      artNum === '2' ? interactiveDetail2 : interactiveDetail1,
    );

    const { container } = render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="1"
        onSelectLaw={vi.fn()}
        onSelectArticle={vi.fn()}
        onOpenInGraph={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/読替え・準用シミュレーション/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '仮想展開して比較' }));

    await waitFor(() => {
      expect(screen.getByText('適用: 1 件 / 未一致: 0 件')).toBeInTheDocument();
    });

    expect(container.querySelector('del.yomikae-del')?.textContent).toBe('事業場');
    expect(container.querySelector('ins.yomikae-ins')?.textContent).toBe('作業所');

    fireEvent.click(screen.getByRole('button', { name: '行差分' }));
    expect(container.querySelectorAll('.diff-line').length).toBeGreaterThan(0);
  });

  it('toggles structure highlighting and parenthesis collapse with per-pill expand/collapse', async () => {
    const complexDetail: ArticleDetail = {
      ...interactiveLawArticles[0],
      law_num: '令和元年総務省令第三十号',
      law_title: 'サンプル基本法施行規則',
      content:
        '<a id="p1"></a>第1項 事業場は、基準（前条の規定（政令で定めるもの）により算出したもの）に適合しなければならない。ただし、災害その他やむを得ない事由があるときは、この限りでない。',
      child_anchors_json: '[]',
      yomikae_rules_json: '[]',
    };
    fetchLawArticlesMock.mockResolvedValue(interactiveLawArticles);
    fetchArticleDetailMock.mockResolvedValue(complexDetail);

    const { container } = render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="1"
        onSelectLaw={vi.fn()}
        onSelectArticle={vi.fn()}
        onOpenInGraph={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '構造ハイライト' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '括弧を畳む' })).toBeInTheDocument();
    });

    expect(screen.getByText('括弧最大 2 重')).toBeInTheDocument();
    expect(screen.getByText('ただし書 1 件')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '構造ハイライト' }));
    expect(container.querySelector('.proviso-badge')?.textContent).toBe('ただし書');
    expect(container.querySelector('.paren-depth.paren-d2')).not.toBeNull();
    expect(container.querySelector('.paren-group')?.getAttribute('data-collapsed')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: '括弧を畳む' }));
    expect(container.querySelector('.paren-group')?.getAttribute('data-collapsed')).toBe('true');

    // Expand the individual collapsed group via its pill button
    const pill = container.querySelector<HTMLButtonElement>('.paren-pill');
    expect(pill).not.toBeNull();
    fireEvent.click(pill!);
    expect(container.querySelector('.paren-group')?.getAttribute('data-collapsed')).toBe('false');
    expect(pill?.getAttribute('aria-expanded')).toBe('true');

    // Collapse it again via the close button inside paren-content
    const closeBtn = container.querySelector<HTMLButtonElement>('.paren-close-btn');
    expect(closeBtn).not.toBeNull();
    fireEvent.click(closeBtn!);
    expect(container.querySelector('.paren-group')?.getAttribute('data-collapsed')).toBe('true');
  });

  it('rewrites and intercepts ../index.md, external index.md, definitions.md, and appendix .md links without 404 hrefs', async () => {
    const linkDetail: ArticleDetail = {
      ...interactiveLawArticles[1],
      law_num: '令和元年総務省令第三十号',
      law_title: 'サンプル基本法施行規則',
      content: [
        '**階層文脈**: [サンプル基本法施行規則](../index.md) > 本則',
        '',
        '参照: [労働基準法](../../労働基準法/index.md)',
        '',
        '定義: [事業場](../definitions.md#事業場)',
        '',
        '付録: [別表第一](../appendix/table_001_別表第一.md)',
      ].join('\n'),
      child_anchors_json: '[]',
      yomikae_rules_json: '[]',
    };
    fetchLawArticlesMock.mockResolvedValue(interactiveLawArticles);
    fetchArticleDetailMock.mockImplementation(async (_lawId: string, artNum: string) =>
      artNum === '2' ? linkDetail : interactiveDetail1,
    );

    const onSelectLaw = vi.fn();
    const onSelectArticle = vi.fn();
    const onNotify = vi.fn();
    const { container } = render(
      <ViewerTab
        catalog={catalog}
        selectedLawId="501M60000000030"
        selectedArticleNum="2"
        onSelectLaw={onSelectLaw}
        onSelectArticle={onSelectArticle}
        onOpenInGraph={vi.fn()}
        onNotify={onNotify}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'サンプル基本法施行規則' })).toBeInTheDocument();
    });

    // No rendered anchor href should point to a relative .md file
    const hrefs = Array.from(container.querySelectorAll('a[href]')).map(
      (a) => a.getAttribute('href') ?? '',
    );
    expect(hrefs.some((h) => h.includes('.md'))).toBe(false);

    // Law index link jumps to first article (art 1) from art 2
    fireEvent.click(screen.getByRole('link', { name: 'サンプル基本法施行規則' }));
    expect(onSelectArticle).toHaveBeenCalledWith('1');
    expect(onNotify).toHaveBeenCalledWith('info', '法令の先頭条文へ移動しました');

    // External law index link opens target law
    fireEvent.click(screen.getByRole('link', { name: '労働基準法' }));
    expect(onSelectLaw).toHaveBeenCalledWith('322AC0000000049', undefined);

    // Definitions link opens definition preview popover
    fireEvent.click(screen.getByRole('link', { name: '事業場' }));
    await waitFor(() => {
      expect(screen.getByText('定義規定「事業場」')).toBeInTheDocument();
    });

    // Unsupported appendix .md link shows informative notice
    onNotify.mockClear();
    fireEvent.click(screen.getByRole('link', { name: '別表第一' }));
    expect(onNotify).toHaveBeenCalledWith(
      'info',
      expect.stringContaining('table_001_別表第一.md'),
    );
  });
});

