import { useEffect } from 'react';
import { useNodesInitialized, useReactFlow } from '@xyflow/react';

/**
 * Put the whole graph on screen when it loads and when `of` changes (T9.42).
 *
 * React Flow's own `fitView` runs once, before our nodes are there, so the
 * graph opened on an empty corner. Goes inside `<ReactFlow>`.
 */
export function FitView({ of }: { of: string | number }) {
  const ready = useNodesInitialized();
  const { fitView } = useReactFlow();
  useEffect(() => {
    // No closer than full size: three ideas should not fill the screen. The
    // list of colors lies at the bottom, so the graph stays above it.
    if (ready) void fitView({ padding: { x: '6%', top: '6%', bottom: '64px' }, maxZoom: 1 });
  }, [ready, of, fitView]);
  return null;
}
