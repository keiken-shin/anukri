import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, Code2, Download, Eye, MessageSquareQuote, Pencil, Play, RotateCcw } from '@/components/icons';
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
import { PassageUnder, useClaimOnPage } from '@/components/chat/Passage';
import { SourceCheck, useSourceCheck } from '@/components/chat/SourceCheck';
import { saveDocumentAs, saveTextAs, ShareDraft } from '@/components/chat/SaveAnswerMenu';
import { timeOf } from '@/components/chat/MessageBubbles';
import { useDraftStore, type Draft, type DraftVersion } from '@/stores/draftStore';
import { boxKey, INCOGNITO, useComposerStore } from '@/stores/composerStore';
import type { Tab } from '@/stores/tabs';
import { isChat, useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { DiagramBody, DraftBody } from './DraftBody';
import { SaveDiagram, saveDiagram } from './SaveDiagram';
import { TabBar } from '@/components/tabs/parts';
import { useThings } from '@/services/things';
import { codeExtension, isDiagram, isPage, kindOf } from './kinds';
import { hold } from '@/utils/softly';

/** Every version, newest first; picking one shows it. */
function VersionMenu({ versions, shown, onShow }: { versions: DraftVersion[]; shown: DraftVersion; onShow: (n: number) => void }) {
  const latest = versions[0]?.n ?? shown.n;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-7 shrink-0 gap-1 px-2 text-xs font-normal text-muted-foreground">
          Version {shown.n}
          <span className="@max-md/bar:hidden">of {latest}</span>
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

/**
 * T7.10. A draft in a tab: the longer thing the model made, with every
 * version. One view for every kind; what differs per kind is in `kinds.ts`.
 */
export function DraftView({ tab }: { tab: Extract<Tab, { kind: 'draft' }> }) {
  const { draft: open, proof } = tab;
  const { openDraft, forgetDraft } = useUiStore.getState();
  const id = open.id;
  const revision = useDraftStore((s) => s.revision[id] ?? 0);
  /** The chat beside it, if the page is one. */
  const chatId = useThings((s) => s.chat);
  const inChat = useUiStore((s) => isChat(s.place));
  const box = useThings((s) => (s.incognito ? INCOGNITO : s.chat));
  useClaimOnPage(proof);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [versions, setVersions] = useState<DraftVersion[]>([]);
  const [showChanges, setShowChanges] = useState(false);
  // A page opens as it looks; its code is one click away.
  const [preview, setPreview] = useState(true);
  // The text while it is edited by hand, else null.
  const [typing, setTyping] = useState<string | null>(null);
  // Words picked in the draft, to ask about (T7.12).
  const [picked, setPicked] = useState('');

  useEffect(() => {
    let live = true;
    hold(Promise.all([invoke<Draft>('get_draft', { id }), invoke<DraftVersion[]>('get_draft_versions', { draftId: id })]))
      .then(([d, v]) => {
        if (!live) return;
        setDraft(d);
        setVersions(v);
      })
      // Deleted while open: there is nothing left to show.
      .catch(() => live && forgetDraft(id));
    return () => {
      live = false;
    };
  }, [id, revision, forgetDraft]);

  // Text that was typed here and not saved is still there.
  useEffect(() => {
    setTyping(useDraftStore.getState().unsaved[id] ?? null);
  }, [id]);

  const ready = !!draft && versions.length > 0;
  const shownVersion = ready ? versions.find((v) => v.n === open.n) ?? versions[0] : null;

  // The person hands a draft on, so its numbers and quotations are looked up too.
  const isDocument = !!draft && kindOf(draft.kind).save === 'document';
  const check = useSourceCheck(isDocument ? shownVersion?.content ?? '' : '', shownVersion?.sources);
  // The same list each time, or every mark is drawn again and again.
  const sources = useMemo(() => (isDocument ? parseSources(shownVersion?.sources) : null), [isDocument, shownVersion?.sources]);

  const stopTyping = () => {
    useDraftStore.getState().type(id, null);
    setTyping(null);
  };
  const saveTyped = async () => {
    if (!draft || typing === null) return;
    try {
      await invoke('save_draft', { draftId: draft.id, content: typing, sessionId: inChat ? (chatId ?? null) : null });
      stopTyping();
      useDraftStore.getState().bump(draft.id);
      openDraft({ id: draft.id });
    } catch (e) {
      toast.error('Could not save the draft', { description: String(e) });
    }
  };

  /** Put a diagram's mistake in the message box, for the model to correct. */
  const askToFix = (error: string) =>
    useComposerStore.getState().suggest(boxKey(box), `This diagram cannot be drawn. Please correct it. Mermaid says:\n\n${error}`, false);

  /** Put the picked words in the message box, so the next question is about them. */
  const askAbout = () => {
    const quote = picked.split('\n').map((l) => `> ${l}`).join('\n');
    useComposerStore.getState().suggest(boxKey(box), `About this part of the draft:\n${quote}\n\n`, false);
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
  const shown = shownVersion;
  const isLatest = shown.n === versions[0].n;
  const previous = versions.find((v) => v.n === shown.n - 1)?.content ?? null;
  const drawn = isDiagram(draft);
  // It has two faces: how it looks, and the text it is made of.
  const twoFaced = isPage(draft) || drawn;

  const goBack = async () => {
    try {
      await invoke('revert_draft', { draftId: draft.id, n: shown.n, sessionId: inChat ? (chatId ?? null) : null });
      useDraftStore.getState().bump(draft.id);
      openDraft({ id: draft.id });
    } catch (e) {
      toast.error('Could not go back', { description: String(e) });
    }
  };

  return (
    <>
      <TabBar>
        {typing !== null ? (
          <>
            <span className="min-w-0 truncate" title="Ctrl S saves a new version, and the old one stays.">
              You are editing<span className="@max-md/bar:hidden">. Ctrl S saves a new version, and the old one stays.</span>
            </span>
            <Button size="sm" variant="ghost" className="ml-auto h-7.5" onClick={stopTyping}>
              Cancel
            </Button>
            <Button size="sm" className="h-7.5" onClick={saveTyped} title="Save as a new version (Ctrl S)">
              Save version
            </Button>
          </>
        ) : (
          <>
            <VersionMenu versions={versions} shown={shown} onShow={(n) => openDraft({ id, n })} />
            {versions.length > 1 && (
              <span className="flex shrink-0 items-center gap-2">
                <Switch
                  id={`${tab.id}-changes`}
                  checked={showChanges && previous !== null}
                  disabled={previous === null}
                  onCheckedChange={(on) => {
                    setShowChanges(on);
                    // The marks are in the code, so that is what to look at.
                    if (on) setPreview(false);
                  }}
                  aria-label="Show what changed"
                />
                <Label htmlFor={`${tab.id}-changes`} className="text-xs font-normal text-muted-foreground">
                  <span className="@max-md/bar:hidden">Show what changed</span>
                  <span className="@md/bar:hidden">Changes</span>
                </Label>
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {twoFaced && (
                <ToggleGroup type="single" variant="outline" size="sm" value={preview ? 'preview' : 'code'} onValueChange={(v) => v && setPreview(v === 'preview')} aria-label="View">
                  <ToggleGroupItem value="preview" className="h-7 gap-1.5 px-2 text-xs" title={drawn ? 'Picture' : 'Preview'}>
                    {drawn ? <Eye /> : <Play />}
                    <span className="@max-lg/bar:hidden">{drawn ? 'Picture' : 'Preview'}</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="code" className="h-7 gap-1.5 px-2 text-xs" title={drawn ? 'Text' : 'Code'}>
                    <Code2 />
                    <span className="@max-lg/bar:hidden">{drawn ? 'Text' : 'Code'}</span>
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
              {isLatest && (
                <Button size="icon-sm" variant="ghost" className="size-7" onClick={() => setTyping(shown.content)} aria-label="Edit" title="Edit this draft yourself">
                  <Pencil />
                </Button>
              )}
              {spec.save === 'document' ? (
                <ShareDraft markdown={withSourceList(shown.content, sources)} title={draft.title} version={shown.n} />
              ) : drawn ? (
                <SaveDiagram source={shown.content} title={draft.title} />
              ) : (
                <Button variant="outline" size="sm" className="h-7.5" onClick={save} title={`Save as .${codeExtension(draft.language)} (Ctrl S)`}>
                  <Download />
                  <span className="@max-lg/bar:hidden">Save as</span>.{codeExtension(draft.language)}
                </Button>
              )}
            </span>
          </>
        )}
      </TabBar>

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
            useDraftStore.getState().type(id, e.target.value);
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
        onMouseUp={() => setPicked(inChat ? (window.getSelection()?.toString().trim() ?? '') : '')}
        onKeyUp={() => setPicked(inChat ? (window.getSelection()?.toString().trim() ?? '') : '')}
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
        onFix={inChat && isLatest ? askToFix : undefined}
      />
      {proof && <PassageUnder proof={proof} />}
      <div className="max-h-32 shrink-0 overflow-auto border-t px-3 pb-2 empty:hidden">
        {/* A text that the person brought: they want to know what has no page. */}
        <SourceCheck check={check} whole={versions[versions.length - 1].made_by === 'you'} />
      </div>
      </div>
      )}
    </>
  );
}
