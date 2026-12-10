import React, { useState, useRef, useEffect } from 'react';
import { Paperclip, ArrowUp, Square, FileText, Image as ImageIcon, X, AlertCircle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { cn } from '@/utils';
import { ModelSelector } from './ModelSelector';
import { ActionMenu } from './ActionMenu';
import { AttachmentThumbnail } from './AttachmentThumbnail';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSessionStore } from '@/stores/sessionStore';
import { DOC_EXTS, IMAGE_EXTS, indexDocument } from '@/services/documents';
import type { ModelInfo, Attachment } from '@/types';

interface ChatInputProps {
  sessionId: string;
  onSend: (content: string, attachments?: string) => void;
  onStop?: () => void;
  isStreaming?: boolean;
  models: ModelInfo[];
  selectedModelId: string | null;
  onModelChange: (modelId: string) => void;
  modelsLoading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  dropdownDirection?: 'up' | 'down';
}

/** Measured on qwen3.8:27b in the Phase 0 gate. Rust corrects it per model; this is only for the warning. */
const CHARS_PER_TOKEN = 3.22;

export function ChatInput({
  sessionId,
  onSend,
  onStop,
  isStreaming,
  models,
  selectedModelId,
  onModelChange,
  modelsLoading,
  disabled,
  placeholder = 'Ask, think aloud, or paste a passage...',
  dropdownDirection = 'up',
}: ChatInputProps) {
  const { settings } = useSettingsStore();
  const { activeToolsBySession, toggleTool } = useSessionStore();
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  // Documents still being read, by attachment id: null while reading, the
  // reason when reading failed. Sending waits until this is empty.
  const [reading, setReading] = useState<Record<string, string | null>>({});
  const [attachError, setAttachError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const selectedTools = activeToolsBySession[sessionId] || [];

  const activeModelInfo = models.find(m => m.id === selectedModelId);
  // Default to true if capabilities are unknown, to be safe/permissive
  const supportsVision = activeModelInfo?.capabilities?.includes('vision') ?? true;
  const hasImageAttachments = attachments.some(a => a.type === 'image');
  const preventSubmit = hasImageAttachments && !supportsVision;

  // Only the new message is judged here. The history, files and memory are
  // fitted by the assembler in Rust, which trims old messages and drops whole
  // sections to fit. The one thing it cannot do is shrink the message being
  // sent, so that is what this warns about. The budget is the window minus the
  // quarter Rust keeps back for the answer.
  const maxContextTokens = Math.floor(
    (settings.ollama_num_ctx || activeModelInfo?.contextLength || 32768) * 0.75
  );
  const estimatedTokens = Math.ceil(value.length / CHARS_PER_TOKEN) + attachments.length * 1000;
  const contextRatio = estimatedTokens / maxContextTokens;
  const isContextWarning = contextRatio > 0.8;
  const isContextCritical = contextRatio > 1.0;
  
  const stillReading = Object.keys(reading).length > 0;
  const reallyPreventSubmit = preventSubmit || isContextCritical || stillReading;

  const handleSubmit = () => {
    const trimmed = value.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || reallyPreventSubmit) return;
    
    const attStr = attachments.length > 0 ? JSON.stringify(attachments) : undefined;
    onSend(trimmed, attStr);
    
    setValue('');
    setAttachments([]);
    setAttachError(null);
    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  /**
   * Store a file and, for a document, start reading it straight away, so a
   * long PDF is ready by the time the message is typed.
   */
  const addFile = async (bytes: Uint8Array, name: string, mimeIsImage = false) => {
    const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const isImage = IMAGE_EXTS.includes(ext) || mimeIsImage;
    if (!isImage && !DOC_EXTS.includes(ext)) {
      setAttachError(`"${name}" cannot be read. Attach PDF, Word, Excel, text or image files.`);
      return;
    }
    try {
      const objectId = await invoke<string>('store_object', { data: Array.from(bytes) });
      const att: Attachment = { id: crypto.randomUUID(), type: isImage ? 'image' : 'document', name, objectId };
      setAttachments((prev) => [...prev, att]);
      if (isImage) return;
      setReading((r) => ({ ...r, [att.id]: null }));
      indexDocument(objectId, name)
        .then(() => setReading(({ [att.id]: _, ...rest }) => rest))
        .catch((e) => setReading((r) => ({ ...r, [att.id]: e instanceof Error ? e.message : String(e) })));
    } catch (e) {
      setAttachError(`"${name}" could not be attached: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleAttach = async () => {
    const extensions = supportsVision ? [...DOC_EXTS, ...IMAGE_EXTS] : DOC_EXTS;
    const selected = await open({
      multiple: true,
      filters: [{ name: 'Documents and images', extensions }],
    });
    if (!selected) return;
    setAttachError(null);
    for (const filePath of Array.isArray(selected) ? selected : [selected]) {
      const name = filePath.split(/[\\/]/).pop() || filePath;
      try {
        await addFile(await readFile(filePath), name);
      } catch (e) {
        setAttachError(`"${name}" could not be opened: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };

  const removeAttachment = (id: string) => {
    const att = attachments.find((a) => a.id === id);
    // A removed document must not leave its text behind. Only unsent ones
    // are touched, so this is safe for any attachment.
    if (att?.type === 'document') {
      invoke('discard_attachment', { objectId: att.objectId }).catch((e) => console.error('Could not discard', e));
    } else if (att?.type === 'image') {
      invoke('delete_object', { id: att.objectId }).catch((e) => console.error('Could not discard', e));
    }
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setReading(({ [id]: _, ...rest }) => rest);
  };

  const processDomFiles = async (files: File[]) => {
    setAttachError(null);
    for (const file of files) {
      await addFile(new Uint8Array(await file.arrayBuffer()), file.name, file.type.startsWith('image/'));
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const files = Array.from(e.dataTransfer.files);
      await processDomFiles(files);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files && e.clipboardData.files.length > 0) {
      e.preventDefault();
      const files = Array.from(e.clipboardData.files);
      await processDomFiles(files);
      return;
    }

    const text = e.clipboardData.getData('text');
    if (text && text.length > 10000) {
      e.preventDefault();
      const blob = new Blob([text], { type: 'text/plain' });
      const file = new File([blob], 'pasted_text.txt', { type: 'text/plain' });
      await processDomFiles([file]);
      return;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  return (
    <div 
      className="w-full max-w-2xl mx-auto flex flex-col gap-2 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="absolute inset-0 z-50 rounded-xl border-2 border-dashed border-blue-400 bg-blue-50/90 flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-2 text-blue-600 bg-card/80 p-4 rounded-xl shadow-sm">
            <ArrowUp className="w-6 h-6" />
            <span className="font-medium text-sm">Drop files to attach</span>
          </div>
        </div>
      )}
      {isContextWarning && (
        <div className={cn(
          "px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2",
          isContextCritical ? "bg-red-50 text-red-600 border border-red-200" : "bg-amber-50 text-amber-700 border border-amber-200"
        )}>
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            {isContextCritical 
              ? `This message is too long for the model (about ${estimatedTokens.toLocaleString()} of ${maxContextTokens.toLocaleString()} tokens). Shorten it or remove attachments.`
              : `This message is long (about ${estimatedTokens.toLocaleString()} of ${maxContextTokens.toLocaleString()} tokens). Older messages may be left out to fit.`}
          </span>
        </div>
      )}
      <div className={cn(
        "border rounded-xl bg-card shadow-sm transition-all relative",
        isContextCritical ? "border-red-300 focus-within:border-red-400" : "border-zinc-200 focus-within:border-zinc-300 focus-within:shadow-md"
      )}>
        {/* Attachments Preview */}
        {attachments.length > 0 && (
          <div className="px-4 pt-3 flex flex-wrap gap-2">

            {attachments.map((att) => (
              <div 
                key={att.id} 
                className={cn(
                  "relative group/att inline-block transition-all",
                  preventSubmit && att.type === 'image' ? "after:absolute after:inset-0 after:border-2 after:border-red-500 after:rounded-xl after:pointer-events-none" : ""
                )}
              >
                <div className={cn("transition-all", preventSubmit && att.type === 'image' ? "grayscale opacity-50" : "")}>
                  <AttachmentThumbnail
                    attachment={att}
                    status={att.id in reading ? (reading[att.id] === null ? 'reading' : 'failed') : undefined}
                  />
                </div>

                {preventSubmit && att.type === 'image' && (
                  <div 
                    className="absolute -top-1.5 -left-1.5 p-[1px] bg-card rounded-full shadow-sm z-20 cursor-help"
                    title="The selected model does not support image attachments. Please remove images or switch to a vision model."
                  >
                    <AlertCircle className="h-4 w-4 text-red-500" />
                  </div>
                )}

                <button
                  onClick={() => removeAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="absolute -top-1 -right-1 p-0.5 rounded-full bg-zinc-800 text-white opacity-0 group-hover/att:opacity-100 focus-visible:opacity-100 transition-opacity shadow-sm z-20"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {Object.entries(reading).some(([, e]) => e) && (
          <div className="px-4 pt-2 text-xs text-red-600" role="alert">
            {Object.entries(reading)
              .filter(([, e]) => e)
              .map(([id, e]) => `${attachments.find((a) => a.id === id)?.name}: ${e}`)
              .join(' ')}{' '}
            Remove it to send.
          </div>
        )}
        {attachError && (
          <div className="px-4 pt-2 text-xs text-red-600" role="alert">{attachError}</div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
          rows={1}
          className="w-full px-4 pt-3.5 pb-2 text-sm text-zinc-800 placeholder:text-zinc-400 bg-transparent outline-none resize-none min-h-[44px] max-h-40"
        />

        {/* Bottom bar */}
        <div className="flex items-center justify-between px-3 pb-3">
          <div className="flex items-center gap-1">
            <ActionMenu
              sessionId={sessionId}
              onAttach={handleAttach}
              selectedTools={selectedTools}
              onToggleTool={(tool) => toggleTool(sessionId, tool)}
              direction={dropdownDirection}
            />

            {/* Model selector */}
            <ModelSelector
              models={models}
              selectedModelId={selectedModelId}
              onSelect={onModelChange}
              loading={modelsLoading}
              direction={dropdownDirection}
            />
          </div>

          {/* Send / Stop button */}
          <button
            onClick={isStreaming ? onStop : handleSubmit}
            disabled={(!value.trim() && attachments.length === 0 && !isStreaming) || (!isStreaming && reallyPreventSubmit)}
            className={cn(
              "flex items-center justify-center h-7 w-7 rounded-full transition-all",
              isStreaming
                ? "bg-primary text-primary-foreground hover:bg-primary/90"
                : (!value.trim() && attachments.length === 0) || reallyPreventSubmit
                  ? "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                  : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
            )}
            aria-label={isStreaming ? "Stop generation" : "Send message"}
          >
            {isStreaming ? <Square className="h-3 w-3 fill-current" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
