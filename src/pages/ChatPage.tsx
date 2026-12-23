import { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { useConfirmStore } from '@/stores/confirmStore';
import { useUiStore } from '@/stores/uiStore';
import { Pencil, Trash2, WorkspaceIcon, ArrowDown, ChevronDown, ListPlus } from '@/components/icons';

import { ChatInput } from '@/components/chat/ChatInput';
import { UserMessage } from '@/components/chat/MessageBubbles';
import { AssistantMessageGroup } from '@/components/chat/AssistantMessageGroup';
import { COLUMN, SCROLL } from '@/components/common/Page';
import { toolsOf, useSessionStore } from '@/stores/sessionStore';
import { boxKey, useComposerStore } from '@/stores/composerStore';
import { useMessageStore } from '@/stores/messageStore';
import { startRun } from '@/services/runs';
import { buildHistory } from '@/services/history';
import { helperModel } from '@/services/helperModel';
import { useRunStore } from '@/stores/runStore';
import { PermissionPrompt } from '@/components/chat/PermissionPrompt';
import { ChangesReview } from '@/components/chat/ChangesReview';
import { RunDetails, type RunRow } from '@/components/chat/RunDetails';
import { TaskList } from '@/components/chat/TaskList';
import { SaveAsWordButton, onlyCode, saveDocumentAs, saveTextAs, suggestTitle } from '@/components/chat/SaveAnswerMenu';
import { parseSources, withSourceList } from '@/components/chat/Citations';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProjectStore } from '@/stores/projectStore';
import { refreshSiblingSummaries, nameSession } from '@/services/sessionContext';
import { useModels } from '@/hooks/useModels';
import type { Message, ChatMessage } from '@/types';
import { autoTitle, cn, parseThinking } from '@/utils';
import { ROOT, threadOf } from '@/utils/thread';

import { providerRegistry } from '@/providers/registry';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** `attach`: the prompt is about a file, so the file window opens with it. */
const PROMPT_SUGGESTIONS = [
  { label: 'Summarize the key decisions in a document', text: 'Summarize the key decisions in the attached document.', attach: true },
  { label: 'Draft a technical design document from my notes', text: 'Draft a technical design document from these notes:\n', attach: false },
  { label: 'Compare two versions of a specification', text: 'Compare the two attached versions of the specification and list the changes.', attach: true },
  { label: 'Explain an error log in plain words', text: 'Explain this error log in plain words:\n', attach: false },
];

function ChatWelcome({ onSuggestion }: { onSuggestion: (text: string, attach: boolean) => void }) {
  return (
    <div className={cn(COLUMN, 'flex flex-1 flex-col justify-center py-12')}>
      <h1 className="page-title mb-3">Let&apos;s get started.</h1>
      <p className="text-[15px] text-muted-foreground leading-relaxed mb-10 max-w-lg">
        A private place for reading and writing with language models. Ask questions about long documents, then write new ones from them. Your chats and documents are stored on this computer.
      </p>

      <div>
        <h2 className="section-label mb-3">Begin with</h2>
        <ItemGroup className="gap-2">
          {PROMPT_SUGGESTIONS.map((s) => (
            <Item key={s.label} asChild variant="outline" size="sm" className="bg-card hover:bg-accent">
              <button type="button" onClick={() => onSuggestion(s.text, s.attach)}>
                <ItemContent>
                  <ItemTitle className="font-normal text-foreground/80">{s.label}</ItemTitle>
                </ItemContent>
              </button>
            </Item>
          ))}
        </ItemGroup>
      </div>
    </div>
  );
}

const EMPTY_MESSAGES: any[] = [];

