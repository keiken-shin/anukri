import React, { useState, useRef, useEffect } from 'react';
import { ContextIndicator } from './ContextIndicator';
import { Mic, Paperclip, ArrowUp, Square, Globe, X, AlertCircle } from '@/components/icons';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { cn } from '@/utils';
import { ModelSelector } from './ModelSelector';
import { ActionMenu } from './ActionMenu';
import { EDIT_TOOLS, FileAccess } from './FileAccess';
import { FileTile } from '@/components/files/FileTile';
import { sizeOf, videoPicture } from '@/services/files';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { useSettingsStore } from '@/stores/settingsStore';
import { useShallow } from 'zustand/react/shallow';
import { toolsOf, useSessionStore } from '@/stores/sessionStore';
import { boxKey, INCOGNITO, useBox, useComposerStore } from '@/stores/composerStore';
import { useProjectStore } from '@/stores/projectStore';
import { useProviderStore } from '@/stores/providerStore';
import { useUiStore } from '@/stores/uiStore';
import { DOC_EXTS, IMAGE_EXTS, RECORDING_EXTS, indexDocument, isRecording, readRecording } from '@/services/documents';
import { useVoiceStore } from '@/stores/voiceStore';
import { useDictationStore } from '@/stores/dictationStore';
import { DictatedWords, DictationBar } from './Dictation';
import type { ModelInfo, Attachment } from '@/types';

const LINK = /\bhttps?:\/\/\S+\.\S|\bwww\.\S+\.\S/i;

interface ChatInputProps {
  /** The chat, or '' when the first message makes it. */
  sessionId: string;
  /** The project, on a page that has one. */
  projectId?: string;
  incognito?: boolean;
  onSend: (content: string, attachments?: string) => void;
  onStop?: () => void;
  isStreaming?: boolean;
  models: ModelInfo[];
  selectedModelId: string | null;
  onModelChange: (modelId: string) => void;
  onReloadModels: () => void;
  modelsLoading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  dropdownDirection?: 'up' | 'down';
}

/** Measured on qwen3.8:27b in the Phase 0 gate. Rust corrects it per model; this is only for the warning. */
const CHARS_PER_TOKEN = 3.22;

