import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleSummary } from '../lib/types';

const { buildArticleGenomeBaseSpy, projectGenomeArcsSpy } = vi.hoisted(() => ({
  buildArticleGenomeBaseSpy: vi.fn(),
  projectGenomeArcsSpy: vi.fn(),
}));

vi.mock('../lib/vizLayouts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/vizLayouts')>();
  buildArticleGenomeBaseSpy.mockImplementation(actual.buildArticleGenomeBase);
  projectGenomeArcsSpy.mockImplementation(actual.projectGenomeArcs);
  return {
    ...actual,
    buildArticleGenomeBase: buildArticleGenomeBaseSpy,
    projectGenomeArcs: projectGenomeArcsSpy,
  };
});

import { ArticleGenomeView } from './ArticleGenomeView';

function makeArticle(
  num: string,
  chapter: string,
  overrides: Partial<ArticleSummary> = {},
): ArticleSummary {
  return {
    law_id: 'LAW1',
    article_num: num,
    hierarchy_path: `テスト法 > ${chapter} > 第${num.replace(/_/g, 'の')}条`,
    title: `テスト法 第${num.replace(/_/g, 'の')}条`,
    outbound_references: [],
    inbound_references: [],
    external_references: [],
    defined_terms: [],
    ...overrides,
  };
}

describe('ArticleGenomeView', () => {
  const articles = [
    makeArticle('1', '第一章', { outbound_references: ['art_003'] }),
    makeArticle('2_2', '第一章', { outbound_references: ['art_001'] }),
    makeArticle('3', '第二章', { outbound_references: ['art_001'], external_references: ['L2#art_1'] }),
  ];

  beforeEach(() => {
    buildArticleGenomeBaseSpy.mockClear();
    projectGenomeArcsSpy.mockClear();
  });

  it('filters by chapter and arc direction with aria-pressed and resets on articles change', () => {
    const { rerender } = render(
      <ArticleGenomeView
        articles={articles}
        focusedArticleNum={null}
        onSelectArticle={vi.fn()}
      />,
    );

    const bothBtn = screen.getByRole('button', { name: '両方' });
    const fwdBtn = screen.getByRole('button', { name: '前方' });
    const bwdBtn = screen.getByRole('button', { name: '後方' });
    expect(bothBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('枝番条文: 1条 (33.3%)')).toBeInTheDocument();

    fireEvent.click(fwdBtn);
    expect(fwdBtn).toHaveAttribute('aria-pressed', 'true');
    expect(bothBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(bwdBtn);
    expect(bwdBtn).toHaveAttribute('aria-pressed', 'true');

    const chapterSelect = screen.getByRole('combobox', { name: '条文ゲノム章フィルタ' });
    fireEvent.change(chapterSelect, { target: { value: '第一章' } });
    expect(screen.queryByRole('button', { name: 'テスト法 第3条 をフォーカス' })).toBeNull();

    // Changing articles resets chapter filter
    rerender(
      <ArticleGenomeView
        articles={[makeArticle('1', '別章')]}
        focusedArticleNum={null}
        onSelectArticle={vi.fn()}
      />,
    );
    expect(chapterSelect).toHaveValue('');
  });

  it('supports click/keyboard selection and does NOT recompute genome base on hover or focus', () => {
    const onSelectArticle = vi.fn();
    const { container } = render(
      <ArticleGenomeView
        articles={articles}
        focusedArticleNum={null}
        onSelectArticle={onSelectArticle}
      />,
    );

    const initialBaseCalls = buildArticleGenomeBaseSpy.mock.calls.length;
    expect(initialBaseCalls).toBe(1);
    expect(projectGenomeArcsSpy).toHaveBeenCalledTimes(1);

    const tooltip = container.querySelector('.viz-tooltip') as HTMLElement;
    const bar2 = screen.getByRole('button', { name: 'テスト法 第2の2条 をフォーカス' });
    fireEvent.mouseEnter(bar2);
    expect(within(tooltip).getByText(/・枝番/)).toBeInTheDocument();
    // Base calculation must NOT rerun on hover; only lightweight projection reruns
    expect(buildArticleGenomeBaseSpy).toHaveBeenCalledTimes(initialBaseCalls);
    expect(projectGenomeArcsSpy).toHaveBeenCalledTimes(2);

    fireEvent.mouseLeave(bar2);
    fireEvent.focus(bar2);
    expect(within(tooltip).getByText(/・枝番/)).toBeInTheDocument();
    expect(buildArticleGenomeBaseSpy).toHaveBeenCalledTimes(initialBaseCalls);

    fireEvent.blur(bar2);
    fireEvent.click(bar2);
    expect(onSelectArticle).toHaveBeenCalledWith('2_2');

    const bar3 = screen.getByRole('button', { name: 'テスト法 第3条 をフォーカス' });
    fireEvent.keyDown(bar3, { key: 'Enter' });
    expect(onSelectArticle).toHaveBeenCalledWith('3');

    fireEvent.keyDown(bar3, { key: ' ' });
    expect(onSelectArticle).toHaveBeenCalledTimes(3);
  });
});
