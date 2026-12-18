import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { isToday, isYesterday, differenceInCalendarDays } from "date-fns";
import {
  Plus,
  Search,
  Brain,
  Network,
  Settings,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  FolderKanban,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/utils";
import type { Session } from "@/types";
import { useSessionStore } from "@/stores/sessionStore";
import { useProjectStore } from "@/stores/projectStore";
import { useUiStore } from "@/stores/uiStore";
import { useConfirmStore } from "@/stores/confirmStore";
import { AnukriMark } from "@/components/brand/AnukriMark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Kbd } from "@/components/ui/kbd";
import { Button } from "@/components/ui/button";
import { CUSTOM_TITLE_BAR } from "./TitleBar";

const MOD = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

/** How many chats a project shows in the sidebar before "View all". */
const PROJECT_CHATS_SHOWN = 5;
const PROJECTS_SHOWN = 6;

/** Chats outside projects, grouped by when they were last used. */
function groupByDate(sessions: Session[]) {
  const groups: { label: string; items: Session[] }[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Previous 7 days", items: [] },
    { label: "Previous 30 days", items: [] },
    { label: "Older", items: [] },
  ];
  const now = new Date();
  for (const s of sessions) {
    const d = new Date(s.updated_at);
    const days = differenceInCalendarDays(now, d);
    const i = isToday(d) ? 0 : isYesterday(d) ? 1 : days <= 7 ? 2 : days <= 30 ? 3 : 4;
    groups[i].items.push(s);
  }
  return groups.filter((g) => g.items.length > 0);
}

/** Inline rename field used by chats and projects. */
function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <SidebarInput
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(value);
        if (e.key === "Escape") onDone(null);
      }}
      onBlur={() => onDone(value)}
      autoFocus
      aria-label="New name"
      className="h-8"
    />
  );
}

