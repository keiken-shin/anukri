import React, { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { useConfirmStore } from '@/stores/confirmStore';
import { useUiStore } from '@/stores/uiStore';
import { Pencil, Trash2, FolderKanban, ArrowDown, ChevronDown } from 'lucide-react';

import { ContextIndicator } from '@/components/chat/ContextIndicator';
import { ChatInput } from '@/components/chat/ChatInput';
import { UserMessage } from '@/components/chat/MessageBubbles';
import { AssistantMessageGroup } from '@/components/chat/AssistantMessageGroup';
import { SectionLabel } from '@/components/common/PageHeader';
import { useSessionStore } from '@/stores/sessionStore';
import { useMessageStore } from '@/stores/messageStore';
import { startRun } from '@/services/runs';
import { useRunStore } from '@/stores/runStore';
import { PermissionPrompt } from '@/components/chat/PermissionPrompt';
import { ChangesReview } from '@/components/chat/ChangesReview';
import { RunDetails, type RunRow } from '@/components/chat/RunDetails';
import { TaskList } from '@/components/chat/TaskList';
import { SaveAsWordButton, saveDocumentAs, suggestTitle } from '@/components/chat/SaveAnswerMenu';
import { parseSources, withSourceList } from '@/components/chat/Citations';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProjectStore } from '@/stores/projectStore';
import { refreshSiblingSummaries, nameSession } from '@/services/sessionContext';
import { useModels } from '@/hooks/useModels';
import type { Message, ChatMessage } from '@/types';
import { parseThinking } from '@/utils';

import { providerRegistry } from '@/providers/registry';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const PROMPT_SUGGESTIONS = [
  "Summarize the key decisions in a document I attach.",
  "Draft a technical design document from my notes.",
  "Compare two versions of a specification and list the changes.",
  "Explain an error log in plain words.",
];

