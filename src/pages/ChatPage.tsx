import { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { frontDraft, frontProof, useUiStore } from '@/stores/uiStore';
import { WorkspaceIcon, ArrowDown, ChevronDown, IncognitoIcon, X } from '@/components/icons';

import { ChatInput } from '@/components/chat/ChatInput';
import { UserMessage } from '@/components/chat/MessageBubbles';
import { AssistantMessageGroup } from '@/components/chat/AssistantMessageGroup';
import { COLUMN, SCROLL } from '@/components/common/Page';
import { toolsOf, useSessionStore } from '@/stores/sessionStore';
import { boxKey, INCOGNITO, useComposerStore } from '@/stores/composerStore';
import { useMessageStore } from '@/stores/messageStore';
import { startRun } from '@/services/runs';
import { buildHistory } from '@/services/history';
import { helperModel } from '@/services/helperModel';
import { useRunStore } from '@/stores/runStore';
import { PermissionPrompt } from '@/components/chat/PermissionPrompt';
import { ChangesReview } from '@/components/chat/ChangesReview';
import { RunDetails, RunNotes, type RunRow } from '@/components/chat/RunDetails';
import { WorkLine } from '@/components/chat/Overview';
import { useClaimOnPage } from '@/components/chat/Passage';
import { RunNotice } from '@/components/chat/RunNotice';
import { useGatherThings } from '@/services/things';
import { useReadWork, useWork } from '@/services/work';
import { ShareChat, onlyCode, saveDocumentAs, saveTextAs, suggestTitle } from '@/components/chat/SaveAnswerMenu';
import { parseSources, withSourceList } from '@/components/chat/Citations';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProjectStore } from '@/stores/projectStore';
import { refreshSiblingSummaries } from '@/services/sessionContext';
import { useModels } from '@/hooks/useModels';
import type { Attachment, Message } from '@/types';
import { wholeChat, type Turn } from '@/utils/wholeChat';
import { autoTitle, cn, parseThinking } from '@/utils';
import { toast } from 'sonner';
import { hold } from '@/utils/softly';
import { ROOT, threadOf } from '@/utils/thread';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChatWelcome, StartChoices } from '@/components/chat/ChatWelcome';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { ChatMenu } from '@/components/chat/ChatMenu';

const EMPTY_MESSAGES: any[] = [];

