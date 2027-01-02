import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ArticleSummary } from '../lib/types';
import { LawTreemapView } from './LawTreemapView';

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

describe('LawTreemapView', () => {
  it('switches all 5 metrics with aria-pressed and shows 最大 0 when all metrics are zero', () => {
    const articles = [
      makeArticle('1', '第一章'),
      makeArticle('2', '第一章'),
    ];
    render(
      <LawTreemapView articles={articles} selectedArticleNum={null} onSelectArticle={vi.fn()} />,
    );

    const inboundBtn = screen.getByRole('button', { name: '被参照ハブ' });
    expect(inboundBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/最大 0件/)).toBeInTheDocument();
    expect(screen.getByLabelText('ヒートマップ濃淡スケール')).toBeInTheDocument();

    for (const label of ['参照元', '他法令参照', '定義用語', '枝番分布']) {
      const btn = screen.getByRole('button', { name: label });
      fireEvent.click(btn);
      expect(btn).toHaveAttribute('aria-pressed', 'true');
      expect(inboundBtn).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.getByText(/枝番なし/)).toBeInTheDocument();
  });

  it('supports tile selection via click/keyboard, focus tooltips, chapter header drill-down, and Escape reset', () => {
    const articles = [
      makeArticle('1', '第一章', { inbound_references: ['art_002', 'art_003'] }),
      makeArticle('2_2', '第一章', { outbound_references: ['art_001'] }),
      makeArticle('3', '第二章', { defined_terms: ['用語A'] }),
    ];
    const onSelectArticle = vi.fn();
    const { container } = render(
      <LawTreemapView
        articles={articles}
        selectedArticleNum="1"
        onSelectArticle={onSelectArticle}
      />,
    );

    const tile1 = screen.getByRole('button', { name: 'テスト法 第1条 を選択' });
    fireEvent.focus(tile1);
    const tooltip = container.querySelector('.viz-tooltip') as HTMLElement;
    expect(within(tooltip).getByText('被参照ハブ: 2件')).toBeInTheDocument();
    fireEvent.keyDown(tile1, { key: 'Enter' });
    expect(onSelectArticle).toHaveBeenCalledWith('1');

    const tile2 = screen.getByRole('button', { name: 'テスト法 第2の2条 を選択' });
    fireEvent.keyDown(tile2, { key: ' ' });
    expect(onSelectArticle).toHaveBeenCalledWith('2_2');
    // Displays normalized branch label 第2条の2
    expect(screen.getByText('第2条の2')).toBeInTheDocument();

    // Drill down via chapter header button
    const chHeader = screen.getByRole('button', { name: '第一章 にドリルダウン' });
    fireEvent.click(chHeader);
    expect(screen.getByText('›')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'テスト法 第3条 を選択' })).toBeNull();

    // Escape exits drill-down
    fireEvent.keyDown(screen.getByRole('button', { name: 'テスト法 第1条 を選択' }), {
      key: 'Escape',
    });
    expect(screen.getByRole('button', { name: 'テスト法 第3条 を選択' })).toBeInTheDocument();
  });

  it('aggregates large laws (>350 articles), drills down via chapter tile, and resets on articles change', () => {
    const large = Array.from({ length: 360 }, (_, idx) =>
      makeArticle(
        idx % 10 === 0 ? `${idx + 1}_2` : String(idx + 1),
        idx < 180 ? '第一章' : '第二章',
      ),
    );
    const { rerender } = render(
      <LawTreemapView articles={large} selectedArticleNum={null} onSelectArticle={vi.fn()} />,
    );

    expect(screen.getByText(/大規模法令のため章集約表示/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '第一章 を展開' }));
    expect(screen.queryByText(/大規模法令のため章集約表示/)).toBeNull();
    expect(screen.getByText('›')).toBeInTheDocument();

    // Breadcrumb back to overview
    fireEvent.click(screen.getByRole('button', { name: '全体 (360条)' }));
    expect(screen.getByRole('button', { name: '第二章 を展開' })).toBeInTheDocument();

    // Drill down again, then change articles prop -> resets chapter filter
    fireEvent.click(screen.getByRole('button', { name: '第二章 を展開' }));
    expect(screen.getByText('›')).toBeInTheDocument();
    rerender(
      <LawTreemapView
        articles={[makeArticle('1', '新章')]}
        selectedArticleNum={null}
        onSelectArticle={vi.fn()}
      />,
    );
    expect(screen.queryByText('›')).toBeNull();
    expect(screen.getByRole('button', { name: '全体 (1条)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
