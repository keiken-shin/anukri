import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { NODE_CATEGORY_COLORS, categoryName } from '@/types';
import type { NodeCategory } from '@/types';
import { cn } from '@/utils';

// A type, not an interface: React Flow needs node data to be a plain record.
type GraphNodeData = {
  label: string;
  category: NodeCategory;
  color?: string;
  selected?: boolean;
  /** 0.0-1.0 - controls visual prominence. Low relevance nodes are de-emphasized. */
  relevance?: number;
  /**
   * Small text at the end of the node, in place of the category.
   *
   * The code map uses it for the number of definitions in the file. Its nodes
   * have no real category, and printing the same word on 154 of them said
   * nothing and took the space that a useful number now has.
   */
  badge?: string;
};

export type KnowledgeFlowNode = Node<GraphNodeData, 'knowledgeNode'>;

export const KnowledgeGraphNode = memo(function KnowledgeGraphNode({ data, selected, isConnectable }: NodeProps<KnowledgeFlowNode>) {
  const color = data.color || NODE_CATEGORY_COLORS[data.category] || '#5A67D8';
  const relevance = data.relevance ?? 0.5;

  // Visual encoding for relevance:
  // - High (≥0.7):  full opacity, slightly larger dot
  // - Mid (0.4-0.7): normal
  // - Low (<0.4):   reduced opacity, muted styling
  const isHighRelevance = relevance >= 0.7;
  const isLowRelevance = relevance < 0.35;

  return (
    <div
      className={cn(
        'group/idea relative flex items-center gap-2 px-3 py-2 rounded-full border text-xs font-medium cursor-default',
        'bg-card transition-shadow',
        selected
          ? 'border-ring shadow-md'
          : isHighRelevance
          ? 'border-foreground/25 shadow-sm hover:shadow-md'
          : 'border-border hover:border-foreground/25 hover:shadow-sm',
        isLowRelevance && 'opacity-50'
      )}
    >
      {/* Color dot - grows for high-relevance nodes */}
      <div
        className={cn(
          'rounded-full shrink-0 transition-all',
          isHighRelevance ? 'h-2.5 w-2.5' : 'h-2 w-2'
        )}
        style={{ backgroundColor: color }}
      />

      {/* Label */}
      <span className="text-foreground whitespace-nowrap max-w-[180px] truncate">
        {data.label}
      </span>

      {/* Category badge, or whatever the caller gave instead */}
      <span
        className="ml-0.5 text-[10px] font-normal text-muted-foreground tabular-nums"
      >
        {data.badge ?? categoryName(data.category)}
      </span>

      {/* Lines run from middle to middle, behind the nodes, so they are
          straight whichever side the other idea is on. */}
      <Handle id="middle" type="target" position={Position.Left} isConnectable={false} className="pointer-events-none top-1/2! left-1/2! opacity-0" />
      <Handle id="middle" type="source" position={Position.Right} isConnectable={false} className="pointer-events-none top-1/2! left-1/2! opacity-0" />
      {/* Drag from one edge to another node to link them. */}
      {isConnectable && (
        <>
          <Handle id="in" type="target" position={Position.Left} className="size-2! border-0! bg-muted-foreground! opacity-0 group-hover/idea:opacity-60" />
          <Handle id="out" type="source" position={Position.Right} className="size-2! border-0! bg-muted-foreground! opacity-0 group-hover/idea:opacity-60" />
        </>
      )}
    </div>
  );
});