export function ChatInput({
  sessionId,
  projectId,
  incognito,
  onSend,
  onStop,
  isStreaming,
  models,
  selectedModelId,
  onModelChange,
  onReloadModels,
  modelsLoading,
  disabled,
  placeholder = 'Ask, think aloud, or paste a passage...',
  dropdownDirection = 'up',
}: ChatInputProps) {
  const { settings } = useSettingsStore();
  const setTools = useSessionStore((s) => s.setTools);
  const key = incognito ? INCOGNITO : boxKey(sessionId, projectId);
  const { value, attachments, reading } = useBox(key);
  const update = useComposerStore((s) => s.update);
  const ask = useComposerStore((s) => s.ask);
  const [isDragging, setIsDragging] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const selectedTools = useSessionStore(useShallow((s) => toolsOf(s, key)));
  const webSearch = selectedTools.includes('web_search');
  const chatProject = useSessionStore((s) => s.sessions.find((x) => x.id === sessionId)?.project_id);
  const hasFolder = useProjectStore((s) => !!s.projects.find((p) => p.id === (projectId ?? chatProject))?.workspace_root?.trim());
  const modelsError = useProviderStore((s) => s.modelsError);
  const wantsKey = useProviderStore((s) => s.server.wantsKey);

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
  const maxContextTokens = Math.floor(Math.min(settings.ollama_num_ctx || 32768, activeModelInfo?.contextLength || Infinity) * 0.75);
  const estimatedTokens = Math.ceil(value.length / CHARS_PER_TOKEN) + attachments.length * 1000;
  const contextRatio = estimatedTokens / maxContextTokens;
  const isContextWarning = contextRatio > 0.8;
  const isContextCritical = contextRatio > 1.0;

  // A file that was just added is at the end of the row, so show the end.
  const fileRow = useRef<HTMLDivElement>(null);
  const filesBefore = useRef(0);
  useEffect(() => {
    if (attachments.length > filesBefore.current) fileRow.current?.scrollTo({ left: fileRow.current.scrollWidth, behavior: 'smooth' });
    filesBefore.current = attachments.length;
  }, [attachments.length]);
  const stillReading = Object.keys(reading).length > 0;
  // Without a model the message would leave the box and go nowhere.
  const reallyPreventSubmit = preventSubmit || isContextCritical || stillReading || !selectedModelId || !!modelsError;
  // Only time stands between this message and the model: a file is being read,
  // or the models are not listed yet. Enter then sends it when that is over,
  // where it used to do nothing (T9.69).
  const notYet =
    (stillReading || !selectedModelId) &&
    !(preventSubmit || isContextCritical || modelsError || Object.values(reading).some((e) => e !== null));
  const [sendWhenReady, setSendWhenReady] = useState(false);

  const handleSubmit = () => {
    const trimmed = value.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming) return;
    if (notYet) setSendWhenReady(!sendWhenReady);
    if (reallyPreventSubmit) return;

    const attStr = attachments.length > 0 ? JSON.stringify(attachments) : undefined;
    onSend(trimmed, attStr);

    useComposerStore.getState().clear(key);
    setAttachError(null);
    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  useEffect(() => {
    if (!sendWhenReady || notYet) return;
    setSendWhenReady(false);
    handleSubmit();
    // Runs when the wait is over, one way or the other.
  }, [sendWhenReady, notYet]);
  // Another chat, or other words: the person has to say it again.
  useEffect(() => setSendWhenReady(false), [key, value]);

  /** Marks a file as read, or says why not. It may be gone from the box by now. */
  const readDone = (id: string, error: string | null) =>
    update(key, ({ attachments: all, reading: { [id]: _, ...rest } }) => ({
      reading: error !== null && all.some((a) => a.id === id) ? { ...rest, [id]: error } : rest,
    }));

  /** Add a video or a recording: from its place on the disk, or dropped here. */
  const addRecording = async (name: string, from: string | File) => {
    const att: Attachment = { id: crypto.randomUUID(), type: 'document', name, objectId: crypto.randomUUID() };
    update(key, (b) => ({ attachments: [...b.attachments, att], reading: { ...b.reading, [att.id]: null } }));
    const inBox = () => useComposerStore.getState().boxes[key]?.attachments.some((a) => a.id === att.id);
    if (!(await useVoiceStore.getState().ensure(name))) {
      update(key, ({ attachments: all, reading: { [att.id]: _, ...rest } }) => ({
        attachments: all.filter((a) => a.id !== att.id),
        reading: rest,
      }));
      return;
    }
    if (!inBox()) return;
    readRecording(att.objectId, name, from, undefined, async () => {
      const picture = await videoPicture(att.objectId, name, typeof from === 'string' ? from : null);
      if (picture) update(key, (b) => ({ attachments: b.attachments.map((a) => (a.id === att.id ? { ...a, picture } : a)) }));
    })
      .then(() => readDone(att.id, null))
      .catch((e) => readDone(att.id, e instanceof Error ? e.message : String(e)));
  };

  /**
   * Store a file and, for a document, start reading it straight away, so a
   * long PDF is ready by the time the message is typed.
   */
  const addFile = async (bytes: Uint8Array, name: string, mimeIsImage = false) => {
    const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const isImage = IMAGE_EXTS.includes(ext) || mimeIsImage;
    if (!isImage && !DOC_EXTS.includes(ext)) {
      setAttachError(`"${name}" cannot be read. Attach PDF, Word, Excel, text or image files, videos or recordings.`);
      return;
    }
    try {
      const objectId = await invoke<string>('store_object', { data: Array.from(bytes) });
      const att: Attachment = { id: crypto.randomUUID(), type: isImage ? 'image' : 'document', name, objectId, ...(isImage && (await sizeOf(bytes))) };
      update(key, (b) => ({
        attachments: [...b.attachments, att],
        reading: isImage ? b.reading : { ...b.reading, [att.id]: null },
      }));
      if (isImage) return;
      indexDocument(objectId, name)
        .then(() => readDone(att.id, null))
        .catch((e) => readDone(att.id, e instanceof Error ? e.message : String(e)));
    } catch (e) {
      setAttachError(`"${name}" could not be attached: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleAttach = async () => {
    const extensions = [...DOC_EXTS, ...RECORDING_EXTS, ...(supportsVision ? IMAGE_EXTS : [])];
    const selected = await open({
      multiple: true,
      filters: [{ name: 'Documents, images and videos', extensions }],
    });
    if (!selected) return;
    setAttachError(null);
    for (const filePath of Array.isArray(selected) ? selected : [selected]) {
      const name = filePath.split(/[\\/]/).pop() || filePath;
      if (isRecording(name)) {
        void addRecording(name, filePath);
        continue;
      }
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
    update(key, ({ attachments: all, reading: { [id]: _, ...rest } }) => ({
      attachments: all.filter((a) => a.id !== id),
      reading: rest,
    }));
  };

  const processDomFiles = async (files: File[]) => {
    setAttachError(null);
    for (const file of files) {
      if (isRecording(file.name)) {
        void addRecording(file.name, file);
        continue;
      }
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

  // Talk instead of type (T8.20). The words land where the cursor is, and are
  // yours to change before you send them.
  const dictating = useDictationStore((s) => s.key === key);
  const dictationError = useDictationStore((s) => (s.error?.key === key ? s.error.text : null));
  const boxOnScreen = useRef(key);
  boxOnScreen.current = key;
  const endDictation = async () => {
    const end = await useDictationStore.getState().finish(() => (boxOnScreen.current === key ? (textareaRef.current?.selectionStart ?? null) : null));
    if (end === null || boxOnScreen.current !== key) return;
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(end, end);
    });
  };
  const talk = useRef(() => {});
  talk.current = () => void (dictating ? endDictation() : useDictationStore.getState().start(key));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        // Not from behind an open window.
        if (!document.querySelector('[role=dialog][data-state=open]')) talk.current();
      } else if (e.key === 'Escape' && useDictationStore.getState().key !== null) {
        e.preventDefault();
        void useDictationStore.getState().cancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Leaving this chat closes the microphone. What you said still lands here.
  useEffect(
    () => () => {
      const s = useDictationStore.getState();
      if (s.key !== key) return;
      void (s.state === 'starting' ? s.cancel() : s.finish(() => null));
    },
    [key],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (dictating) void endDictation();
      else handleSubmit();
    }
  };

  // Opening a chat puts the cursor in its box, and so does Ctrl N (T9.48).
  useEffect(() => {
    textareaRef.current?.focus();
  }, [key]);
  useEffect(() => {
    if (!ask) return;
    useComposerStore.setState({ ask: null });
    const el = textareaRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    if (ask.attach) void handleAttach();
    // `ask` is cleared as soon as it is read, so this runs once for each.
  }, [ask]);

  const canSend = (value.trim() || attachments.length > 0) && (!reallyPreventSubmit || notYet);
  const readErrors = Object.entries(reading).filter(([, e]) => e);
  /** Nothing else is in the box: in a low page all of it is one row. */
  const oneRow = attachments.length === 0 && !dictating && !sendWhenReady && !dictationError && !attachError && readErrors.length === 0 && (webSearch || !LINK.test(value));

  return (
    <div
      className="soft-box @container relative flex w-full flex-col gap-2"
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
      {modelsError && (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span>
              {wantsKey
                ? 'Your model server asks for a key. Set it in Settings, under Models. What you typed stays here.'
                : 'Anukri cannot reach the program that runs your models, such as Ollama or LM Studio. Start it, then select Try again. What you typed stays here.'}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="outline" onClick={onReloadModels} disabled={modelsLoading}>
                {modelsLoading ? 'Trying...' : 'Try again'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => useUiStore.getState().openSettings('models')}>
                {wantsKey ? 'Set the key' : 'Change the address'}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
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
          'h-auto rounded-xl bg-card shadow-xs transition-shadow has-[textarea:focus-visible]:shadow-md has-[[data-slot=input-group-control]:focus-visible]:ring-0',
          incognito && 'border-dashed',
          isContextCritical && 'border-destructive',
          oneRow && 'group-data-low/page:flex-row!',
        )}
      >
        {attachments.length > 0 && (
          <InputGroupAddon align="block-start" className="px-4 pt-3">
            {/* One line, so the box keeps its height. The padding leaves room for the
                remove buttons and the focus ring, which a scrolling row cuts off. */}
            <div
              ref={fileRow}
              onWheel={(e) => {
                e.currentTarget.scrollLeft += e.deltaY;
              }}
              className="-m-2 fade-sides flex min-w-0 flex-1 gap-2 p-2"
            >
              {attachments.map((att) => {
                const blocked = preventSubmit && att.type === 'image';
                return (
                  <div key={att.id} className="group/att relative shrink-0">
                    <div className={cn(blocked && 'opacity-50 grayscale')}>
                      <FileTile
                        file={att}
                        group={attachments.filter((a) => a.type === 'image')}
                        room="box"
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
            </div>
          </InputGroupAddon>
        )}
        {(readErrors.length > 0 || attachError || dictationError) && (
          <InputGroupAddon align="block-start" className="px-4 pt-2">
            <p className="text-xs text-destructive" role="alert">
              {readErrors.map(([id, e]) => `${attachments.find((a) => a.id === id)?.name}: ${e}`).join(' ')}
              {readErrors.length > 0 && ' Remove it to send.'}
              {attachError}
              {dictationError}
            </p>
          </InputGroupAddon>
        )}

        {sendWhenReady && (
          <InputGroupAddon align="block-start" className="px-4 pt-2 text-xs font-normal">
            <span role="status">
              {stillReading ? 'Anukri sends this as soon as the file is read.' : 'Anukri sends this as soon as the model is ready.'}
            </span>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={textareaRef}
          value={value}
          onChange={(e) => {
            if (dictationError) useDictationStore.getState().clearError();
            update(key, () => ({ value: e.target.value }));
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={dictating ? '' : placeholder}
          disabled={disabled}
          rows={1}
          aria-label="Message"
          className={cn('field-sizing-content max-h-40 min-h-11 px-4 pt-3.5 pb-2 text-sm', oneRow && 'group-data-low/page:w-auto group-data-low/page:mask-r-from-[calc(100%-1.5rem)] group-data-low/page:placeholder:whitespace-nowrap group-data-low/page:min-w-0 group-data-low/page:flex-1 group-data-low/page:pt-3 group-data-low/page:pr-1')}
        />

        {!webSearch && LINK.test(value) && (
          <InputGroupAddon align="block-end" className="gap-2 px-4 pt-0 pb-1 text-xs font-normal">
            <span role="status">Anukri cannot open this link while the web is off.</span>
            <button
              type="button"
              className="cursor-pointer font-medium text-foreground hover:underline"
              onClick={() => void setTools(key, ['web_search'], true)}
            >
              Turn it on
            </button>
          </InputGroupAddon>
        )}
        {dictating && (
          <InputGroupAddon align="block-end" className="flex-col items-stretch gap-2 px-3 pb-3">
            <DictatedWords />
            <DictationBar onDone={() => void endDictation()} />
          </InputGroupAddon>
        )}
        <InputGroupAddon align="block-end" className={cn('justify-between px-3 pb-3', dictating && 'hidden', oneRow && 'group-data-low/page:w-auto group-data-low/page:gap-2 group-data-low/page:py-1.5 group-data-low/page:pr-2 group-data-low/page:pl-0')}>
          <div className="flex min-w-0 items-center gap-1">
            <ActionMenu
              sessionId={sessionId}
              onAttach={handleAttach}
              webSearch={webSearch}
              onWebSearch={(on) => void setTools(key, ['web_search'], on)}
              direction={dropdownDirection}
            />
            {/* On screen while it is on: it is the one thing that leaves this
                computer, so it must not be forgotten in a menu. */}
            {webSearch && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs font-normal text-primary"
                onClick={() => void setTools(key, ['web_search'], false)}
                title="Anukri can search the web and open links. Click to turn it off."
                aria-label="Turn the web off"
              >
                <Globe className="size-3.5" />
                <span className="@max-md:hidden">Web</span>
              </Button>
            )}
            {hasFolder && (
              <FileAccess
                sessionId={sessionId}
                projectId={projectId}
                canEdit={EDIT_TOOLS.some((t) => selectedTools.includes(t))}
                onChange={(on) => void setTools(key, EDIT_TOOLS, on)}
                direction={dropdownDirection}
              />
            )}
            <ModelSelector
              models={models}
              selectedModelId={selectedModelId}
              onSelect={onModelChange}
              loading={modelsLoading}
              direction={dropdownDirection}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {/* How much room the model has left, beside the button that
                spends it (T7.9). */}
            <ContextIndicator sessionId={sessionId} />
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              onClick={() => talk.current()}
              disabled={disabled}
              title="Say it, and Anukri writes it here (Ctrl M)"
              aria-label="Say it instead of typing"
            >
              <Mic />
            </Button>
            <InputGroupButton
              variant="default"
              size="icon-xs"
              onClick={isStreaming ? onStop : handleSubmit}
              disabled={!isStreaming && !canSend}
              className="rounded-full"
              aria-label={isStreaming ? 'Stop the answer' : sendWhenReady ? 'Do not send it yet' : 'Send message'}
            >
              {isStreaming ? <Square className="fill-current" /> : sendWhenReady ? <Spinner /> : <ArrowUp />}
            </InputGroupButton>
          </div>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
