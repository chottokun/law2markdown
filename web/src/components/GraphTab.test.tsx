import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleSummary, LawCatalogEntry } from '../lib/types';

const {
  cytoscapeMock,
  cyInstanceMock,
  fetchLawArticlesMock,
  fetchExternalInboundReferencesMock,
  fetchMacroGraphMock,
} = vi.hoisted(() => {
  const instance = {
    on: vi.fn(),
    one: vi.fn(),
    resize: vi.fn(),
    fit: vi.fn(),
    zoom: vi.fn(() => 1),
    width: vi.fn(() => 800),
    height: vi.fn(() => 600),
    animate: vi.fn(),
    destroy: vi.fn(),
    elements: vi.fn(() => ({
      removeClass: vi.fn(),
      difference: vi.fn(() => ({ addClass: vi.fn() })),
    })),
    getElementById: vi.fn(() => ({ nonempty: () => false })),
  };
  return {
    cyInstanceMock: instance,
    cytoscapeMock: vi.fn(() => instance),
    fetchLawArticlesMock: vi.fn(),
    fetchExternalInboundReferencesMock: vi.fn(),
    fetchMacroGraphMock: vi.fn(),
  };
});

vi.mock('cytoscape', () => ({
  default: cytoscapeMock,
}));

vi.mock('../lib/queries', () => ({
  fetchLawArticles: fetchLawArticlesMock,
  fetchExternalInboundReferences: fetchExternalInboundReferencesMock,
  fetchMacroGraph: fetchMacroGraphMock,
}));

import { GraphTab } from './GraphTab';

const sampleArticles: ArticleSummary[] = [
  {
    law_id: '321CONSTITUTION',
    article_num: '1',
    hierarchy_path: '日本国憲法 > 第一章　天皇 > 第一条',
    title: '日本国憲法 第一条',
    outbound_references: ['art_002_第二条'],
    inbound_references: [],
    external_references: ['329AC0000000089#art_10'],
    defined_terms: [],
  },
  {
    law_id: '321CONSTITUTION',
    article_num: '2',
    hierarchy_path: '日本国憲法 > 第一章　天皇 > 第二条',
    title: '日本国憲法 第二条',
    outbound_references: [],
    inbound_references: ['art_001_第一条'],
    external_references: [],
    defined_terms: [],
  },
];

const catalog: LawCatalogEntry[] = [
  {
    law_id: '321CONSTITUTION',
    law_num: '昭和二十一年憲法',
    law_title: '日本国憲法',
    article_count: 2,
  },
  {
    law_id: '329AC0000000089',
    law_num: '明治二十九年法律第八十九号',
    law_title: '民法',
    article_count: 1050,
  },
];