export function ChatPage() {
  const { sessionId: place } = useParams<{ sessionId: string }>();
  const incognito = place === INCOGNITO;
  const incognitoChat = useSessionStore((s) => s.incognito) ?? undefined;
  const sessionId = incognito ? incognitoChat?.id : place;
  const navigate = useNavigate();
  const location = useLocation();

  const { sessions, createSession, startIncognito, endIncognito, updateSession } = useSessionStore();
  const { messagesBySession, activeVariantIds, setActiveVariant, fetchMessages, addMessage } = useMessageStore();
  const { activeModelId, setActiveModel } = useProviderStore();
  // Subscribed, not read through getState: this has to re-render the moment
  // the run stops to ask, and again the moment it is answered.
  const activeRun = useRunStore((s) => (sessionId ? s.runForSession(sessionId) : undefined));
  const pendingPermission = activeRun?.pending ?? null;
  const activeRunId = activeRun?.runId ?? null;
  const activity = activeRun?.activity ?? 'Starting';
  const answerBusy = activeRun?.status === 'running';
  const streamingContent = activeRun?.text ?? '';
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

  useReadWork(sessionId, `${runStatus ?? 'idle'}-${activeRun?.stepsUsed ?? 0}-${activeRun?.noted ?? 0}`);
  const work = useWork(sessionId);

  const runById = useMemo(() => new Map(runRows.map((r) => [r.id, r])), [runRows]);

  // After an answer, summarize the workspace's other chats for the next
  // question. After, not before: it needs the same model server, and nobody
  // should wait for it. (Rust names the chat: `core/naming.rs`.)
  useEffect(() => {
    if (!sessionId || runStatus !== 'done') return;
    const modelId = helperModel();
    const projectId = useSessionStore.getState().sessions.find((x) => x.id === sessionId)?.project_id;
    if (!modelId || !projectId) return;
    void refreshSiblingSummaries({ projectId, currentSessionId: sessionId, modelId });
  }, [sessionId, runStatus]);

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

  const currentSession = incognito ? incognitoChat : sessions.find((s) => s.id === sessionId);
  const project = currentSession?.project_id
    ? projects.find((p) => p.id === currentSession.project_id)
    : undefined;
  const messages = sessionId ? (messagesBySession[sessionId] || EMPTY_MESSAGES) : EMPTY_MESSAGES;

  // Load messages when session changes
  useEffect(() => {
    if (sessionId && !messagesBySession[sessionId]) {
      void hold(fetchMessages(sessionId));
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
  const openedRef = useRef<string>(undefined);

  // A chat opens at its end. It does not run there from the top.
  useLayoutEffect(() => {
    if (openedRef.current === sessionId || (sessionId && activePath.length === 0)) return;
    openedRef.current = sessionId;
    prevPathLengthRef.current = activePath.length;
    messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
  }, [sessionId, activePath.length]);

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
    // Going on with a chat takes it out of the archive.
    if (sid && useSessionStore.getState().sessions.find((x) => x.id === sid)?.archived) await updateSession(sid, { archived: false });

    // Create session if none exists
    if (!sid && incognito) sid = (await startIncognito(activeModelId)).id;
    if (!sid) {
      const session = await createSession('Untitled', activeModelId);
      sid = session.id;
      useUiStore.getState().carryTabs(`/chat/${sid}`);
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
    if (currentMessages.length === 1 && !incognito) {
      await updateSession(sid, { title: autoTitle(content), model_id: activeModelId });
    }

    const history = await buildHistory(currentMessages, userMsg.id);

    // The prompt is assembled in Rust: persona, memory blocks, project
    // instructions, knowledge-base files and earlier-chat summaries are read
    // from the database there and fitted to a real token budget.
    const selectedTools = toolsOf(useSessionStore.getState(), incognito ? INCOGNITO : sid);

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
        endpoint: settings.ollama_host,
        numCtx: settings.ollama_num_ctx || undefined,
        activeDraftId: await bringOpenDraft(sid),
      });
    } catch (e) {
      await addMessage(
        sid,
        'assistant',
        `Error: ${e instanceof Error ? e.message : String(e)}`,
        activeModelId || undefined,
        userMsg.id
      );
    }
  }, [activeModelId, sessionId, incognito, settings.ollama_host, settings.ollama_num_ctx, createSession, startIncognito, updateSession, addMessage, navigate]);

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

        const selectedTools = toolsOf(useSessionStore.getState(), incognito ? INCOGNITO : sessionId);

        // Same loop as a normal turn. Regenerating used to duplicate the whole
        // streaming block here, which is why it silently did nothing after a
        // tool call: that copy never handled tool calls at all.
        await startRun({
          sessionId,
          modelId: activeModelId || 'llama3',
          messages: history,
          parentMessageId: parentMsg.id,
          toolNames: selectedTools,
          endpoint: settings.ollama_host,
          numCtx: settings.ollama_num_ctx || undefined,
          activeDraftId: await bringOpenDraft(sessionId),
        });
      } catch (e: unknown) {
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
  }, [sessionId, incognito, activePath, messages, settings.ollama_host, settings.ollama_num_ctx, activeModelId, setActiveVariant, addMessage]);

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
    if (run?.status === 'running') void useRunStore.getState().cancel(run.runId);
  }, [sessionId]);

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
  /** All questions and answers on the page, with their sources in one list. */
  const wholeChatText = useCallback(() => {
    const turns: Turn[] = [];
    for (const m of activePath) {
      if (m.role === 'user') {
        const files = m.attachments ? (JSON.parse(m.attachments) as Attachment[]).map((a) => a.name) : [];
        turns.push({ question: m.content, files, answer: '', sources: null });
        continue;
      }
      if (!turns.length) turns.push({ files: [], answer: '', sources: null });
      const turn = turns[turns.length - 1];
      // As `latestAnswer`: the last words count, not what was said between two steps.
      if (m.role === 'assistant') turn.answer = parseThinking(m.content).content || turn.answer;
      turn.sources = parseSources(m.sources) ?? turn.sources;
    }
    const { markdown, sources } = wholeChat(incognito ? 'Incognito chat' : (currentSession?.title ?? 'Chat'), turns);
    return withSourceList(markdown, sources);
  }, [activePath, incognito, currentSession?.title]);

  useGatherThings({ id: sessionId, title: currentSession?.title ?? '', projectId: currentSession?.project_id ?? undefined, incognito }, activePath, activeRun);
  // The mark whose passage is open in a tab. Those in a draft are the draft's own.
  const proof = useUiStore(frontProof);
  useClaimOnPage(proof?.inDraft ? null : proof);
  // A draft in the tabs beside the chat owns Ctrl S while it is in front. In
  // its own window it has its own keys.
  const draftInFront = useUiStore((s) => !s.own && !!frontDraft(s));

  // Ctrl+S saves the latest answer as Word, as the button says.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      if (draftInFront) return;
      e.preventDefault();
      if (!latestAnswer || answerBusy) return;
      const code = onlyCode(latestAnswer);
      if (code) saveTextAs(code.code, currentSession?.title ?? 'Answer', code.ext);
      else saveDocumentAs(latestAnswer, suggestTitle(latestAnswer, currentSession?.title), 'docx');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [latestAnswer, answerBusy, currentSession?.title, draftInFront]);

  // What is on the page: the answer being replaced is left out until the new
  // one is there.
  const oldAt = answerBusy ? activePath.findIndex((m) => oldAnswers.includes(m.id)) : -1;
  const filteredPath = oldAt < 0 ? activePath : activePath.slice(0, oldAt);

  const keepGoing = () => void handleSend('Keep going');
  // Stopped before it wrote a word: nothing stands under the question yet.
  const silentRun = !answerBusy && filteredPath[filteredPath.length - 1]?.role === 'user' ? runsWithoutAnswer[runsWithoutAnswer.length - 1] : undefined;
  const { showOverview, setAddingStep } = useUiStore.getState();
  useEffect(() => setAddingStep(false), [sessionId, setAddingStep]);

  const hasMessages = messages.length > 0;
  // The greeting and the box in the middle. Not while a chat is still being read.
  const fresh = !hasMessages && (!sessionId || !!messagesBySession[sessionId]);

  /** Everything of it is deleted, also an answer that is still being written. */
  const handleEndIncognito = async () => {
    handleStop();
    try {
      await endIncognito();
      navigate('/chat');
    } catch (e) {
      toast.error('Could not delete the chat', { description: `${e} It is deleted when you close Anukri.` });
    }
  };

  /**
   * The draft open beside the chat, linked to this chat first. Opening a
   * draft and then asking is bringing it in: the model is shown it and may
   * write its next version, as with "Add a draft".
   */
  const bringOpenDraft = async (sid: string): Promise<string | null> => {
    const id = frontDraft(useUiStore.getState())?.id ?? null;
    if (!id) return null;
    try {
      await invoke('link_draft', { sessionId: sid, draftId: id });
      return id;
    } catch {
      return null;
    }
  };

  const box = (
    <ChatInput
      sessionId={sessionId || ''}
      incognito={incognito}
      onSend={(c, a) => handleSend(c, a, undefined)}
      onStop={handleStop}
      isStreaming={answerBusy}
      models={models}
      selectedModelId={activeModelId}
      onModelChange={setActiveModel}
      onReloadModels={reloadModels}
      modelsLoading={modelsLoading}
      dropdownDirection={fresh ? 'down' : 'up'}
    />
  );

  return (
    <div className="flex w-full h-full bg-card relative overflow-hidden">
      {/* Main Chat Column */}
      <div className="@container/chat relative flex h-full w-full min-w-0 flex-1 flex-col bg-card/50">
      {fresh && (
        <div className="absolute top-3 right-4 z-10 flex items-center gap-1">
          {incognito ? (
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => void handleEndIncognito()} title="Leave incognito" aria-label="Leave incognito">
              <X />
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => navigate(`/chat/${INCOGNITO}`)} title="Incognito chat" aria-label="Incognito chat">
                <IncognitoIcon className="size-[18px]" />
              </Button>
              <StartChoices />
            </>
          )}
        </div>
      )}
      {!fresh && <h1 className="sr-only">{incognito ? 'Incognito chat' : currentSession?.title}</h1>}
      {/* A screen reader does not read the answer while it is written. It says
          when it is there. */}
      <p role="status" className="sr-only">
        {runStatus === 'done' && 'Anukri has answered.'}
      </p>
      {/* A chat that is not there yet has no name and nothing to do with it. */}
      <div className={cn('flex h-14 shrink-0 items-center justify-between gap-4 border-b px-6 group-data-low/page:h-12 @max-lg/chat:px-4', (fresh || !sessionId) && 'hidden')}>
        {incognito ? (
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <IncognitoIcon className="size-[18px] shrink-0" />
            <span className="font-medium">Incognito</span>
            <span className="truncate text-muted-foreground">Anukri does not keep this chat</span>
          </div>
        ) : (
        <div className="flex min-w-0 items-center gap-1">
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {project && (
                <>
                  <BreadcrumbItem className="@max-lg/chat:hidden">
                    <BreadcrumbLink asChild>
                      <Link to={`/workspaces/${project.id}`} className="flex items-center gap-1.5">
                        <WorkspaceIcon className="size-3.5 shrink-0" />
                        <span className="max-w-40 truncate">{project.name}</span>
                      </Link>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="@max-lg/chat:hidden" />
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
                  <BreadcrumbPage className="truncate font-medium">{currentSession?.title}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          {sessionId && currentSession && !isEditingTitle && (
            <ChatMenu
              chat={currentSession}
              align="start"
              shown={activePath}
              onRename={() => {
                setTempTitle(currentSession.title);
                setIsEditingTitle(true);
              }}
              onAddStep={() => {
                setAddingStep(true);
                showOverview();
              }}
              trigger={
                <Button variant="ghost" size="icon-sm" aria-label="Chat actions" className="text-muted-foreground">
                  <ChevronDown />
                </Button>
              }
            />
          )}
          {currentSession?.archived && !isEditingTitle && (
            <span className="ml-1 shrink-0 text-xs text-muted-foreground">Archived</span>
          )}
        </div>
        )}
        <div className="flex shrink-0 items-center gap-3">
          {hasMessages && <ShareChat answer={latestAnswer} whole={wholeChatText} title={incognito ? 'Incognito chat' : (currentSession?.title ?? 'Chat')} disabled={answerBusy} shortcut={!draftInFront} />}
          {incognito && (
            <Button variant="outline" size="sm" onClick={() => void handleEndIncognito()} title="End this chat and delete it">
              <X />
              End chat
            </Button>
          )}
        </div>
      </div>

      {/* Messages / Welcome */}
      <div 
        ref={scrollContainerRef}
        className={cn('relative flex-1', SCROLL)}
        onScroll={handleScroll}
      >
        {fresh ? (
          <div className="flex min-h-full">
            <ChatWelcome
              incognito={incognito}
              onSuggestion={(text, attach) => useComposerStore.getState().suggest(boxKey(sessionId), text, attach)}
            >
              {box}
            </ChatWelcome>
          </div>
        ) : !hasMessages ? null : (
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
                  const isStreamingThis = isLastGroup && answerBusy;

                  return (
                    <AssistantMessageGroup
                      key={firstMsg.id}
                      messages={group.messages}
                      messageIndex={activePath.findIndex(m => m.id === firstMsg.id)}
                      streamingContent={isStreamingThis ? streamingContent : undefined}
                      activity={isStreamingThis ? activity : undefined}
                      isLast={isLastGroup && !answerBusy}
                      onRegenerate={handleRegenerate}
                      variantIndex={variantIndex >= 0 ? variantIndex : undefined}
                      totalVariants={totalVariants > 0 ? totalVariants : undefined}
                      onSwitchVariant={handleSwitchVariant}
                      onFork={incognito ? undefined : handleFork}
                      work={work}
                      onKeepGoing={keepGoing}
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
            {answerBusy && filteredPath[filteredPath.length - 1]?.role !== 'assistant' && filteredPath[filteredPath.length - 1]?.role !== 'tool' && (
               <AssistantMessageGroup messages={[]} streamingContent={streamingContent} activity={activity} messageIndex={activePath.length} />
            )}
            {silentRun && <RunNotice key={silentRun.id} run={silentRun} work={work} onKeepGoing={keepGoing} />}
            {runsWithoutAnswer.length > 0 && (
              <div className="mb-6 flex flex-col gap-1">
                {runsWithoutAnswer.map((r) => (
                  <div key={r.id}>
                    <RunDetails run={r} />
                    <RunNotes run={r} />
                  </div>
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
      <div className={cn('shrink-0 px-[11px]', fresh && !sessionId && 'hidden')}>
      <div className={cn(COLUMN, 'relative flex flex-col gap-2 pt-3 group-data-low/page:gap-1.5 group-data-low/page:pt-1.5', fresh ? 'pb-6' : 'pb-2')}>
      {sessionId && answerBusy && <WorkLine sessionId={sessionId} activity={activity} />}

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
            className="absolute -top-12 left-1/2 z-10 -translate-x-1/2 rounded-full bg-card shadow-md dark:bg-card dark:hover:bg-accent"
            aria-label="Scroll to the latest message"
          >
            <ArrowDown />
          </Button>
        )}
        {!fresh && box}
        {!fresh && <p className="text-center text-xs text-muted-foreground">AI can make mistakes. Please double-check.</p>}
      </div>
      </div>
      </div>

    </div>
  );
}
