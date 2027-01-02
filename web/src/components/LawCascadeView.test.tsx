import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MacroGraphData } from '../lib/types';
import { LawCascadeView } from './LawCascadeView';

const sampleMacro: MacroGraphData = {
  nodes: [
    { law_id: 'C1', law_title: '日本国憲法', law_num: '憲法', law_type: '憲法', article_count: 103, in_weight: 50, out_weight: 0 },
    { law_id: 'L1', law_title: '民法', law_num: '法律', law_type: '法律', article_count: 1050, in_weight: 100, out_weight: 10 },
    { law_id: 'L2', law_title: '商法', law_num: '法律', law_type: '法律', article_count: 850, in_weight: 30, out_weight: 20 },
    { law_id: 'O1', law_title: '民法施行令', law_num: '政令', law_type: '政令', article_count: 50, in_weight: 5, out_weight: 40 },
    { law_id: 'M1', law_title: '民法施行規則', law_num: '省令', law_type: '府省令', article_count: 30, in_weight: 0, out_weight: 25 },
  ],
  edges: [
    { source: 'O1', target: 'L1', weight: 40 },
    { source: 'M1', target: 'O1', weight: 25 },
    { source: 'L2', target: 'L1', weight: 15 },
    { source: 'L1', target: 'C1', weight: 5 },
  ],
};

describe('LawCascadeView', () => {
  it('renders 5 tiers, arrow markers, hidden same-tier hint, and toggles scope/same-tier with aria-pressed', () => {
    const { container } = render(
      <LawCascadeView macroData={sampleMacro} selectedLawId="L1" onSelectLawNode={vi.fn()} />,
    );

    expect(screen.getByRole('img', { name: '法体系カスケードフロー図' })).toBeInTheDocument();
    expect(container.querySelectorAll('marker').length).toBe(5);
    expect(screen.getByText(/同種別間リンク 1件を非表示中/)).toBeInTheDocument();

    const sameTierBtn = screen.getByRole('button', { name: '同種別間リンク' });
    expect(sameTierBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(sameTierBtn);
    expect(sameTierBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/同種別間リンク 1件を非表示中/)).toBeNull();
    expect(screen.getByRole('button', { name: '商法 を選択' })).toBeInTheDocument();

    const globalBtn = screen.getByRole('button', { name: '全法体系トップ' });
    const focusBtn = screen.getByRole('button', { name: '選択法令の委任系統' });
    expect(focusBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(globalBtn);
    expect(globalBtn).toHaveAttribute('aria-pressed', 'true');
    expect(focusBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows fallback hint for unknown focus law and supports interactive nodes and links with hover reset', () => {
    const onSelectLawNode = vi.fn();
    const { container, rerender } = render(
      <LawCascadeView
        macroData={sampleMacro}
        selectedLawId="UNKNOWN_LAW"
        onSelectLawNode={onSelectLawNode}
      />,
    );

    expect(screen.getByText(/マクロ上位外のため全体トップを表示中/)).toBeInTheDocument();

    const tooltip = container.querySelector('.viz-tooltip') as HTMLElement;
    const nodeBtn = screen.getByRole('button', { name: '民法施行令 を選択' });
    fireEvent.focus(nodeBtn);
    expect(within(tooltip).getByText(/政令 \/ 被参照 5 \/ 参照 40/)).toBeInTheDocument();
    fireEvent.keyDown(nodeBtn, { key: 'Enter' });
    expect(onSelectLawNode).toHaveBeenCalledWith(expect.objectContaining({ lawId: 'O1' }));

    const linkBtn = screen.getByRole('button', {
      name: '民法施行令 から 民法 への参照 (40件)',
    });
    fireEvent.focus(linkBtn);
    expect(within(tooltip).getByText('参照件数: 40 件')).toBeInTheDocument();
    fireEvent.keyDown(linkBtn, { key: ' ' });
    expect(onSelectLawNode).toHaveBeenCalledWith(expect.objectContaining({ lawId: 'L1' }));

    // Changing selectedLawId clears hovered link/node tooltip
    rerender(
      <LawCascadeView
        macroData={sampleMacro}
        selectedLawId="L1"
        onSelectLawNode={onSelectLawNode}
      />,
    );
    expect(within(tooltip).queryByText('参照件数: 40 件')).toBeNull();
    expect(within(tooltip).getByText(/線の太さ = 他法令参照件数/)).toBeInTheDocument();
  });
});
