import type { Core, LayoutOptions, NodeSingular, StylesheetStyle } from 'cytoscape';
import { getLawTypeColor, LAW_TYPE_PALETTE } from './vizTheme';

export type LayoutKind = 'cose' | 'concentric' | 'breadthfirst';
export type GraphMode = 'intra' | 'ego' | 'macro' | 'treemap' | 'genome' | 'cascade';

export interface SelectedNodeInfo {
  id: string;
  label: string;
  title: string;
  hierarchy_path: string;
  kind: string;
  targetLawId: string | null;
  targetArticleNum: string | null;
  inDegree: number;
  outDegree: number;
}

const MACRO_LAW_TYPES = ['憲法', '法律', '政令', '府省令', '規則', '勅令', 'その他'] as const;

export function buildCytoscapeStylesheet(isDenseGraph: boolean): StylesheetStyle[] {
  const macroLawTypeStyles: StylesheetStyle[] = MACRO_LAW_TYPES.map((lawType) => {
    const color = LAW_TYPE_PALETTE[lawType] ?? getLawTypeColor(lawType);
    return {
      selector: `node[kind="macro"][lawType="${lawType}"]`,
      style: {
        'background-color': color.stroke,
        'border-color': color.border,
      },
    };
  });

  return [
    {
      selector: 'node',
      style: {
        width: 'data(size)',
        height: 'data(size)',
        label: 'data(label)',
        'font-size': 10,
        'min-zoomed-font-size': 8,
        color: '#e2e8f0',
        'text-valign': 'bottom',
        'text-margin-y': 5,
        'background-color': '#38bdf8',
        'border-width': 1.5,
        'border-color': '#0ea5e9',
      },
    },
    {
      selector: 'node[kind="focus"]',
      style: {
        'background-color': '#ffffff',
        'border-color': '#38bdf8',
        'border-width': 3,
      },
    },
    {
      selector: 'node[kind="ext-out"]',
      style: {
        'background-color': '#f59e0b',
        'border-color': '#fde68a',
        shape: 'round-rectangle',
      },
    },
    {
      selector: 'node[kind="ext-in"]',
      style: {
        'background-color': '#10b981',
        'border-color': '#a7f3d0',
        shape: 'round-rectangle',
      },
    },
    ...macroLawTypeStyles,
    {
      selector: 'edge',
      style: {
        width: 1.3,
        'line-color': '#334155',
        'target-arrow-color': '#475569',
        'target-arrow-shape': isDenseGraph ? 'none' : 'triangle',
        'curve-style': isDenseGraph ? 'haystack' : 'bezier',
        opacity: 0.65,
      },
    },
    {
      selector: 'edge[kind="ext-out"]',
      style: {
        'line-color': '#f59e0b',
        'target-arrow-color': '#f59e0b',
        'line-style': 'dashed',
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
      },
    },
    {
      selector: 'edge[kind="ext-in"]',
      style: {
        'line-color': '#10b981',
        'target-arrow-color': '#10b981',
        'line-style': 'dashed',
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
      },
    },
    {
      selector: 'edge[kind="macro"]',
      style: {
        'line-color': '#64748b',
        'target-arrow-color': '#94a3b8',
        width: 'data(edgeWidth)',
        'target-arrow-shape': isDenseGraph ? 'none' : 'triangle',
        'curve-style': isDenseGraph ? 'haystack' : 'bezier',
      },
    },
    {
      selector: '.faded',
      style: {
        opacity: 0.14,
      },
    },
    {
      selector: '.active-node',
      style: {
        'background-color': '#ffffff',
        'border-color': '#38bdf8',
        'border-width': 3,
      },
    },
    {
      selector: '.out-neighbor',
      style: {
        'background-color': '#38bdf8',
        'border-color': '#bae6fd',
        'border-width': 2.5,
      },
    },
    {
      selector: '.in-neighbor',
      style: {
        'background-color': '#f59e0b',
        'border-color': '#fde68a',
        'border-width': 2.5,
      },
    },
    {
      selector: '.active-edge',
      style: {
        'line-color': '#38bdf8',
        'target-arrow-color': '#38bdf8',
        width: 2.2,
        opacity: 1,
      },
    },
  ];
}

export function buildCytoscapeLayout(
  layoutKind: LayoutKind,
  nodeCount: number,
  animate: boolean,
): LayoutOptions {
  if (layoutKind === 'concentric') {
    return {
      name: 'concentric',
      animate,
      concentric: (node: NodeSingular) => Number(node.data('inDegree') ?? 0),
      levelWidth: () => 2,
    };
  }
  if (layoutKind === 'breadthfirst') {
    return {
      name: 'breadthfirst',
      directed: true,
      animate,
      padding: 24,
    };
  }
  return {
    name: 'cose',
    animate,
    numIter: nodeCount > 250 ? 250 : 600,
    nodeRepulsion: () => 4500,
    idealEdgeLength: () => 90,
    padding: 24,
  };
}

export function clearCytoscapeHighlight(cy: Core): void {
  cy.elements().removeClass('faded active-node out-neighbor in-neighbor active-edge');
}

export function highlightCytoscapeNode(cy: Core, node: NodeSingular): void {
  clearCytoscapeHighlight(cy);
  const outgoers = node.outgoers();
  const incomers = node.incomers();
  const neighborhood = node.closedNeighborhood();

  cy.elements().difference(neighborhood).addClass('faded');
  node.addClass('active-node');
  outgoers.nodes().addClass('out-neighbor');
  incomers.nodes().addClass('in-neighbor');
  outgoers.edges().addClass('active-edge');
  incomers.edges().addClass('active-edge');
}

export function extractSelectedNodeInfo(node: NodeSingular): SelectedNodeInfo {
  const d = node.data() as Record<string, unknown>;
  return {
    id: node.id(),
    label: String(d.label ?? node.id()),
    title: String(d.title ?? node.id()),
    hierarchy_path: String(d.hierarchy_path ?? ''),
    kind: String(d.kind ?? 'local'),
    targetLawId: typeof d.targetLawId === 'string' ? d.targetLawId : null,
    targetArticleNum: typeof d.targetArticleNum === 'string' ? d.targetArticleNum : null,
    inDegree: Number(d.inDegree ?? 0),
    outDegree: Number(d.outDegree ?? 0),
  };
}
