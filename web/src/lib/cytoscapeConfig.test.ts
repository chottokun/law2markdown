import type { Core, NodeSingular } from 'cytoscape';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCytoscapeLayout,
  buildCytoscapeStylesheet,
  clearCytoscapeHighlight,
  extractSelectedNodeInfo,
  highlightCytoscapeNode,
} from './cytoscapeConfig';
import { LAW_TYPE_PALETTE } from './vizTheme';

function getRule(styles: ReturnType<typeof buildCytoscapeStylesheet>, selector: string) {
  return styles.find((rule) => rule.selector === selector)?.style as
    | Record<string, unknown>
    | undefined;
}

describe('buildCytoscapeStylesheet', () => {
  it('uses bezier arrows for sparse graphs and haystack without arrows for dense graphs', () => {
    const sparse = buildCytoscapeStylesheet(false);
    expect(getRule(sparse, 'edge')?.['curve-style']).toBe('bezier');
    expect(getRule(sparse, 'edge')?.['target-arrow-shape']).toBe('triangle');
    expect(getRule(sparse, 'edge[kind="macro"]')?.['curve-style']).toBe('bezier');
    expect(getRule(sparse, 'edge[kind="macro"]')?.width).toBe('data(edgeWidth)');

    const dense = buildCytoscapeStylesheet(true);
    expect(getRule(dense, 'edge')?.['curve-style']).toBe('haystack');
    expect(getRule(dense, 'edge')?.['target-arrow-shape']).toBe('none');
    expect(getRule(dense, 'edge[kind="macro"]')?.['curve-style']).toBe('haystack');
    expect(getRule(dense, 'edge[kind="macro"]')?.['target-arrow-shape']).toBe('none');
  });

  it('aligns macro node colors with LAW_TYPE_PALETTE including その他', () => {
    const styles = buildCytoscapeStylesheet(false);
    for (const lawType of ['憲法', '法律', '政令', '府省令', '規則', '勅令', 'その他']) {
      const rule = getRule(styles, `node[kind="macro"][lawType="${lawType}"]`);
      expect(rule?.['background-color']).toBe(LAW_TYPE_PALETTE[lawType].stroke);
      expect(rule?.['border-color']).toBe(LAW_TYPE_PALETTE[lawType].border);
    }
  });
});

describe('buildCytoscapeLayout', () => {
  it('builds cose options with numIter threshold at 250 nodes', () => {
    const small = buildCytoscapeLayout('cose', 250, true) as {
      name: string;
      animate: boolean;
      numIter: number;
    };
    expect(small.name).toBe('cose');
    expect(small.animate).toBe(true);
    expect(small.numIter).toBe(600);

    const large = buildCytoscapeLayout('cose', 251, false) as {
      name: string;
      animate: boolean;
      numIter: number;
    };
    expect(large.name).toBe('cose');
    expect(large.animate).toBe(false);
    expect(large.numIter).toBe(250);
  });

  it('builds concentric and breadthfirst layout options', () => {
    const concentric = buildCytoscapeLayout('concentric', 10, true) as {
      name: string;
      concentric: (node: NodeSingular) => number;
    };
    expect(concentric.name).toBe('concentric');
    expect(concentric.concentric({ data: () => 7 } as unknown as NodeSingular)).toBe(7);

    const bf = buildCytoscapeLayout('breadthfirst', 10, false) as {
      name: string;
      directed: boolean;
      animate: boolean;
    };
    expect(bf.name).toBe('breadthfirst');
    expect(bf.directed).toBe(true);
    expect(bf.animate).toBe(false);
  });
});

describe('highlightCytoscapeNode & clearCytoscapeHighlight', () => {
  it('fades elements outside closedNeighborhood and marks active/out/in classes', () => {
    const removeClass = vi.fn();
    const fadeAddClass = vi.fn();
    const outNodeAddClass = vi.fn();
    const outEdgeAddClass = vi.fn();
    const inNodeAddClass = vi.fn();
    const inEdgeAddClass = vi.fn();
    const nodeAddClass = vi.fn();
    const neighborhood = { marker: 'hood' };

    const cy = {
      elements: vi.fn(() => ({
        removeClass,
        difference: vi.fn((arg: unknown) => {
          expect(arg).toBe(neighborhood);
          return { addClass: fadeAddClass };
        }),
      })),
    } as unknown as Core;

    const node = {
      outgoers: () => ({
        nodes: () => ({ addClass: outNodeAddClass }),
        edges: () => ({ addClass: outEdgeAddClass }),
      }),
      incomers: () => ({
        nodes: () => ({ addClass: inNodeAddClass }),
        edges: () => ({ addClass: inEdgeAddClass }),
      }),
      closedNeighborhood: () => neighborhood,
      addClass: nodeAddClass,
    } as unknown as NodeSingular;

    highlightCytoscapeNode(cy, node);
    expect(removeClass).toHaveBeenCalledWith(
      'faded active-node out-neighbor in-neighbor active-edge',
    );
    expect(fadeAddClass).toHaveBeenCalledWith('faded');
    expect(nodeAddClass).toHaveBeenCalledWith('active-node');
    expect(outNodeAddClass).toHaveBeenCalledWith('out-neighbor');
    expect(inNodeAddClass).toHaveBeenCalledWith('in-neighbor');
    expect(outEdgeAddClass).toHaveBeenCalledWith('active-edge');
    expect(inEdgeAddClass).toHaveBeenCalledWith('active-edge');

    clearCytoscapeHighlight(cy);
    expect(removeClass).toHaveBeenCalledTimes(2);
  });
});

describe('extractSelectedNodeInfo', () => {
  it('extracts normalized fields with safe defaults for missing properties', () => {
    const node = {
      id: () => 'art_1',
      data: () => ({
        label: '第1条',
        title: '民法 第一条',
        hierarchy_path: '民法 > 第一編',
        kind: 'ext-out',
        targetLawId: '129AC0000000089',
        targetArticleNum: '1',
        inDegree: 4,
        outDegree: 2,
      }),
    } as unknown as NodeSingular;

    expect(extractSelectedNodeInfo(node)).toEqual({
      id: 'art_1',
      label: '第1条',
      title: '民法 第一条',
      hierarchy_path: '民法 > 第一編',
      kind: 'ext-out',
      targetLawId: '129AC0000000089',
      targetArticleNum: '1',
      inDegree: 4,
      outDegree: 2,
    });

    const sparseNode = {
      id: () => '99',
      data: () => ({}),
    } as unknown as NodeSingular;

    expect(extractSelectedNodeInfo(sparseNode)).toEqual({
      id: '99',
      label: '99',
      title: '99',
      hierarchy_path: '',
      kind: 'local',
      targetLawId: null,
      targetArticleNum: null,
      inDegree: 0,
      outDegree: 0,
    });
  });
});
