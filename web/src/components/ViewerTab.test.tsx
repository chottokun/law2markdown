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
