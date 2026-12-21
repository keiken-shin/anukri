import React, { useState, useRef, useEffect } from 'react';
import { ContextIndicator } from './ContextIndicator';
import { Paperclip, ArrowUp, Square, FileText, Image as ImageIcon, X, AlertCircle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { cn } from '@/utils';
import { ModelSelector } from './ModelSelector';
import { ActionMenu } from './ActionMenu';
import { AttachmentThumbnail } from './AttachmentThumbnail';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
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

  const activeModelInfo = models.find((m) => m.id === selectedModelId);
  // Default to true if capabilities are unknown, to be safe/permissive
  const supportsVision = activeModelInfo?.capabilities?.includes('vision') ?? true;
  const hasImageAttachments = attachments.some((a) => a.type === 'image');
  const preventSubmit = hasImageAttachments && !supportsVision;

  // Only the new message is judged here. The history, files and memory are
  // fitted by the assembler in Rust, which trims old messages and drops whole
  // sections to fit. The one thing it cannot do is shrink the message being
  // sent, so that is what this warns about. The budget is the window minus the
  // quarter Rust keeps back for the answer.
  const maxContextTokens = Math.floor((settings.ollama_num_ctx || activeModelInfo?.contextLength || 32768) * 0.75);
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

  const canSend = (value.trim() || attachments.length > 0) && !reallyPreventSubmit;
  const readErrors = Object.entries(reading).filter(([, e]) => e);

  return (
    <div
      className="relative mx-auto flex w-full max-w-2xl flex-col gap-2"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/90">
          <div className="flex flex-col items-center gap-2 text-primary">
            <Paperclip className="size-6" />
            <span className="text-sm font-medium">Drop files to attach</span>
          </div>
        </div>
      )}
      {isContextWarning && (
        <Alert variant={isContextCritical ? 'destructive' : 'default'} className="py-2 text-xs">
          <AlertCircle />
          <AlertDescription className="text-xs">
            {isContextCritical
              ? `This message is too long for the model (about ${estimatedTokens.toLocaleString()} of ${maxContextTokens.toLocaleString()} tokens). Shorten it or remove attachments.`
              : `This message is long (about ${estimatedTokens.toLocaleString()} of ${maxContextTokens.toLocaleString()} tokens). Older messages may be left out to fit.`}
          </AlertDescription>
        </Alert>
      )}
      <InputGroup
        className={cn(
          'h-auto rounded-xl bg-card shadow-xs transition-shadow has-[textarea:focus-visible]:shadow-md',
          isContextCritical && 'border-destructive',
        )}
      >
        {attachments.length > 0 && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-4 pt-3">
            {attachments.map((att) => {
              const blocked = preventSubmit && att.type === 'image';
              return (
                <div key={att.id} className="group/att relative inline-block">
                  <div className={cn(blocked && 'opacity-50 grayscale')}>
                    <AttachmentThumbnail
                      attachment={att}
                      status={att.id in reading ? (reading[att.id] === null ? 'reading' : 'failed') : undefined}
                    />
                  </div>
                  {blocked && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="absolute -top-1.5 -left-1.5 z-20 rounded-full bg-card">
                          <AlertCircle className="size-4 text-destructive" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        This model cannot read images. Remove it or choose a vision model.
                      </TooltipContent>
                    </Tooltip>
                  )}
                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Remove ${att.name}`}
                    className="absolute -top-1.5 -right-1.5 z-20 size-5 rounded-full border opacity-0 shadow-sm group-hover/att:opacity-100 focus-visible:opacity-100 [&_svg]:size-3"
                  >
                    <X />
                  </Button>
                </div>
              );
            })}
          </InputGroupAddon>
        )}
        {(readErrors.length > 0 || attachError) && (
          <InputGroupAddon align="block-start" className="px-4 pt-2">
            <p className="text-xs text-destructive" role="alert">
              {readErrors.map(([id, e]) => `${attachments.find((a) => a.id === id)?.name}: ${e}`).join(' ')}
              {readErrors.length > 0 && ' Remove it to send.'}
              {attachError}
            </p>
          </InputGroupAddon>
        )}

        <InputGroupTextarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
          rows={1}
          aria-label="Message"
          className="max-h-40 min-h-11 px-4 pt-3.5 pb-2 text-sm"
        />

        <InputGroupAddon align="block-end" className="justify-between px-3 pb-3">
          <div className="flex items-center gap-1">
            <ActionMenu
              sessionId={sessionId}
              onAttach={handleAttach}
              selectedTools={selectedTools}
              onToggleTool={(tool) => toggleTool(sessionId, tool)}
              direction={dropdownDirection}
            />
            <ModelSelector
              models={models}
              selectedModelId={selectedModelId}
              onSelect={onModelChange}
              loading={modelsLoading}
              direction={dropdownDirection}
            />
          </div>
          <div className="flex items-center gap-1">
            {/* How much room the model has left, beside the button that
                spends it (T7.9). */}
            <ContextIndicator sessionId={sessionId} />
            <InputGroupButton
              variant="default"
              size="icon-xs"
              onClick={isStreaming ? onStop : handleSubmit}
              disabled={!isStreaming && !canSend}
              className="rounded-full"
              aria-label={isStreaming ? 'Stop the answer' : 'Send message'}
            >
              {isStreaming ? <Square className="fill-current" /> : <ArrowUp />}
            </InputGroupButton>
          </div>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
