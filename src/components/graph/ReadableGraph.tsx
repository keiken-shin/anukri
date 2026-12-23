import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  useNodesInitialized,
  useViewport,
  type Edge,
  type Node,
  type ReactFlowProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { cn } from '@/utils';
import { namesThatFit } from '@/utils/labels';
import { FitView } from './FitView';

interface Names {
  /** How much larger the words are drawn, so they keep their size on the screen. */
  grow: number;
  /** The nodes there is room to name. Null before that is known. */
  named: Set<string> | null;
}

const NamesContext = createContext<Names>({ grow: 1, named: null });

/** How a node draws itself at this distance: with its name, or as a dot. */
export function useName(id: string) {
  const { grow, named } = useContext(NamesContext);
  return { grow, isNamed: named === null || named.has(id) };
}

/** Words are never smaller than this part of their size on the screen. */
const SMALLEST = 0.95;

function Distance({ nodes, edges, first, onChange }: { nodes: Node[]; edges: Edge[]; first?: Set<string>; onChange: (n: Names) => void }) {
  // In steps of a twelfth of a doubling, or every turn of the wheel would work it out again.
  const zoom = 2 ** (Math.round(Math.log2(useViewport().zoom) * 12) / 12);
  const ready = useNodesInitialized();

  const links = useMemo(() => {
    const n = new Map<string, number>();
    for (const e of edges) for (const id of [e.source, e.target]) n.set(id, (n.get(id) ?? 0) + 1);
    return n;
  }, [edges]);

  useEffect(() => {
    if (!ready) return;
    const grow = Math.max(1, SMALLEST / zoom);
    const boxes = nodes.map((n) => ({
      id: n.id,
      ...n.position,
      width: n.measured?.width ?? 150,
      height: n.measured?.height ?? 34,
      weight: (first?.has(n.id) || n.selected ? 1000 : 0) + (links.get(n.id) ?? 0) + Number(n.data.relevance ?? 0),
    }));
    onChange({ grow, named: grow === 1 ? null : namesThatFit(boxes, grow) });
  }, [nodes, links, first, zoom, ready, onChange]);
  return null;
}

/**
 * A graph whose words can be read at every distance (T8.15). Far away, only
 * the names with room are drawn, and the rest are dots until the pointer is on
 * them or you come closer.
 */
export function ReadableGraph({
  view,
  first,
  children,
  ...props
}: ReactFlowProps & {
  nodes: Node[];
  edges: Edge[];
  /** Changes when the graph should be brought on screen again. */
  view: string;
  /** These are named before all others. */
  first?: Set<string>;
}) {
  const [names, setNames] = useState<Names>({ grow: 1, named: null });
  return (
    <NamesContext.Provider value={names}>
      <ReactFlow
        deleteKeyCode={null}
        minZoom={0.05}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        {...props}
        style={{ '--grow': names.grow } as CSSProperties}
        className={cn('readable-graph', names.grow > 1.3 && 'is-far')}
      >
        <Background variant={BackgroundVariant.Dots} color="var(--border)" size={1} gap={18} />
        <FitView of={view} />
        <Distance nodes={props.nodes} edges={props.edges} first={first} onChange={setNames} />
        {children}
      </ReactFlow>
    </NamesContext.Provider>
  );
}
