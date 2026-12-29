import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, Code2, Download, Eye, Maximize2, MessageSquareQuote, Minimize2, Pencil, Play, RotateCcw, X } from '@/components/icons';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { parseSources, withSourceList } from '@/components/chat/Citations';
import { ProofPanel } from '@/components/chat/ProofPanel';
import { SourceCheck, useSourceCheck } from '@/components/chat/SourceCheck';
import { SaveAsWordButton, saveDocumentAs, saveTextAs } from '@/components/chat/SaveAnswerMenu';
import { timeOf } from '@/components/chat/MessageBubbles';
import { useDraftStore, type Draft, type DraftVersion } from '@/stores/draftStore';
import { boxKey, useComposerStore } from '@/stores/composerStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { DiagramBody, DraftBody } from './DraftBody';
import { SaveDiagram, saveDiagram } from './SaveDiagram';
import { SidePanel } from '@/components/layout/SidePanel';
import { codeExtension, isDiagram, isPage, kindName, kindOf } from './kinds';
import { hold } from '@/utils/softly';

/** The chat on screen, if the page is one. */
function chatIdOf(pathname: string): string | null {
  return pathname.match(/^\/chat\/([^/]+)/)?.[1] ?? null;
}

/** Every version, newest first; picking one shows it. */
function VersionMenu({ versions, shown, onShow }: { versions: DraftVersion[]; shown: DraftVersion; onShow: (n: number) => void }) {
  const latest = versions[0]?.n ?? shown.n;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-7 gap-1 px-2 text-xs text-muted-foreground">
          Version {shown.n} of {latest}
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-80 overflow-y-auto">
        <DropdownMenuRadioGroup value={String(shown.n)} onValueChange={(v) => onShow(Number(v))}>
          {versions.map((v) => (
            <DropdownMenuRadioItem key={v.id} value={String(v.n)} className="items-start py-2">
              <span className="flex min-w-0 flex-col">
                <span className="flex gap-2 text-xs">
                  <span className="font-medium">Version {v.n}</span>
                  <span className="text-muted-foreground">
                    {timeOf(v.created_at)} · {v.made_by === 'you' ? 'You' : 'Model'}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">{v.change}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Text typed into a draft and not saved yet, by draft id: closing the panel
 *  or opening another page must not lose it (T7.11). */
const unsaved = new Map<string, string>();

/**
 * T7.10. A draft beside the page: the longer thing the model made, with every
 * version. One panel for every kind; what differs per kind is in `kinds.ts`.
 */
export function DraftPanel() {
  const open = useUiStore((s) => s.draft);
  const wide = useUiStore((s) => s.wide);
  const openDraft = useUiStore((s) => s.openDraft);
  const closeDraft = useUiStore((s) => s.closeDraft);
  const toggleWide = useUiStore((s) => s.toggleWide);
  const revision = useDraftStore((s) => (open ? s.revision[open.id] ?? 0 : 0));
  const { pathname } = useLocation();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [versions, setVersions] = useState<DraftVersion[]>([]);
  const [showChanges, setShowChanges] = useState(false);
  // A page opens as it looks; its code is one click away.
  const [preview, setPreview] = useState(true);
  // The text while it is edited by hand, else null.
  const [typing, setTyping] = useState<string | null>(null);
  // Words picked in the draft, to ask about (T7.12).
  const [picked, setPicked] = useState('');

  const id = open?.id;
  useEffect(() => {
    if (!id) return;
    let live = true;
    hold(Promise.all([invoke<Draft>('get_draft', { id }), invoke<DraftVersion[]>('get_draft_versions', { draftId: id })]))
      .then(([d, v]) => {
        if (!live) return;
        setDraft(d);
        setVersions(v);
      })
      // Deleted while open: there is nothing left to show.
      .catch(() => live && closeDraft());
    return () => {
      live = false;
    };
  }, [id, revision, closeDraft]);

  // Going from one chat to another closes a draft that is not part of the
  // new chat; left open, the next message there would bring it in unasked.
  // Not when a chat is first created (no id before), nor on the library.
  const chatId = chatIdOf(pathname);
  const lastChat = useRef(chatId);
  useEffect(() => {
    const before = lastChat.current;
    lastChat.current = chatId;
    if (!id || !chatId || !before || before === chatId) return;
    let live = true;
    invoke<Draft[]>('get_session_drafts', { sessionId: chatId })
      .then((ds) => live && !ds.some((d) => d.id === id) && closeDraft())
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [chatId, id, closeDraft]);

  // A new draft starts on its own text, not the last one's switches.
  useEffect(() => {
    setShowChanges(false);
    setPreview(true);
    setPicked('');
    setTyping((id && unsaved.get(id)) ?? null);
  }, [id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))) return;
      // With a source open under the draft, Esc closes that one first.
      if (e.key === 'Escape' && !e.defaultPrevented && !useUiStore.getState().proof) {
        e.preventDefault();
        closeDraft();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeDraft]);

  const ready = !!open && !!draft && draft.id === open.id && versions.length > 0;
  const shownVersion = ready ? versions.find((v) => v.n === open!.n) ?? versions[0] : null;

  // The person hands a draft on, so its numbers and quotations are looked up too.
  const isDocument = !!draft && kindOf(draft.kind).save === 'document';
  const check = useSourceCheck(isDocument ? shownVersion?.content ?? '' : '', shownVersion?.sources);
  // The same list each time, or every mark is drawn again and again.
  const sources = useMemo(() => (isDocument ? parseSources(shownVersion?.sources) : null), [isDocument, shownVersion?.sources]);

  const stopTyping = () => {
    if (id) unsaved.delete(id);
    setTyping(null);
  };
  const saveTyped = async () => {
    if (!draft || typing === null) return;
    try {
      await invoke('save_draft', { draftId: draft.id, content: typing, sessionId: chatId });
      stopTyping();
      useDraftStore.getState().bump(draft.id);
      openDraft({ id: draft.id });
    } catch (e) {
      toast.error('Could not save the draft', { description: String(e) });
    }
  };

  /** Put a diagram's mistake in the message box, for the model to correct. */
  const askToFix = (error: string) =>
    useComposerStore.getState().suggest(boxKey(chatId), `This diagram cannot be drawn. Please correct it. Mermaid says:\n\n${error}`, false);

  /** Put the picked words in the message box, so the next question is about them. */
  const askAbout = () => {
    const quote = picked.split('\n').map((l) => `> ${l}`).join('\n');
    useComposerStore.getState().suggest(boxKey(chatId), `About this part of the draft:\n${quote}\n\n`, false);
    window.getSelection()?.removeAllRanges();
    setPicked('');
  };

  // Save what is on screen, as the Save button would. Ctrl+S here, so the
  // chat's own Ctrl+S (the latest answer) steps aside while a draft is open.
  const save = () => {
    if (!draft || !shownVersion) return;
    if (typing !== null) return void saveTyped();
    if (kindOf(draft.kind).save === 'document') {
      saveDocumentAs(withSourceList(shownVersion.content, sources), draft.title, 'docx');
    } else if (isDiagram(draft)) {
      void saveDiagram(shownVersion.content, draft.title);
    } else {
      saveTextAs(shownVersion.content, draft.title, codeExtension(draft.language));
    }
  };
  useEffect(() => {
    if (!draft || !shownVersion) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // `save` reads only these three; the sources come with the version.
  }, [draft, shownVersion, typing]);

  if (!ready || !draft || !shownVersion) return null;

  const spec = kindOf(draft.kind);
  const Icon = spec.icon;
  const shown = shownVersion;
  const isLatest = shown.n === versions[0].n;
  const previous = versions.find((v) => v.n === shown.n - 1)?.content ?? null;
  const drawn = isDiagram(draft);
  // It has two faces: how it looks, and the text it is made of.
  const twoFaced = isPage(draft) || drawn;

  const goBack = async () => {
    try {
      await invoke('revert_draft', { draftId: draft.id, n: shown.n, sessionId: chatIdOf(pathname) });
      useDraftStore.getState().bump(draft.id);
      openDraft({ id: draft.id });
    } catch (e) {
      toast.error('Could not go back', { description: String(e) });
    }
  };

  return (
    <SidePanel name="draft" label="Draft" min={340} first="min(50%, 52rem)" fill={wide}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium" title={draft.title}>
          {draft.title}
        </h2>
        {typing !== null ? (
          <>
            <Button size="sm" variant="ghost" onClick={stopTyping}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveTyped} title="Save as a new version (Ctrl S)">
              Save version
            </Button>
          </>
        ) : (
          isLatest && (
            <Button size="icon-sm" variant="ghost" onClick={() => setTyping(shown.content)} aria-label="Edit" title="Edit this draft yourself">
              <Pencil />
            </Button>
          )
        )}
        {typing !== null ? null : spec.save === 'document' ? (
          <SaveAsWordButton markdown={withSourceList(shown.content, sources)} title={draft.title} />
        ) : drawn ? (
          <SaveDiagram source={shown.content} title={draft.title} />
        ) : (
          <Button variant="outline" size="sm" onClick={save} title="Save (Ctrl S)">
            <Download />
            Save as .{codeExtension(draft.language)}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={toggleWide}
          aria-label={wide ? 'Show beside the chat' : 'Fill the page'}
          title={wide ? 'Show beside the chat' : 'Fill the page'}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={closeDraft} aria-label="Close" title="Close (Esc)">
          <X />
        </Button>
      </div>

      <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1">
        <span className="text-xs text-muted-foreground">{kindName(draft)}</span>
        {typing !== null ? (
          <span className="text-xs text-muted-foreground">You are editing. Ctrl S saves a new version, and the old one stays.</span>
        ) : (
          <>
            <VersionMenu versions={versions} shown={shown} onShow={(n) => openDraft({ id: draft.id, n })} />
            <div className="flex items-center gap-2">
              <Switch id="draft-changes" checked={showChanges && previous !== null} disabled={previous === null} onCheckedChange={(on) => {
                setShowChanges(on);
                // The marks are in the code, so that is what to look at.
                if (on) setPreview(false);
              }} />
              <Label htmlFor="draft-changes" className="text-xs font-normal text-muted-foreground">
                Show what changed
              </Label>
            </div>
          </>
        )}
        {twoFaced && typing === null && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={preview ? 'preview' : 'code'}
            onValueChange={(v) => v && setPreview(v === 'preview')}
            aria-label="View"
            className="ml-auto"
          >
            <ToggleGroupItem value="preview" className="gap-1.5 px-2.5 text-xs">
              {drawn ? <Eye /> : <Play />}
              {drawn ? 'Picture' : 'Preview'}
            </ToggleGroupItem>
            <ToggleGroupItem value="code" className="gap-1.5 px-2.5 text-xs">
              <Code2 />
              {drawn ? 'Text' : 'Code'}
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>

      {!isLatest && (
        <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            You are looking at version {shown.n}: {shown.change}
          </span>
          <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={goBack}>
            <RotateCcw />
            Go back to this one
          </Button>
        </div>
      )}

      {typing !== null ? (
        <>
        <textarea
          autoFocus
          value={typing}
          onChange={(e) => {
            unsaved.set(draft.id, e.target.value);
            setTyping(e.target.value);
          }}
          spellCheck={spec.save === 'document'}
          aria-label="Draft text"
          className={cn(
            'min-h-0 flex-1 resize-none p-5 leading-relaxed outline-none',
            spec.save === 'document' ? 'bg-paper font-document text-[15px] text-paper-foreground' : 'bg-transparent font-mono text-xs',
            drawn && 'flex-[2] border-b',
          )}
        />
        {/* The picture follows the text while it is typed. */}
        {drawn && (
          <div className="flex min-h-0 flex-[3] flex-col">
            <DiagramBody source={typing} title={draft.title} wait={350} />
          </div>
        )}
        </>
      ) : (
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        onMouseUp={() => setPicked(chatId ? (window.getSelection()?.toString().trim() ?? '') : '')}
        onKeyUp={() => setPicked(chatId ? (window.getSelection()?.toString().trim() ?? '') : '')}
      >
        {picked && (
          <Button
            size="sm"
            // Keeps the words selected: a press would clear them, and take the
            // button away before the click arrives.
            onMouseDown={(e) => e.preventDefault()}
            onMouseUp={(e) => e.stopPropagation()}
            onClick={askAbout}
            className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 shadow-md">
            <MessageSquareQuote />
            Ask about this part
          </Button>
        )}
      <DraftBody
        kind={draft.kind}
        language={draft.language}
        content={shown.content}
        previous={previous}
        showChanges={showChanges}
        preview={preview}
        title={draft.title}
        id={shown.id}
        sources={sources}
        doubts={check?.doubts}
        onFix={chatId && isLatest ? askToFix : undefined}
      />
      <ProofPanel inDraft />
      <div className="max-h-32 shrink-0 overflow-auto border-t px-3 pb-2 empty:hidden">
        {/* A text that the person brought: they want to know what has no page. */}
        <SourceCheck check={check} whole={versions[versions.length - 1].made_by === 'you'} />
      </div>
      </div>
      )}
    </SidePanel>
  );
}
