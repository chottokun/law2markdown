import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LawCatalogEntry } from '../lib/types';

const { fetchIntegritySummaryMock } = vi.hoisted(() => ({
  fetchIntegritySummaryMock: vi.fn(),
}));

vi.mock('../lib/queries', async () => {
  const actual = await vi.importActual<typeof import('../lib/queries')>('../lib/queries');
  return {
    ...actual,
    fetchIntegritySummary: fetchIntegritySummaryMock,
  };
});

import { AuditTab } from './AuditTab';

const catalog: LawCatalogEntry[] = [
  {
    law_id: '321CONSTITUTION',
    law_num: '昭和二十一年憲法',
    law_title: '日本国憲法',
    article_count: 103,
  },
];

describe('AuditTab', () => {
  beforeEach(() => {
    fetchIntegritySummaryMock.mockReset();
  });

  it('shows local JSON guidance on HF 404, loads uploaded audit JSON, filters issues, and jumps to viewer', async () => {
    fetchIntegritySummaryMock.mockResolvedValue(null);

    const onOpenInViewer = vi.fn();
    const onNotify = vi.fn();
    render(
      <AuditTab catalog={catalog} onOpenInViewer={onOpenInViewer} onNotify={onNotify} />,
    );

    await waitFor(() => {
      expect(screen.getByText(/原本整合性監査レポート \(未公開 \/ 未読込\)/)).toBeInTheDocument();
    });

    const jsonPayload = JSON.stringify({
      laws_checked: 2,
      articles_checked: 120,
      total_issues: 2,
      issues: [
        {
          category: 'missing_ref_target',
          severity: 'warning',
          law_id: '321CONSTITUTION',
          law_title: '日本国憲法',
          location: '第九条',
          message: '参照先が見つかりません',
          evidence: '第999条',
        },
        {
          category: 'yomikae_target_mismatch',
          severity: 'error',
          law_id: '999OTHER',
          law_title: '他法令サンプル',
          location: '第五条の二',
          message: '読替え元の字句が一致しません',
          evidence: '甲',
        },
      ],
    });

    const input = screen.getByLabelText('監査JSONファイルを選択') as HTMLInputElement;
    const file = new File([jsonPayload], 'local_audit.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', {
      value: async () => jsonPayload,
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('local_audit.json')).toBeInTheDocument();
      expect(screen.getByText('検出課題一覧 (2 / 2 件)')).toBeInTheDocument();
    });

    // Category filter: 読替え字句不一致 (1)
    fireEvent.click(screen.getByRole('button', { name: '読替え字句不一致 (1)' }));
    expect(screen.getByText('検出課題一覧 (1 / 2 件)')).toBeInTheDocument();
    expect(screen.queryByText('参照先が見つかりません')).toBeNull();
    expect(screen.getByText('読替え元の字句が一致しません')).toBeInTheDocument();

    // Reset to all & search keyword
    fireEvent.click(screen.getByRole('button', { name: 'すべて (2)' }));
    fireEvent.change(screen.getByPlaceholderText('法令名・ID・箇所・メッセージで絞込...'), {
      target: { value: '第999条' },
    });
    expect(screen.getByText('検出課題一覧 (1 / 2 件)')).toBeInTheDocument();

    // Jump to viewer with resolved article_num ('9' from '第九条')
    fireEvent.click(screen.getByRole('button', { name: '条文を開く' }));
    expect(onOpenInViewer).toHaveBeenCalledWith('321CONSTITUTION', '9');
  });
});
