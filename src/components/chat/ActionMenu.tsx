import React, { useState, useRef, useEffect } from 'react';
import { Plus, Paperclip, Globe, Check, PanelRight, FolderTree } from 'lucide-react';
import { cn } from '@/utils';
import { useToolStore } from '@/stores/toolStore';

/** Tools that have their own row above, so they are not listed twice. */
const SPECIAL_TOOLS = ['web_search'];

interface ActionMenuProps {
  sessionId: string;
  onAttach: () => void;
  selectedTools: string[];
  onToggleTool: (toolName: string) => void;
  direction?: 'up' | 'down';
}

export function ActionMenu({ sessionId, onAttach, selectedTools, onToggleTool, direction = 'up' }: ActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { tools, hasWorkspace, fetchTools } = useToolStore();

  // Rust decides which tools exist and which this chat can use, so the menu
  // asks rather than hard-coding a list that could drift from the backend.
  useEffect(() => {
    if (isOpen) void fetchTools(sessionId || null);
  }, [isOpen, sessionId, fetchTools]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);
  const webSearchSelected = selectedTools.includes('web_search');
  const canvasSelected = selectedTools.includes('canvas');

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center justify-center p-1.5 rounded-full text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 transition-colors"
        aria-label="Add actions"
        title="Add files or tools"
      >
        <Plus className="h-5 w-5" />
      </button>

      {isOpen && (
        <div 
          className={cn(
            "absolute left-0 z-50 w-64 bg-white border border-zinc-200 rounded-xl shadow-xl py-2 flex flex-col",
            direction === 'up' ? "bottom-full mb-2" : "top-full mt-2"
          )}
        >
          {/* Actions */}
          <button
            onClick={() => {
              setIsOpen(false);
              onAttach();
            }}
            className="w-full text-left px-4 py-2 text-sm hover:bg-zinc-50 flex items-center gap-3 transition-colors text-zinc-700 font-medium"
          >
            <Paperclip className="h-4 w-4 text-zinc-400" />
            Add files or photos
          </button>
          
          <div className="my-1.5 border-b border-zinc-100 mx-2"></div>
          
          <div className="px-4 py-1.5">
            <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Tools</span>
          </div>

          {/* Web search needs no project folder, so it always has a row. */}
          <button
            onClick={() => onToggleTool('web_search')}
            className="w-full text-left px-4 py-2 text-sm hover:bg-zinc-50 flex items-center gap-3 transition-colors text-zinc-700 font-medium group"
          >
            <Globe className="h-4 w-4 text-blue-500" />
            <span className="flex-1">Web search</span>
            {webSearchSelected && <Check className="h-4 w-4 text-blue-600" />}
          </button>

          {/*
            The file tools. They only appear once the project has a folder,
            because a tool the model cannot use should not be offered.
          */}
          {tools
            .filter((t) => !SPECIAL_TOOLS.includes(t.function.name))
            .map((t) => {
              const name = t.function.name;
              const selected = selectedTools.includes(name);
              return (
                <button
                  key={name}
                  onClick={() => onToggleTool(name)}
                  title={t.function.description}
                  className="w-full text-left px-4 py-2 text-sm hover:bg-zinc-50 flex items-center gap-3 transition-colors text-zinc-700 font-medium group"
                >
                  <FolderTree className="h-4 w-4 text-amber-500" />
                  <span className="flex-1 font-mono text-[13px]">{name}</span>
                  {selected && <Check className="h-4 w-4 text-amber-600" />}
                </button>
              );
            })}

          {!hasWorkspace && (
            <p className="px-4 py-2 text-xs text-zinc-400 leading-relaxed">
              Set a folder in Project Settings to let the model read your files.
            </p>
          )}

          <div className="my-1.5 border-b border-zinc-100 mx-2"></div>

          <button
            onClick={() => onToggleTool('canvas')}
            className="w-full text-left px-4 py-2 text-sm hover:bg-zinc-50 flex items-center gap-3 transition-colors text-zinc-700 font-medium group"
          >
            <PanelRight className="h-4 w-4 text-emerald-500" />
            <span className="flex-1">Artifacts & Canvas</span>
            {canvasSelected && <Check className="h-4 w-4 text-emerald-600" />}
          </button>
        </div>
      )}
    </div>
  );
}