describe('GraphTab', () => {
  beforeEach(() => {
    cytoscapeMock.mockClear();
    cyInstanceMock.resize.mockClear();
    cyInstanceMock.animate.mockClear();
    cyInstanceMock.zoom.mockReturnValue(1);
    fetchLawArticlesMock.mockReset();
    fetchExternalInboundReferencesMock.mockReset();
    fetchMacroGraphMock.mockReset();
  });

  it('keeps the canvas container mounted while loading and initializes Cytoscape after resolve', async () => {
    let resolveFetch!: (value: ArticleSummary[]) => void;
    fetchLawArticlesMock.mockImplementation(
      () =>
        new Promise<ArticleSummary[]>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { container } = render(
      <GraphTab
        catalog={catalog}
        selectedLawId="321CONSTITUTION"
        selectedArticleNum={null}
        onSelectLaw={vi.fn()}
        onOpenInViewer={vi.fn()}
      />,
    );

    expect(screen.getByText('ネットワークデータを構築中...')).toBeInTheDocument();
    expect(container.querySelector('.graph-canvas')).not.toBeNull();

    resolveFetch(sampleArticles);

    await waitFor(() => {
      expect(cytoscapeMock).toHaveBeenCalledTimes(1);
    });

    const firstCallArg = (cytoscapeMock.mock.calls as unknown[][])[0][0] as {
      container: HTMLElement | null;
      elements: unknown[];
      wheelSensitivity: number;
      minZoom: number;
      maxZoom: number;
      textureOnViewport: boolean;
      motionBlur: boolean;
    };
    expect(firstCallArg.container).toBeInstanceOf(HTMLElement);
    expect(firstCallArg.elements.length).toBe(3);
    expect(firstCallArg.wheelSensitivity).toBe(0.2);
    expect(firstCallArg.minZoom).toBe(0.1);
    expect(firstCallArg.maxZoom).toBe(4);
    expect(firstCallArg.textureOnViewport).toBe(true);
    expect(firstCallArg.motionBlur).toBe(false);
    expect(cyInstanceMock.resize).toHaveBeenCalled();
    expect(screen.getByText('条文ノード: 2')).toBeInTheDocument();
    expect(fetchExternalInboundReferencesMock).not.toHaveBeenCalled();
    expect(fetchMacroGraphMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '拡大' }));
    expect(cyInstanceMock.animate).toHaveBeenCalledWith(
      expect.objectContaining({
        zoom: expect.objectContaining({ level: 1.25 }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '縮小' }));
    expect(cyInstanceMock.animate).toHaveBeenCalledWith(
      expect.objectContaining({
        zoom: expect.objectContaining({ level: 0.8 }),
      }),
    );
  });

  it('displays an error overlay if fetching articles fails', async () => {
    fetchLawArticlesMock.mockRejectedValue(new Error('DuckDB query failed'));

    render(
      <GraphTab
        catalog={catalog}
        selectedLawId="321CONSTITUTION"
        selectedArticleNum={null}
        onSelectLaw={vi.fn()}
        onOpenInViewer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('DuckDB query failed')).toBeInTheDocument();
    });
    expect(cytoscapeMock).not.toHaveBeenCalled();
  });

  it('switches to 1-hop cross-law ego mode and renders external inbound/outbound nodes', async () => {
    fetchLawArticlesMock.mockResolvedValue(sampleArticles);
    fetchExternalInboundReferencesMock.mockResolvedValue([
      {
        law_id: '501M60000000030',
        law_title: 'サンプル施行規則',
        article_num: '3',
        title: 'サンプル施行規則 第三条',
        matched_ref: '321CONSTITUTION#art_1',
      },
    ]);

    const onOpenInViewer = vi.fn();
    render(
      <GraphTab
        catalog={catalog}
        selectedLawId="321CONSTITUTION"
        selectedArticleNum="1"
        onSelectLaw={vi.fn()}
        onOpenInViewer={onOpenInViewer}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('条文ノード: 2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '他法令1-hop' }));

    await waitFor(() => {
      expect(fetchExternalInboundReferencesMock).toHaveBeenCalledWith(
        '321CONSTITUTION',
        '1',
        40,
      );
      expect(screen.getByText('他法令被参照元 (1)')).toBeInTheDocument();
    });

    const latestCall = (cytoscapeMock.mock.calls as unknown[][]).at(-1)![0] as {
      elements: { data: { id: string; kind?: string } }[];
    };
    const nodeKinds = latestCall.elements.map((el) => el.data.kind).filter(Boolean);
    expect(nodeKinds).toContain('ext-out');
    expect(nodeKinds).toContain('ext-in');

    fireEvent.click(screen.getByRole('button', { name: 'サンプル施行規則 第3条' }));
    expect(onOpenInViewer).toHaveBeenCalledWith('501M60000000030', '3');
  });

  it('switches to macro law ecosystem map mode and builds law-level graph elements', async () => {
    fetchLawArticlesMock.mockResolvedValue(sampleArticles);
    fetchMacroGraphMock.mockResolvedValue({
      nodes: [
        {
          law_id: '321CONSTITUTION',
          law_title: '日本国憲法',
          law_num: '昭和二十一年憲法',
          law_type: '憲法',
          article_count: 2,
          in_weight: 5,
          out_weight: 1,
        },
        {
          law_id: '329AC0000000089',
          law_title: '民法',
          law_num: '明治二十九年法律第八十九号',
          law_type: '法律',
          article_count: 1050,
          in_weight: 2,
          out_weight: 3,
        },
      ],
      edges: [{ source: '329AC0000000089', target: '321CONSTITUTION', weight: 5 }],
    });

    render(
      <GraphTab
        catalog={catalog}
        selectedLawId="321CONSTITUTION"
        selectedArticleNum={null}
        onSelectLaw={vi.fn()}
        onOpenInViewer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('条文ノード: 2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '法令間マップ' }));

    await waitFor(() => {
      expect(fetchMacroGraphMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('法令ノード: 2')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '日本国憲法 (5件)' })).toBeInTheDocument();
    });
  });

  it('switches cleanly between Treemap, Article Genome, and Law Cascade SVG modes', async () => {
    fetchLawArticlesMock.mockResolvedValue(sampleArticles);
    fetchMacroGraphMock.mockResolvedValue({
      nodes: [
        {
          law_id: '321CONSTITUTION',
          law_title: '日本国憲法',
          law_num: '昭和二十一年憲法',
          law_type: '憲法',
          article_count: 2,
          in_weight: 5,
          out_weight: 1,
        },
        {
          law_id: '329AC0000000089',
          law_title: '民法',
          law_num: '明治二十九年法律第八十九号',
          law_type: '法律',
          article_count: 1050,
          in_weight: 2,
          out_weight: 3,
        },
      ],
      edges: [{ source: '329AC0000000089', target: '321CONSTITUTION', weight: 5 }],
    });

    const onOpenInViewer = vi.fn();
    render(
      <GraphTab
        catalog={catalog}
        selectedLawId="321CONSTITUTION"
        selectedArticleNum={null}
        onSelectLaw={vi.fn()}
        onOpenInViewer={onOpenInViewer}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('条文ノード: 2')).toBeInTheDocument();
    });

    // Treemap mode
    fireEvent.click(screen.getByRole('button', { name: '階層マップ' }));
    expect(screen.getByRole('img', { name: '法令階層 Treemap ヒートマップ' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '日本国憲法 第一条 を選択' }));
    expect(screen.getByRole('button', { name: 'ビューワーで条文を読む' })).toBeInTheDocument();

    // Article Genome mode
    fireEvent.click(screen.getByRole('button', { name: '条文ゲノム' }));
    expect(screen.getByRole('img', { name: '条文ゲノム Arc Diagram' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '日本国憲法 第二条 をフォーカス' }));
    fireEvent.click(screen.getByRole('button', { name: 'ビューワーで条文を読む' }));
    expect(onOpenInViewer).toHaveBeenCalledWith('321CONSTITUTION', '2');

    // Law Cascade mode
    fireEvent.click(screen.getByRole('button', { name: '法体系フロー' }));
    await waitFor(() => {
      expect(screen.getByRole('img', { name: '法体系カスケードフロー図' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '民法 を選択' }));
    fireEvent.click(screen.getByRole('button', { name: 'ビューワーで開く' }));
    expect(onOpenInViewer).toHaveBeenCalledWith('329AC0000000089');
  });
});