export function ChatPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  const { sessions, createSession, updateSession, deleteSession } = useSessionStore();
  const { messagesBySession, activeVariantIds, setActiveVariant, streamingContent, isStreaming, streamingSessionId, fetchMessages, addMessage, setIsStreaming, setStreamingSessionId, stopStreaming } = useMessageStore();
  const { providers, activeModelId, setActiveModel } = useProviderStore();
  // Subscribed, not read through getState: this has to re-render the moment
  // the run stops to ask, and again the moment it is answered.
  const activeRun = useRunStore((s) => (sessionId ? s.runForSession(sessionId) : undefined));
  const pendingPermission = activeRun?.pending ?? null;
  const activeRunId = activeRun?.runId ?? null;
  const activity = activeRun?.activity ?? 'Starting';
  const { settings } = useSettingsStore();
  const { projects } = useProjectStore();
  const { models, modelsLoading, reload: reloadModels } = useModels();

  // The answers a question already had when "Answer again" started. Only these
  // leave the page while the new one is written.
  const [oldAnswers, setOldAnswers] = useState<string[]>([]);

  // Every run of this session, in one call, so each answer can say what its
  // run did without a lookup of its own. Re-read when a run stops, because
  // that is when its step count and status become final.
  const [runRows, setRunRows] = useState<RunRow[]>([]);
  const [runsRead, setRunsRead] = useState(0);
  // What the app kept from an answer is known a little after the answer.
  const learned = useRunStore((s) => s.learned);
  const runStatus = activeRun?.status;
  useEffect(() => {
    if (!sessionId) {
      setRunRows([]);
      return;
    }
    let live = true;
    invoke<RunRow[]>('get_session_runs', { sessionId })
      .then((rows) => {
        if (live) setRunRows(rows);
      })
      .catch(() => {
        if (live) setRunRows([]);
      });
    return () => {
      live = false;
    };
  }, [sessionId, runStatus, runsRead, learned]);

  // Runs whose changes still wait for an answer, asked from Rust so they are
  // offered again after a restart. A run that is still going is not in it:
  // half a change is not something to apply.
  const [toReview, setToReview] = useState<string[]>([]);
  useEffect(() => {
    setToReview([]);
    if (!sessionId || runStatus === 'running') return;
    let live = true;
    invoke<string[]>('pending_changes', { sessionId })
      .then((ids) => live && setToReview(ids))
      .catch((e) => console.error('Could not look for waiting changes:', e));
    return () => {
      live = false;
    };
  }, [sessionId, runStatus]);

  const runById = useMemo(() => new Map(runRows.map((r) => [r.id, r])), [runRows]);

  // The small jobs after an answer: name the chat (T5.5), and summarize the
  // workspace's other chats for the next question. After, not before: they need
  // the same model server, and nobody should wait for them.
  const namedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!sessionId || runStatus !== 'done') return;
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    const modelId = helperModel();
    if (!defaultProvider || !modelId) return;
    const provider = providerRegistry.createOllama(defaultProvider.id, settings.ollama_host || defaultProvider.endpoint);

    const msgs = messagesBySession[sessionId] ?? [];
    const asked = msgs.filter((m) => m.role === 'user');
    const answer = [...msgs].reverse().find((m) => m.role === 'assistant' && parseThinking(m.content).content.trim());
    const session = useSessionStore.getState().sessions.find((x) => x.id === sessionId);
    // Only a chat that still has the name we gave it, so a name the person
    // chose is never replaced.
    if (answer && asked.length === 1 && session?.title === autoTitle(asked[0].content) && !namedRef.current.has(sessionId)) {
      namedRef.current.add(sessionId);
      nameSession([asked[0], answer].map((m) => ({ role: m.role, content: m.content }) as ChatMessage), provider, modelId)
        .then((title) => (title ? updateSession(sessionId, { title }) : undefined))
        // The short title stays. A name is a nicety, never a failure worth
        // telling the person about.
        .catch((e) => console.error('Could not name the chat:', e));
    }
    if (session?.project_id) {
      void refreshSiblingSummaries({ projectId: session.project_id, currentSessionId: sessionId, provider, modelId });
    }
  }, [sessionId, runStatus, messagesBySession, providers, settings.ollama_host, updateSession]);

  // A run that failed before it wrote anything has no answer to sit under, so
  // it would otherwise vanish from the chat entirely. Those are listed at the
  // end, oldest first, so a run is never silently missing.
  const sessionMessages: Message[] = sessionId
    ? messagesBySession[sessionId] ?? EMPTY_MESSAGES
    : EMPTY_MESSAGES;
  const runsWithoutAnswer = useMemo(() => {
    const seen = new Set(sessionMessages.map((m) => m.run_id).filter(Boolean));
    return runRows
      .filter((r) => !seen.has(r.id) && r.status !== 'running')
      .sort((a, b) => a.started_at.localeCompare(b.started_at));
  }, [runRows, sessionMessages]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentInitialRef = useRef<string | null>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);

  const handleScroll = useCallback(() => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    const isScrolledUp = scrollHeight - scrollTop - clientHeight > 150;
    setShowScrollButton(isScrolledUp);
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const currentSession = sessions.find((s) => s.id === sessionId);
  const project = currentSession?.project_id
    ? projects.find((p) => p.id === currentSession.project_id)
    : undefined;
  const messages = sessionId ? (messagesBySession[sessionId] || EMPTY_MESSAGES) : EMPTY_MESSAGES;

  // Load messages when session changes
  useEffect(() => {
    if (sessionId && !messagesBySession[sessionId]) {
      fetchMessages(sessionId);
    }
  }, [sessionId, fetchMessages, messagesBySession]);


  // Build tree and active path
  const sessionVariants = sessionId ? (activeVariantIds[sessionId] || {}) : {};
  const { path: activePath, versions: variantsMap } = useMemo(
    () => threadOf(messages, sessionVariants),
    [messages, sessionVariants]
  );

  // Scroll to bottom when messages change
  const prevPathLengthRef = useRef(activePath.length);
  
  useEffect(() => {
    const isNewMessage = activePath.length > prevPathLengthRef.current;
    prevPathLengthRef.current = activePath.length;

    if (isNewMessage || !showScrollButton) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    // `toReview`: the card with the changes takes room, and the answer above it
    // must not slide out of view.
    // `runRows`: so does the line that says what was remembered.
  }, [activePath.length, streamingContent, showScrollButton, toReview.length, runRows]);

  const handleSend = useCallback(async (content: string, attachmentsStr?: string, overrideParentId?: string) => {
    if (!activeModelId) return;

    let sid = sessionId;

    // Create session if none exists
    if (!sid) {
      const session = await createSession('Untitled', activeModelId);
      sid = session.id;
      navigate(`/chat/${sid}`, { replace: true });
    }

    // Add user message. Parent is either the override, or the last active message
    let parentId = overrideParentId;
    if (!parentId) {
      const state = useMessageStore.getState();
      const { path } = threadOf(state.messagesBySession[sid] || [], state.activeVariantIds[sid]);
      parentId = path[path.length - 1]?.id;
    }
    // Documents are read as soon as they are attached, before the chat may
    // exist. Sending gives them to this chat, so it can search them and so
    // deleting the chat deletes them.
    if (attachmentsStr) {
      const objectIds = (JSON.parse(attachmentsStr) as import('@/types').Attachment[])
        .filter((a) => a.type === 'document')
        .map((a) => a.objectId);
      if (objectIds.length > 0) await invoke('claim_documents', { owner: sid, objectIds });
    }
    const userMsg = await addMessage(sid, 'user', content, activeModelId || undefined, parentId, attachmentsStr);
    // An edited question is shown at once, also when an older version was chosen.
    if (overrideParentId) useMessageStore.getState().setActiveVariant(sid, overrideParentId, userMsg.id);

    // Get the most up-to-date messages from the store
    const currentMessages = useMessageStore.getState().messagesBySession[sid] || [];

    // Update session title from first message
    if (currentMessages.length === 1) {
      await updateSession(sid, { title: autoTitle(content), model_id: activeModelId });
    }

    const history = await buildHistory(currentMessages, userMsg.id);

    // Stream response
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;

    const ollamaEndpoint = settings.ollama_host || defaultProvider.endpoint;

    // The prompt is assembled in Rust: persona, memory blocks, project
    // instructions, knowledge-base files and earlier-chat summaries are read
    // from the database there and fitted to a real token budget.
    const selectedTools = toolsOf(useSessionStore.getState(), sid);

    // Hand the turn to the Rust loop and stop here. The loop owns the step cap,
    // the tool calls, saving the messages and reporting progress, so this page
    // can unmount without killing the run. `runStore` turns the events back
    // into the streaming view.
    setOldAnswers([]);
    try {
      await startRun({
        sessionId: sid,
        modelId: activeModelId,
        messages: history,
        parentMessageId: userMsg.id,
        toolNames: selectedTools,
        endpoint: ollamaEndpoint,
        numCtx: settings.ollama_num_ctx || undefined,
        activeDraftId: await bringOpenDraft(sid),
      });
    } catch (e) {
      setIsStreaming(false);
      setStreamingSessionId(null);
      await addMessage(
        sid,
        'assistant',
        `Error: ${e instanceof Error ? e.message : String(e)}`,
        activeModelId || undefined,
        userMsg.id
      );
    }
  }, [activeModelId, sessionId, providers, settings.ollama_host, settings.ollama_num_ctx, createSession, updateSession, addMessage, setIsStreaming, navigate, setStreamingSessionId]);

  // Auto-send an initial prompt passed from the project workspace (one-shot).
  // Gated on activeModelId: on a cold start models may still be loading, and
  // handleSend early-returns without one. handleSend's identity changes when
  // activeModelId is set, so this effect re-fires and sends once a model exists.
  useEffect(() => {
    const state = location.state as { initialPrompt?: string; initialAttachments?: string } | null;
    const initialPrompt = state?.initialPrompt;
    if (sessionId && (initialPrompt || state?.initialAttachments) && activeModelId && sentInitialRef.current !== sessionId) {
      sentInitialRef.current = sessionId;
      navigate(location.pathname, { replace: true, state: {} }); // clear so it doesn't re-fire
      handleSend(initialPrompt ?? '', state?.initialAttachments);
    }
  }, [sessionId, location.state, location.pathname, activeModelId, navigate, handleSend]);

  const handleRegenerate = useCallback(async () => {
    if (!sessionId || activePath.length < 2) return;
    const lastMsg = activePath[activePath.length - 1];
    if (lastMsg.role !== 'assistant') return;
    
    // The question this answer replies to. After a tool call the answer's
    // parent is the tool result, then the step that called it, so walk up to
    // the user message (T9.2: this used to stop at the tool result and do
    // nothing).
    let parentMsg: Message | undefined = lastMsg;
    while (parentMsg && parentMsg.role !== 'user') {
      const up: string | null | undefined = parentMsg.parent_id;
      parentMsg = up ? messages.find((m) => m.id === up) : undefined;
    }

    if (parentMsg && parentMsg.role === 'user') {
      setOldAnswers(messages.filter((m) => m.parent_id === parentMsg.id).map((m) => m.id));
      // Back to "the newest one", or the page would stay on the old answer.
      setActiveVariant(sessionId, parentMsg.id, '');

      try {
        const history = await buildHistory(messages, parentMsg.id);

        const defaultProvider = providers.find((p) => p.is_default) || providers[0];
        if (!defaultProvider) throw new Error('No provider');
        const ollamaEndpoint = settings.ollama_host || defaultProvider.endpoint;
        const selectedTools = toolsOf(useSessionStore.getState(), sessionId);

        // Same loop as a normal turn. Regenerating used to duplicate the whole
        // streaming block here, which is why it silently did nothing after a
        // tool call: that copy never handled tool calls at all.
        await startRun({
          sessionId,
          modelId: activeModelId || 'llama3',
          messages: history,
          parentMessageId: parentMsg.id,
          toolNames: selectedTools,
          endpoint: ollamaEndpoint,
          numCtx: settings.ollama_num_ctx || undefined,
          activeDraftId: await bringOpenDraft(sessionId),
        });
      } catch (e: unknown) {
        setIsStreaming(false);
        setStreamingSessionId(null);
        setOldAnswers([]);
        await addMessage(
          sessionId,
          'assistant',
          `Error: ${e instanceof Error ? e.message : String(e)}`,
          activeModelId || undefined,
          parentMsg.id
        );
      }
    }
  }, [sessionId, activePath, messages, providers, settings.ollama_host, settings.ollama_num_ctx, activeModelId, setIsStreaming, setStreamingSessionId, setActiveVariant, addMessage]);

  /**
   * Stop the current run.
   *
   * The loop is in Rust, so this asks it to stop and then waits. The loop saves
   * whatever it had already generated and then sends `run_finished`, which is
   * what clears the streaming state. Clearing it here would throw the partial
   * reply off the screen before it had been written down, which is the bug the
   * old stop button had.
   */
  const handleStop = useCallback(() => {
    const run = sessionId ? useRunStore.getState().runForSession(sessionId) : undefined;
    if (run && run.status === 'running') {
      void useRunStore.getState().cancel(run.runId);
      return;
    }
    stopStreaming();
  }, [sessionId, stopStreaming]);

  const handleEditMessage = useCallback(async (id: string, content: string) => {
    const msg = messages.find(m => m.id === id);
    if (!msg) return;

    // A message without a parent follows the one before it, or is the first.
    const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
    const parentId = msg.parent_id || sorted[sorted.indexOf(msg) - 1]?.id || ROOT;

    // The old wording stays as a version, and the files go with the new one.
    await handleSend(content, msg.attachments || undefined, parentId);
  }, [messages, handleSend]);

  const handleFork = useCallback(async (messageId: string) => {
    if (!sessionId) return;
    
    // Find the active path up to this message
    const msgIndex = activePath.findIndex(m => m.id === messageId);
    if (msgIndex === -1) return;

    const messagesToFork = activePath.slice(0, msgIndex + 1).map(m => m.id);
    
    try {
      const newSessionId = await useSessionStore.getState().forkSession(sessionId, messagesToFork);
      navigate(`/chat/${newSessionId}`);
    } catch (e) {
      console.error('Failed to fork session:', e);
    }
  }, [sessionId, activePath, navigate]);

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tempTitle, setTempTitle] = useState('');

  useEffect(() => {
    if (currentSession) {
      setTempTitle(currentSession.title);
    }
  }, [currentSession]);

  const handleRenameSave = async () => {
    if (sessionId && tempTitle.trim() && tempTitle !== currentSession?.title) {
      await updateSession(sessionId, { title: tempTitle.trim() });
    }
    setIsEditingTitle(false);
  };

  const handleRenameCancel = () => {
    if (currentSession) {
      setTempTitle(currentSession.title);
    }
    setIsEditingTitle(false);
  };

  const handleDeleteSession = async () => {
    if (sessionId) {
      const yes = await useConfirmStore.getState().confirm({
        title: 'Delete chat?',
        message: 'The chat and all its messages are deleted. You cannot undo this.',
        kind: 'warning',
      });
      if (yes) {
        await deleteSession(sessionId);
        navigate('/');
      }
    }
  };

  // The latest answer, as it would be saved: the last assistant text after
  // the last question, with the sources it cites listed at the end. Read the
  // same way AssistantMessageGroup reads one answer.
  const latestAnswer = useMemo(() => {
    let content = '';
    let sources: string | null | undefined;
    for (let i = activePath.length - 1; i >= 0; i--) {
      const m = activePath[i];
      if (m.role === 'user') break;
      if (!sources && m.sources) sources = m.sources;
      if (!content && m.role === 'assistant') content = parseThinking(m.content).content;
    }
    return content ? withSourceList(content, parseSources(sources)) : null;
  }, [activePath]);
  const answerBusy = isStreaming && streamingSessionId === sessionId;
  // A draft beside the chat has its own Save button and owns Ctrl+S. One
  // Save on screen: two would save different things under the same name.
  const draftOpen = useUiStore((s) => s.draft !== null);

  // Ctrl+S saves the latest answer as Word, as the button says.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      if (useUiStore.getState().draft) return;
      e.preventDefault();
      if (!latestAnswer || answerBusy) return;
      const code = onlyCode(latestAnswer);
      if (code) saveTextAs(code.code, currentSession?.title ?? 'Answer', code.ext);
      else saveDocumentAs(latestAnswer, suggestTitle(latestAnswer, currentSession?.title), 'docx');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [latestAnswer, answerBusy, currentSession?.title]);

  // What is on the page: the answer being replaced is left out until the new
  // one is there.
  const oldAt = answerBusy ? activePath.findIndex((m) => oldAnswers.includes(m.id)) : -1;
  const filteredPath = oldAt < 0 ? activePath : activePath.slice(0, oldAt);

  const [addingStep, setAddingStep] = useState(false);
  const stepChosen = useRef(false);
  useEffect(() => setAddingStep(false), [sessionId]);

  const hasMessages = messages.length > 0;

  /**
   * The draft open beside the chat, linked to this chat first. Opening a
   * draft and then asking is bringing it in: the model is shown it and may
   * write its next version, as with "Add a draft".
   */
  const bringOpenDraft = async (sid: string): Promise<string | null> => {
    const id = useUiStore.getState().draft?.id ?? null;
    if (!id) return null;
    try {
      await invoke('link_draft', { sessionId: sid, draftId: id });
      return id;
    } catch {
      return null;
    }
  };

  return (
    <div className="flex w-full h-full bg-card relative overflow-hidden">
      {/* Main Chat Column */}
      <div className="relative flex h-full w-full min-w-0 flex-1 flex-col bg-card/50">
      {/* Header */}
      <div className="flex h-14 items-center justify-between gap-4 border-b px-6">
        <div className="flex min-w-0 items-center gap-1">
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {project && (
                <>
                  <BreadcrumbItem>
                    <BreadcrumbLink asChild>
                      <Link to={`/workspaces/${project.id}`} className="flex items-center gap-1.5">
                        <WorkspaceIcon className="size-3.5" />
                        {project.name}
                      </Link>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                </>
              )}
              <BreadcrumbItem className="min-w-0">
                {isEditingTitle ? (
                  <Input
                    value={tempTitle}
                    onChange={(e) => setTempTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameSave();
                      if (e.key === 'Escape') handleRenameCancel();
                    }}
                    onBlur={handleRenameSave}
                    autoFocus
                    aria-label="Chat title"
                    className="h-7 w-72"
                  />
                ) : (
                  <BreadcrumbPage className="truncate font-medium">{currentSession?.title || 'New chat'}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          {sessionId && currentSession && !isEditingTitle && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Chat actions" className="text-muted-foreground">
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-44"
                // The closing menu gives the cursor back to the message box, and
                // the step typed next would be sent to the model. So the line
                // for the step opens only now, and keeps the cursor.
                onCloseAutoFocus={(e) => {
                  if (!stepChosen.current) return;
                  stepChosen.current = false;
                  e.preventDefault();
                  setAddingStep(true);
                }}
              >
                <DropdownMenuItem
                  onSelect={() => {
                    setTempTitle(currentSession.title);
                    setIsEditingTitle(true);
                  }}
                >
                  <Pencil />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => (stepChosen.current = true)}>
                  <ListPlus />
                  Add a plan step
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={handleDeleteSession}>
                  <Trash2 />
                  Delete chat
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {hasMessages && !draftOpen && <SaveAsWordButton markdown={latestAnswer} title={currentSession?.title} disabled={answerBusy} />}
        </div>
      </div>

      {/* Messages / Welcome */}
      <div 
        ref={scrollContainerRef}
        className={cn('relative flex-1', SCROLL)}
        onScroll={handleScroll}
      >
        {!hasMessages ? (
          <div className="flex h-full">
            <ChatWelcome
              onSuggestion={(text, attach) => useComposerStore.getState().suggest(boxKey(sessionId), text, attach)}
            />
          </div>
        ) : (
          <div className={cn(COLUMN, 'py-8')}>
            {(() => {
              const groupedMessages: { type: 'user' | 'assistant_group', msg?: Message, messages?: Message[], index: number }[] = [];
              let currentGroup: { type: 'assistant_group', messages: Message[], index: number } | null = null;

              filteredPath.forEach((msg, i) => {
                if (msg.role === 'user') {
                  if (currentGroup) {
                    groupedMessages.push(currentGroup);
                    currentGroup = null;
                  }
                  groupedMessages.push({ type: 'user', msg, index: i });
                } else {
                  if (!currentGroup) {
                    currentGroup = { type: 'assistant_group', messages: [msg], index: i };
                  } else {
                    currentGroup.messages.push(msg);
                  }
                }
              });
              if (currentGroup) groupedMessages.push(currentGroup);

              return groupedMessages.map((group, groupIdx) => {
                if (group.type === 'user' && group.msg) {
                  const msg = group.msg;
                  const i = group.index;
                  const parentId = msg.parent_id || (i > 0 ? filteredPath[i - 1].id : ROOT);
                  const siblings = parentId ? variantsMap[parentId] || [] : [];
                  const variantIndex = siblings.findIndex(s => s.id === msg.id);
                  const totalVariants = siblings.length;
                  const handleSwitchVariant = (direction: 'prev' | 'next') => {
                    if (!parentId || !sessionId) return;
                    const newIndex = direction === 'prev' ? variantIndex - 1 : variantIndex + 1;
                    if (newIndex >= 0 && newIndex < totalVariants) {
                      setActiveVariant(sessionId, parentId, siblings[newIndex].id);
                    }
                  };
                  return (
                    <UserMessage
                      key={msg.id}
                      message={msg}
                      onEdit={handleEditMessage}
                      variantIndex={variantIndex >= 0 ? variantIndex : undefined}
                      totalVariants={totalVariants > 0 ? totalVariants : undefined}
                      onSwitchVariant={handleSwitchVariant}
                    />
                  );
                } else if (group.type === 'assistant_group' && group.messages) {
                  const firstMsg = group.messages[0];
                  const i = group.index;
                  const parentId = firstMsg.parent_id || (i > 0 ? filteredPath[i - 1].id : null);
                  const siblings = parentId ? variantsMap[parentId] || [] : [];
                  const variantIndex = siblings.findIndex(s => s.id === firstMsg.id);
                  const totalVariants = siblings.length;
                  const handleSwitchVariant = (direction: 'prev' | 'next') => {
                    if (!parentId || !sessionId) return;
                    const newIndex = direction === 'prev' ? variantIndex - 1 : variantIndex + 1;
                    if (newIndex >= 0 && newIndex < totalVariants) {
                      setActiveVariant(sessionId, parentId, siblings[newIndex].id);
                    }
                  };
                  
                  // If this is the last group and we are streaming for it, pass the streaming content
                  const isLastGroup = groupIdx === groupedMessages.length - 1;
                  const isStreamingThis = isLastGroup && isStreaming && streamingSessionId === sessionId;

                  return (
                    <AssistantMessageGroup
                      key={firstMsg.id}
                      messages={group.messages}
                      messageIndex={activePath.findIndex(m => m.id === firstMsg.id)}
                      streamingContent={isStreamingThis ? streamingContent : undefined}
                      activity={isStreamingThis ? activity : undefined}
                      isLast={isLastGroup && !isStreaming}
                      onRegenerate={handleRegenerate}
                      variantIndex={variantIndex >= 0 ? variantIndex : undefined}
                      totalVariants={totalVariants > 0 ? totalVariants : undefined}
                      onSwitchVariant={handleSwitchVariant}
                      onFork={handleFork}
                      run={
                        group.messages
                          .map((m) => (m.run_id ? runById.get(m.run_id) : undefined))
                          .find(Boolean)
                      }
                    />
                  );
                }
                return null;
              });
            })()}
            {isStreaming && streamingSessionId === sessionId && filteredPath[filteredPath.length - 1]?.role !== 'assistant' && filteredPath[filteredPath.length - 1]?.role !== 'tool' && (
               <AssistantMessageGroup messages={[]} streamingContent={streamingContent} activity={activity} messageIndex={activePath.length} />
            )}
            {runsWithoutAnswer.length > 0 && (
              <div className="mb-6 flex flex-col gap-1">
                {runsWithoutAnswer.map((r) => (
                  <RunDetails key={r.id} run={r} />
                ))}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Everything that waits for the person stands in one place: above the
          box, in the same column, one card under the other. */}
      {/* 11px is the scroll bar's gutter (`SCROLL`), so the box and the text above it line up. */}
      <div className="shrink-0 px-[11px]">
      <div className={cn(COLUMN, 'relative flex flex-col gap-2 pt-3 pb-6')}>
      {/* The plan, which the model and the person share. Re-read after every
          step, because the model rewrites it as it works. */}
      {sessionId && (
        <TaskList
          key={sessionId}
          sessionId={sessionId}
          adding={addingStep}
          onAdding={setAddingStep}
          reloadKey={`${runStatus ?? 'idle'}-${activeRun?.stepsUsed ?? 0}`}
        />
      )}

      {/* A run that has stopped to ask. Sits above the box, because the run
          will not move until it is answered and the box is where the eye is. */}
      {pendingPermission && activeRunId && (
        <PermissionPrompt runId={activeRunId} request={pendingPermission} />
      )}

      {/* What the finished run changed, and whether to keep it. */}
      {toReview.map((id) => (
        <ChangesReview key={id} runId={id} onChecked={() => setRunsRead((n) => n + 1)} />
      ))}

        {showScrollButton && hasMessages && (
          <Button
            variant="outline"
            size="icon"
            onClick={scrollToBottom}
            className="absolute -top-12 left-1/2 z-10 -translate-x-1/2 rounded-full bg-card shadow-md"
            aria-label="Scroll to the latest message"
          >
            <ArrowDown />
          </Button>
        )}
        <ChatInput
          sessionId={sessionId || ''}
          onSend={(c, a) => handleSend(c, a, undefined)}
          onStop={handleStop}
          isStreaming={isStreaming && streamingSessionId === sessionId}
          models={models}
          selectedModelId={activeModelId}
          onModelChange={setActiveModel}
          onReloadModels={reloadModels}
          modelsLoading={modelsLoading}
        />
      </div>
      </div>
      </div>

    </div>
  );
}
