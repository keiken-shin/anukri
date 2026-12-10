import React from 'react';
import { PipelineEditor } from '@/components/pipelines/PipelineEditor';

// Not routed: hidden by decision D8, deleted in task T6.3.
export function PipelinesPage() {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center border-b border-border px-4">
        <h1 className="font-semibold text-foreground">Visual Workflow Pipelines</h1>
      </header>
      <div className="flex-1 overflow-hidden">
        <PipelineEditor />
      </div>
    </div>
  );
}