function ItemActions({
  label,
  onRename,
  onDelete,
  pinned,
  onTogglePin,
  className,
}: {
  label: string;
  onRename: () => void;
  onDelete: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  className?: string;
}) {
  const renaming = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuAction showOnHover aria-label={label} className={className}>
          <MoreHorizontal />
        </SidebarMenuAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        className="w-44"
        // Keep focus in the rename field instead of returning it to the menu button.
        onCloseAutoFocus={(e) => {
          if (renaming.current) e.preventDefault();
          renaming.current = false;
        }}
      >
        {onTogglePin && (
          <DropdownMenuItem onSelect={onTogglePin}>
            {pinned ? <PinOff /> : <Pin />}
            {pinned ? "Unpin" : "Pin"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => {
            renaming.current = true;
            onRename();
          }}
        >
          <Pencil />
          Rename
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Brand() {
  const navigate = useNavigate();
  const { state, toggleSidebar } = useSidebar();

  if (state === "collapsed") {
    // Collapsed: the mark, which turns into the expand button on hover.
    return (
      <div className="group/brand relative size-8">
        <AnukriMark className="absolute inset-0.5 size-7 transition-opacity group-hover/brand:opacity-0 group-has-focus-visible/brand:opacity-0" />
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          className="absolute inset-0 opacity-0 group-hover/brand:opacity-100 focus-visible:opacity-100"
          title={`Expand sidebar (${MOD} B)`}
          aria-label="Expand sidebar"
        >
          <PanelLeftOpen />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        variant="ghost"
        onClick={() => navigate("/")}
        className="h-auto min-w-0 justify-start gap-2.5 px-1 py-1 hover:bg-transparent"
        aria-label="Anukri home"
      >
        <AnukriMark className="size-7 shrink-0" />
        <span className="flex flex-col items-start leading-none">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">anukri</span>
          <span className="mt-1 text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Local · Private
          </span>
        </span>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={toggleSidebar}
        className="size-7 text-muted-foreground"
        title={`Collapse sidebar (${MOD} B)`}
        aria-label="Collapse sidebar"
      >
        <PanelLeftClose />
      </Button>
    </div>
  );
}

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { openSearch, openSettings } = useUiStore();
  const { sessions, updateSession, deleteSession } = useSessionStore();
  const { projects, touchProject, updateProject, deleteProject } = useProjectStore();
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const path = location.pathname;

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});

  const renameSession = async (id: string, value: string | null) => {
    const title = value?.trim();
    if (title && title !== sessions.find((s) => s.id === id)?.title) {
      await updateSession(id, { title });
    }
    setEditingSessionId(null);
  };

  const removeSession = async (id: string) => {
    const yes = await useConfirmStore.getState().confirm({
      title: "Delete chat?",
      message: "The chat and all its messages are deleted. You cannot undo this.",
      kind: "warning",
    });
    if (!yes) return;
    await deleteSession(id);
    if (path === `/chat/${id}`) navigate("/");
  };

  const renameProject = async (id: string, value: string | null) => {
    const name = value?.trim();
    if (name && name !== projects.find((p) => p.id === id)?.name) {
      await updateProject(id, { name });
    }
    setEditingProjectId(null);
  };

  const removeProject = async (id: string) => {
    const yes = await useConfirmStore.getState().confirm({
      title: "Delete project?",
      message: "The project, its files and its settings are deleted. Its chats are kept and move to Recent.",
      kind: "warning",
    });
    if (!yes) return;
    if (path.startsWith(`/projects/${id}`)) navigate("/projects");
    await deleteProject(id);
  };

  const handleNewChat = useCallback(() => navigate("/chat"), [navigate]);

  // Ctrl+N / Cmd+N starts a new chat.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "n") {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleNewChat]);

  // A project's chats live under the project; Recent holds only loose chats.
  const pinned = useMemo(() => sessions.filter((s) => s.is_pinned), [sessions]);
  const recentGroups = useMemo(
    () => groupByDate(sessions.filter((s) => !s.project_id && !s.is_pinned)),
    [sessions]
  );

  // Open the project of the chat being read, so the current place is visible.
  const currentProjectId = useMemo(() => {
    const m = path.match(/^\/(?:chat|projects)\/([^/]+)/);
    if (!m) return null;
    if (path.startsWith("/projects/")) return m[1];
    return sessions.find((s) => s.id === m[1])?.project_id ?? null;
  }, [path, sessions]);

  const nav = [
    { label: "Projects", icon: FolderKanban, to: "/projects", exact: true },
    { label: "Memories", icon: Brain, to: "/memories" },
    { label: "Knowledge Graph", icon: Network, to: "/knowledge-graph" },
  ];

  const sessionItem = (s: Session) => (
    <SidebarMenuItem key={s.id}>
      {editingSessionId === s.id ? (
        <RenameInput initial={s.title} onDone={(v) => renameSession(s.id, v)} />
      ) : (
        <>
          <SidebarMenuButton onClick={() => navigate(`/chat/${s.id}`)} isActive={path === `/chat/${s.id}`}>
            <span className="truncate">{s.title}</span>
          </SidebarMenuButton>
          <ItemActions
            label="Chat actions"
            pinned={s.is_pinned}
            onTogglePin={() => updateSession(s.id, { is_pinned: !s.is_pinned })}
            onRename={() => setEditingSessionId(s.id)}
            onDelete={() => removeSession(s.id)}
          />
        </>
      )}
    </SidebarMenuItem>
  );

  return (
    <Sidebar collapsible="icon">
      {/* The header's empty space moves the window too, like a title bar. */}
      <SidebarHeader
        data-tauri-drag-region={CUSTOM_TITLE_BAR || undefined}
        className={cn("pt-4 pb-3", collapsed ? "items-center px-2" : "px-3")}
      >
        <Brand />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup className="pt-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={handleNewChat} tooltip="New chat" className="group/kbd font-medium">
                <Plus />
                <span>New chat</span>
                <Kbd className="ml-auto opacity-0 transition-opacity group-hover/kbd:opacity-100">{MOD} N</Kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={openSearch} tooltip="Search" className="group/kbd">
                <Search />
                <span>Search</span>
                <Kbd className="ml-auto opacity-0 transition-opacity group-hover/kbd:opacity-100">{MOD} K</Kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {nav.map((item) => (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  onClick={() => navigate(item.to)}
                  isActive={item.exact ? path === item.to || path === "/" : path.startsWith(item.to)}
                  tooltip={item.label}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>

        {!collapsed && pinned.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Pinned</SidebarGroupLabel>
            <SidebarMenu>{pinned.map(sessionItem)}</SidebarMenu>
          </SidebarGroup>
        )}

        {!collapsed && projects.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Projects</SidebarGroupLabel>
            <SidebarMenu>
              {projects.slice(0, PROJECTS_SHOWN).map((p) => {
                const chats = sessions.filter((s) => s.project_id === p.id);
                const open = openProjects[p.id] ?? p.id === currentProjectId;
                return (
                  <Collapsible
                    key={p.id}
                    asChild
                    open={open}
                    onOpenChange={(o) => setOpenProjects((m) => ({ ...m, [p.id]: o }))}
                  >
                    <SidebarMenuItem>
                      {editingProjectId === p.id ? (
                        <RenameInput initial={p.name} onDone={(v) => renameProject(p.id, v)} />
                      ) : (
                        <>
                          <SidebarMenuButton
                            onClick={() => {
                              touchProject(p.id);
                              navigate(`/projects/${p.id}`);
                            }}
                            isActive={path === `/projects/${p.id}`}
                            className="pl-8"
                          >
                            <span className="truncate">{p.name}</span>
                          </SidebarMenuButton>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuAction
                              className="right-auto left-1.5 text-muted-foreground data-[state=open]:[&>svg]:rotate-90"
                              aria-label={open ? `Hide chats in ${p.name}` : `Show chats in ${p.name}`}
                            >
                              <ChevronRight className="transition-transform" />
                            </SidebarMenuAction>
                          </CollapsibleTrigger>
                          <ItemActions
                            label="Project actions"
                            onRename={() => setEditingProjectId(p.id)}
                            onDelete={() => removeProject(p.id)}
                          />
                        </>
                      )}
                      <CollapsibleContent>
                        <SidebarMenuSub className="mr-0 pr-0">
                          {chats.length === 0 && (
                            <SidebarMenuSubItem>
                              <span className="block px-2 py-1 text-xs text-muted-foreground">No chats yet</span>
                            </SidebarMenuSubItem>
                          )}
                          {chats.slice(0, PROJECT_CHATS_SHOWN).map((s) => (
                            <SidebarMenuSubItem key={s.id} className="group/menu-item relative">
                              {editingSessionId === s.id ? (
                                <RenameInput initial={s.title} onDone={(v) => renameSession(s.id, v)} />
                              ) : (
                                <>
                                  <SidebarMenuSubButton
                                    onClick={() => navigate(`/chat/${s.id}`)}
                                    isActive={path === `/chat/${s.id}`}
                                    className="cursor-pointer pr-7"
                                  >
                                    <span className="truncate">{s.title}</span>
                                  </SidebarMenuSubButton>
                                  <ItemActions
                                    label="Chat actions"
                                    className="top-1 right-0"
                                    onRename={() => setEditingSessionId(s.id)}
                                    onDelete={() => removeSession(s.id)}
                                  />
                                </>
                              )}
                            </SidebarMenuSubItem>
                          ))}
                          {chats.length > PROJECT_CHATS_SHOWN && (
                            <SidebarMenuSubItem>
                              <SidebarMenuSubButton
                                onClick={() => navigate(`/projects/${p.id}`)}
                                className="cursor-pointer text-xs text-muted-foreground"
                              >
                                View all {chats.length} chats
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          )}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}
              {projects.length > PROJECTS_SHOWN && (
                <SidebarMenuItem>
                  <SidebarMenuButton onClick={() => navigate("/projects")} className="text-xs text-muted-foreground">
                    All {projects.length} projects
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroup>
        )}

        {!collapsed &&
          recentGroups.map((g, i) => (
            <SidebarGroup key={g.label} className={cn(i > 0 && "pt-0")}>
              <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
              <SidebarMenu>{g.items.map(sessionItem)}</SidebarMenu>
            </SidebarGroup>
          ))}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={openSettings} tooltip="Settings">
              <Settings />
              <span>Settings</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
