import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force';
import type { Node as FlowNode, Edge as FlowEdge } from '@xyflow/react';

export interface LayoutOptions {
  nodeRadius?: number;
  linkDistance?: number;
  strength?: number;
}

export function applyForceLayout(
  nodes: FlowNode[],
  edges: FlowEdge[],
  options: LayoutOptions = {}
): FlowNode[] {
  if (nodes.length === 0) return nodes;

  const {
    nodeRadius = 60, // approximate size of a node
    linkDistance = 150,
    strength = -600,
  } = options;

  // We need to copy nodes because d3-force mutates the objects directly
  const simulationNodes = nodes.map(n => ({
    id: n.id,
    x: n.position.x || (Math.random() - 0.5) * 100,
    y: n.position.y || (Math.random() - 0.5) * 100,
    flowNode: n
  }));

  const simulationLinks = edges.map(e => ({
    source: e.source,
    target: e.target,
  }));

  const simulation = forceSimulation(simulationNodes)
    .force(
      'link',
      forceLink(simulationLinks)
        .id((d: any) => d.id)
        .distance(linkDistance)
    )
    .force('charge', forceManyBody().strength(strength))
    .force('collide', forceCollide().radius(nodeRadius).iterations(3))
    // A pull to the middle, not a centering of the whole: ideas from different
    // chats have no link between them, and pushed each other so far apart that
    // nothing could be read on one screen. Stronger up and down, because the
    // window is wide and so are the nodes.
    .force('x', forceX(0).strength(0.05))
    .force('y', forceY(0).strength(0.12))
    .stop();

  // Run synchronously for a fixed number of ticks to settle the layout immediately
  simulation.tick(300);

  return simulationNodes.map(n => ({
    ...n.flowNode,
    position: {
      x: Math.round(n.x),
      y: Math.round(n.y)
    }
  }));
}
