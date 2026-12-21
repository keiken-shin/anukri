import { useEffect, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { X, Download, Code2, Play, ChevronDown } from 'lucide-react';
import { useCanvasStore } from '@/stores/canvasStore';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** Model-written HTML runs on its own origin with no network (core/canvas.rs). */
function Preview({ html }: { html: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    invoke('canvas_show', { html }).then(() => {
      // A new path each time makes the frame load the new page.
      if (live) setSrc(convertFileSrc(String(Date.now()), 'canvas'));
    });
    return () => {
      live = false;
    };
  }, [html]);
  if (!src) return null;
  return (
    <iframe
      src={src}
      className="size-full border-none bg-white"
      title="Artifact preview"
      sandbox="allow-scripts allow-forms allow-modals"
    />
  );
}

export function CanvasPanel() {
  const { isOpen, activeArtifact, closeCanvas, versions, setVersion } = useCanvasStore();
  const [viewMode, setViewMode] = useState<'code' | 'preview'>('code');

  // If there's no active artifact or we are closed, render nothing or hidden
  if (!isOpen || !activeArtifact) return null;

  const isHtml = activeArtifact.type.toLowerCase() === 'html' || activeArtifact.type.toLowerCase() === 'react';

  // Force code view if it's not html/react
  const effectiveViewMode = isHtml ? viewMode : 'code';

  const handleDownload = () => {
    if (!activeArtifact) return;
    let mimeType = 'text/plain';
    let extension = 'txt';
    
    if (isHtml) {
      mimeType = 'text/html';
      extension = 'html';
    } else if (activeArtifact.type === 'typescript' || activeArtifact.type === 'ts') {
      mimeType = 'application/typescript';
      extension = 'ts';
    } else if (activeArtifact.type === 'javascript' || activeArtifact.type === 'js') {
      mimeType = 'application/javascript';
      extension = 'js';
    } else if (activeArtifact.type === 'markdown' || activeArtifact.type === 'md') {
      mimeType = 'text/markdown';
      extension = 'md';
    }

    const blob = new Blob([activeArtifact.content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeArtifact.title.replace(/\s+/g, '_').toLowerCase()}.${extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const artifactVersions = versions.filter(v => (v.identifier || v.type) === (activeArtifact.identifier || activeArtifact.type));
  const currentIndex = artifactVersions.findIndex(v => v.id === activeArtifact.id);
  const displayVersion = currentIndex >= 0 ? currentIndex + 1 : 1;
  const isLatest = currentIndex === artifactVersions.length - 1;

  return (
    <div className="flex h-full w-full animate-in flex-col border-l bg-card shadow-sm duration-300 slide-in-from-right-8">
      <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium" title={activeArtifact.title}>
            {activeArtifact.title}
          </div>
          {artifactVersions.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="-ml-2 h-6 gap-1 px-2 text-xs text-muted-foreground">
                  Version {displayVersion}
                  {isLatest && ' · Latest'}
                  <ChevronDown className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-40">
                <DropdownMenuRadioGroup value={activeArtifact.id} onValueChange={setVersion}>
                  {artifactVersions.map((v, i) => (
                    <DropdownMenuRadioItem key={v.id} value={v.id} className="text-xs">
                      Version {i + 1}
                      {i === artifactVersions.length - 1 && (
                        <span className="ml-auto text-[10px] text-muted-foreground">Latest</span>
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isHtml && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={viewMode}
              onValueChange={(v) => v && setViewMode(v as 'code' | 'preview')}
              aria-label="View"
            >
              <ToggleGroupItem value="code" className="gap-1.5 px-2.5 text-xs">
                <Code2 />
                Code
              </ToggleGroupItem>
              <ToggleGroupItem value="preview" className="gap-1.5 px-2.5 text-xs">
                <Play />
                Preview
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          <Button variant="ghost" size="icon-sm" onClick={handleDownload} aria-label="Download" title="Download">
            <Download />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={closeCanvas} aria-label="Close" title="Close">
            <X />
          </Button>
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        {effectiveViewMode === 'preview' && isHtml ? (
          <Preview html={activeArtifact.content} />
        ) : (
          // A plain scrolling box, not ScrollArea: that scrolls only up and
          // down, so the end of a long line of code was cut off for good.
          <div className="size-full overflow-auto">
            <pre className="m-4 w-max min-w-[calc(100%-2rem)] rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
              <code>{activeArtifact.content}</code>
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}