function ChatWelcome({ onSuggestion }: { onSuggestion: (text: string) => void }) {
  return (
    <div className="flex-1 flex flex-col justify-center px-8 max-w-2xl">
      <SectionLabel className="mb-3">Anukri</SectionLabel>
      <h1 className="page-title mb-3">Let&apos;s get started.</h1>
      <p className="text-[15px] text-muted-foreground leading-relaxed mb-10 max-w-lg">
        A private workspace for reading and writing with language models. Ask questions about long documents, then write new ones from them. Your chats and documents are stored on this computer.
      </p>

      <div>
        <SectionLabel className="mb-3 block">Begin with</SectionLabel>
        <ItemGroup className="gap-2">
          {PROMPT_SUGGESTIONS.map((s) => (
            <Item key={s} asChild variant="outline" size="sm" className="bg-card hover:bg-accent">
              <button type="button" onClick={() => onSuggestion(s)}>
                <ItemContent>
                  <ItemTitle className="font-normal text-foreground/80">{s}</ItemTitle>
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
  const { messagesBySession, activeVariantIds, setActiveVariant, streamingContent, isStreaming, streamingSessionId, fetchMessages, addMessage, setIsStreaming, setStreamingSessionId, setStreamingContent, stopStreaming } = useMessageStore();
  const { providers, activeModelId, setActiveModel } = useProviderStore();
  // Subscribed, not read through getState: this has to re-render the moment
  // the run stops to ask, and again the moment it is answered.
  const activeRun = useRunStore((s) => (sessionId ? s.runForSession(sessionId) : undefined));
  const pendingPermission = activeRun?.pending ?? null;
  const activeRunId = activeRun?.runId ?? null;
  // Only once the run has stopped. Offering to apply a diff while the model
  // is still editing would be offering a half-finished change.
  const showChanges = !!activeRun?.wroteFiles && activeRun.status !== 'running';
  const { settings } = useSettingsStore();
  const { projects } = useProjectStore();
  const { models, modelsLoading } = useModels();

  const [streamingParentId, setStreamingParentId] = useState<string | null>(null);

  // Every run of this session, in one call, so each answer can say what its
  // run did without a lookup of its own. Re-read when a run stops, because
  // that is when its step count and status become final.
  const [runRows, setRunRows] = useState<RunRow[]>([]);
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
  }, [sessionId, runStatus]);

  const runById = useMemo(() => new Map(runRows.map((r) => [r.id, r])), [runRows]);

  // Name the chat once, after its first answer, on the helper model (T5.5).
  // Until then a chat is called the first fifty characters of the first
  // message, cut mid-word. One small-model call turns that into something a
  // person can scan. Named chats are remembered for this page's lifetime, so
  // a re-render cannot ask twice.
  const namedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!sessionId || runStatus !== 'done' || namedRef.current.has(sessionId)) return;
    const msgs = messagesBySession[sessionId] ?? [];
    if (msgs.length !== 2) return;

    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;
    namedRef.current.add(sessionId);

    const provider = providerRegistry.createOllama(
      defaultProvider.id,
      settings.ollama_host || defaultProvider.endpoint,
    );
    nameSession(
      msgs.map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
      provider,
      settings.extraction_model || activeModelId || defaultProvider.id,
    )
      .then(async (title) => {
        if (title) await updateSession(sessionId, { title });
      })
      .catch(() => {
        // The cut-off title stays. Naming a chat is a nicety, never a failure
        // worth telling the person about.
      });
  }, [
    sessionId,
    runStatus,
    messagesBySession,
    providers,
    settings.ollama_host,
    settings.extraction_model,
    activeModelId,
    updateSession,
  ]);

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
  const { activePath, variantsMap } = React.useMemo(() => {
    if (!messages.length) return { activePath: [], variantsMap: {} };

    const vMap: Record<string, Message[]> = {};
    const roots: Message[] = [];
    const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
    
    for (let i = 0; i < sorted.length; i++) {
      const msg = sorted[i];
      let parentId = msg.parent_id;
      if (!parentId && i > 0) parentId = sorted[i - 1].id;

      if (!parentId) {
        roots.push(msg);
      } else {
        if (!vMap[parentId]) vMap[parentId] = [];
        vMap[parentId].push(msg);
      }
    }

    const path: Message[] = [];
    let currentId: string | null = roots.length > 0 ? roots[roots.length - 1].id : null;

    while (currentId) {
      const currentMsg = sorted.find(m => m.id === currentId);
      if (!currentMsg) break;
      path.push(currentMsg);

      const children = vMap[currentId];
      if (!children || children.length === 0) break;

      const selectedId = sessionVariants[currentId];
      if (selectedId && children.some(c => c.id === selectedId)) {
        currentId = selectedId;
      } else {
        currentId = children[children.length - 1].id;
      }
    }

    return { activePath: path, variantsMap: vMap };
  }, [messages, sessionVariants]);

  // Scroll to bottom when messages change
  const prevPathLengthRef = useRef(activePath.length);
  
  useEffect(() => {
    const isNewMessage = activePath.length > prevPathLengthRef.current;
    prevPathLengthRef.current = activePath.length;

    if (isNewMessage || !showScrollButton) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activePath.length, streamingContent, showScrollButton]);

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
      const currentMsgs = state.messagesBySession[sid] || [];
      // Re-compute active path to get the absolute latest leaf
      let lastId: string | undefined;
      if (currentMsgs.length > 0) {
        const sorted = [...currentMsgs].sort((a, b) => a.sort_order - b.sort_order);
        let curr = sorted[0].id;
        while (curr) {
          lastId = curr;
          const children = sorted.filter(m => (m.parent_id || null) === curr || (!m.parent_id && sorted.indexOf(m) === sorted.findIndex(x=>x.id===curr)+1));
          if (children.length === 0) break;
          const variants = state.activeVariantIds[sid] || {};
          const selectedId = variants[curr];
          if (selectedId && children.some(c => c.id === selectedId)) curr = selectedId;
          else curr = children[children.length - 1].id;
        }
      }
      parentId = lastId;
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

    // Get the most up-to-date messages from the store
    const currentMessages = useMessageStore.getState().messagesBySession[sid] || [];

    // Update session title from first message
    if (currentMessages.length === 1) {
      const title = content.slice(0, 50).trim();
      await updateSession(sid, { title, model_id: activeModelId });
    }

    // Recompute path up to userMsg for context
    const sorted = [...currentMessages].sort((a, b) => a.sort_order - b.sort_order);
    const historyPath: Message[] = [];
    let tracer: string | null | undefined = userMsg.id;
    while (tracer) {
      const msg = sorted.find(m => m.id === tracer);
      if (!msg) break;
      historyPath.unshift(msg);
      tracer = msg.parent_id;
      if (!tracer && sorted.indexOf(msg) > 0) tracer = sorted[sorted.indexOf(msg) - 1].id; // legacy fallback
    }

    const history: ChatMessage[] = await Promise.all(historyPath.map(async (m) => {
      let content = m.content;
      let images: string[] = [];

      if (m.attachments) {
        try {
          const parsedAttachments: import('@/types').Attachment[] = JSON.parse(m.attachments);
          for (const att of parsedAttachments) {
            if (att.type === 'image') {
              const b64 = await invoke<string>('read_object_base64', { id: att.objectId });
              images.push(b64);
            } else if (att.type === 'document') {
              // The whole text when it is short; otherwise a note, and the
              // matching passages arrive through the document search.
              const txt = await invoke<string>('document_for_prompt', { objectId: att.objectId });
              content += `\n\n--- Attachment: ${att.name} ---\n${txt}`;
            } else if (att.type === 'text') {
              const txt = await invoke<string>('read_object_text', { id: att.objectId });
              content += `\n\n--- Attachment: ${att.name} ---\n${txt}`;
            }
          }
        } catch (e) {
          console.error('Failed to parse or load attachments for message', m.id, e);
        }
      }

      return {
        role: m.role as 'user' | 'assistant' | 'system' | 'tool',
        content,
        images: images.length > 0 ? images : undefined,
        tool_calls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
      };
    }));

    // Stream response
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;

    const ollamaEndpoint = settings.ollama_host || defaultProvider.endpoint;
    const provider = providerRegistry.createOllama(defaultProvider.id, ollamaEndpoint);

    // The prompt is assembled in Rust now: persona, memory blocks, project
    // instructions, knowledge-base files and earlier-chat summaries are read
    // from the database there and fitted to a real token budget. This page
    // used to glue those together and then `slice()` the result, which cut
    // files in half without telling anyone.
    //
    // The one thing Rust cannot do is write a summary, because that needs
    // another model call. So summaries are refreshed here, and the assembler
    // reads whatever is cached.
    const sessionProjectId = useSessionStore.getState().sessions.find((s) => s.id === sid)?.project_id;
    if (sessionProjectId) {
      try {
        await refreshSiblingSummaries({
          projectId: sessionProjectId,
          currentSessionId: sid,
          provider,
          modelId: settings.extraction_model || activeModelId || 'llama3',
        });
      } catch (e) {
        console.error('Could not refresh the summaries of earlier chats:', e);
      }
    }

    const state = useSessionStore.getState();
    const selectedTools = state.activeToolsBySession[sid] || [];

    // Hand the turn to the Rust loop and stop here. The loop owns the step cap,
    // the tool calls, saving the messages and reporting progress, so this page
    // can unmount without killing the run. `runStore` turns the events back
    // into the streaming view.
    setStreamingParentId(userMsg.id);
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
      setStreamingParentId(null);
      await addMessage(
        sid,
        'assistant',
        `Error: ${e instanceof Error ? e.message : String(e)}`,
        activeModelId || undefined,
        userMsg.id
      );
    }
  }, [activeModelId, sessionId, providers, settings.ollama_host, settings.ollama_num_ctx, settings.extraction_model, createSession, updateSession, addMessage, setIsStreaming, setStreamingContent, navigate, setStreamingSessionId, setStreamingParentId]);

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
      // Instead of sending a new prompt, we re-run the stream with the same history up to the parentMsg.
      // But handleSend currently adds a new user message. We need a way to just generate an assistant response for an existing user message.
      
      // Let's refactor handleSend slightly or just replicate the stream logic here for regenerating.
      // For now, let's call a new internal helper or inline the regenerate stream logic.
      
      // We know `handleSend` adds a user message. We don't want that.
      setStreamingParentId(parentMsg.id);

      try {
        const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
        const historyPath: Message[] = [];
        let tracer: string | null | undefined = parentMsg.id;
        while (tracer) {
          const msg = sorted.find(m => m.id === tracer);
          if (!msg) break;
          historyPath.unshift(msg);
          tracer = msg.parent_id;
          if (!tracer && sorted.indexOf(msg) > 0) tracer = sorted[sorted.indexOf(msg) - 1].id;
        }

        const history = historyPath.map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          content: m.content,
        }));

        const defaultProvider = providers.find((p) => p.is_default) || providers[0];
        if (!defaultProvider) throw new Error('No provider');
        const ollamaEndpoint = settings.ollama_host || defaultProvider.endpoint;
        const provider = providerRegistry.createOllama(defaultProvider.id, ollamaEndpoint);

        // Same as a normal turn: Rust assembles the prompt, this only keeps
        // the cached summaries current.
        const currentSession = useSessionStore.getState().sessions.find(s => s.id === sessionId);
        if (currentSession?.project_id) {
          try {
            await refreshSiblingSummaries({
              projectId: currentSession.project_id,
              currentSessionId: sessionId,
              provider,
              modelId: settings.extraction_model || activeModelId || 'llama3',
            });
          } catch (e) {
            console.error('Could not refresh the summaries of earlier chats:', e);
          }
        }

        const state = useSessionStore.getState();
        const selectedTools = state.activeToolsBySession[sessionId] || [];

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
        setStreamingParentId(null);
        await addMessage(
          sessionId,
          'assistant',
          `Error: ${e instanceof Error ? e.message : String(e)}`,
          activeModelId || undefined,
          parentMsg.id
        );
      }
    }
  }, [sessionId, activePath, messages, providers, settings.ollama_host, settings.ollama_num_ctx, settings.extraction_model, activeModelId, setIsStreaming, setStreamingContent, setStreamingSessionId, setStreamingParentId, addMessage]);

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

    let parentId = msg.parent_id;
    if (!parentId) {
      // Fallback for legacy linear messages: the parent is the preceding message
      const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
      const idx = sorted.findIndex(m => m.id === id);
      if (idx > 0) parentId = sorted[idx - 1].id;
    }

    // Instead of overwriting, we branch out by sending a new prompt with the same parent
    await handleSend(content, undefined, parentId);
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
      if (latestAnswer && !answerBusy) saveDocumentAs(latestAnswer, suggestTitle(latestAnswer, currentSession?.title), 'docx');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [latestAnswer, answerBusy, currentSession?.title]);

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
  const modelName = activeModelId?.split(':')[0] || 'model';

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
                      <Link to={`/projects/${project.id}`} className="flex items-center gap-1.5">
                        <FolderKanban className="size-3.5" />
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
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem
                  onSelect={() => {
                    setTempTitle(currentSession.title);
                    setIsEditingTitle(true);
                  }}
                >
                  <Pencil />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={handleDeleteSession}>
                  <Trash2 />
                  Delete chat
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {activeModelId && (
            <Badge variant="outline" className="ml-1 shrink-0 font-mono font-normal text-muted-foreground">
              {modelName}
            </Badge>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <ContextIndicator sessionId={sessionId} />
          {hasMessages && !draftOpen && <SaveAsWordButton markdown={latestAnswer} title={currentSession?.title} disabled={answerBusy} />}
        </div>
      </div>

      {/* Messages / Welcome */}
      <div 
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto relative"
        onScroll={handleScroll}
      >
        {!hasMessages ? (
          <div className="flex h-full">
            <div className="flex-1 flex flex-col px-8 py-12">
              <ChatWelcome onSuggestion={(text) => handleSend(text)} />
            </div>
          </div>
        ) : (
          <div className="px-8 py-8 max-w-3xl mx-auto w-full">
            {(() => {
              const filteredPath = activePath.filter(msg => {
                if (isStreaming && streamingSessionId === sessionId && streamingParentId) {
                  const parentId = msg.parent_id || (messages.indexOf(msg) > 0 ? messages[messages.indexOf(msg) - 1].id : null);
                  if (parentId === streamingParentId && (msg.role === 'assistant' || msg.role === 'tool')) {
                    return false;
                  }
                }
                return true;
              });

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
                  const parentId = msg.parent_id || (i > 0 ? filteredPath[i - 1].id : null);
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
            {isStreaming && streamingSessionId === sessionId && (!activePath.length || activePath[activePath.length - 1].role === 'user') && (
               <AssistantMessageGroup messages={[]} streamingContent={streamingContent} messageIndex={activePath.length} />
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

      {/* The plan, which the model and the person share. Re-read after every
          step, because the model rewrites it as it works. */}
      {sessionId && (
        <TaskList
          sessionId={sessionId}
          reloadKey={`${runStatus ?? 'idle'}-${activeRun?.stepsUsed ?? 0}`}
        />
      )}

      {/* A run that has stopped to ask. Sits above the box, because the run
          will not move until it is answered and the box is where the eye is. */}
      {pendingPermission && activeRunId && (
        <PermissionPrompt runId={activeRunId} request={pendingPermission} />
      )}

      {/* What the finished run changed, and whether to keep it. */}
      {activeRunId && showChanges && <ChangesReview key={activeRunId} runId={activeRunId} />}

      {/* Chat Input */}
      <div className={`relative px-8 pb-6 ${!hasMessages ? 'pt-4' : 'pt-4'}`}>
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
          modelsLoading={modelsLoading}        />
      </div>
      </div>

    </div>
  );
}
