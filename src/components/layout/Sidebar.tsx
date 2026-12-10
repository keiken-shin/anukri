import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Plus,
  Search,
  MessageSquare,
  Brain,
  Network,
  Cpu,
  Settings,
  MoreHorizontal,
  Pencil,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  FolderKanban,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/utils";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Button } from "@/components/ui/button";

const MOD = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

/** Inline rename field used by sessions and projects. */
function RenameInput({
  initial,
  onDone,
  className,
}: {
  initial: string;
  onDone: (value: string | null) => void;
  className?: string;
}) {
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
      className={cn("h-7", className)}
    />
  );
}

function ItemActions({
  label,
  onRename,
  onDelete,
  sub,
}: {
  label: string;
  onRename: () => void;
  onDelete: () => void;
  sub?: boolean;
}) {
  const renaming = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuAction
          showOnHover
          aria-label={label}
          title={label}
          className={cn(sub && "top-1 right-0")}
        >
          <MoreHorizontal />
        </SidebarMenuAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        className="w-40"
        // Keep focus in the rename field instead of returning it to the menu button.
        onCloseAutoFocus={(e) => {
          if (renaming.current) e.preventDefault();
          renaming.current = false;
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            renaming.current = true;
            onRename();
          }}
        >
          <Pencil />
          Rename
        </DropdownMenuItem>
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
  const collapsed = state === "collapsed";

  if (collapsed) {
    // Collapsed: the mark, which turns into the expand button on hover.
    return (
      <div className="group/brand relative flex size-8 items-center justify-center">
        <button
          onClick={() => navigate("/")}
          className="flex items-center justify-center transition-opacity group-hover/brand:opacity-0"
          aria-label="Anukri home"
        >
          <AnukriMark className="size-7" />
        </button>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          className="absolute inset-0 size-8 opacity-0 group-hover/brand:opacity-100 focus-visible:opacity-100"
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
      <button
        onClick={() => navigate("/")}
        className="flex min-w-0 items-center gap-2.5 rounded-md text-left"
        aria-label="Anukri home"
      >
        <AnukriMark className="size-7 shrink-0" />
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">
            anukri
          </span>
          <span className="mt-1 text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Local · Private
          </span>
        </span>
      </button>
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
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);

  const handleSaveRename = async (id: string, value: string | null) => {
    const title = value?.trim();
    if (title && title !== sessions.find((s) => s.id === id)?.title) {
      await updateSession(id, { title });
    }
    setEditingSessionId(null);
  };

  const handleDeleteSession = async (id: string) => {
    const yes = await useConfirmStore.getState().confirm({
      title: "Delete Session",
      message: "Are you sure you want to delete this session? This action cannot be undone.",
      kind: "warning",
    });
    if (yes) {
      await deleteSession(id);
      if (path === `/chat/${id}`) {
        navigate("/");
      }
    }
  };

  const handleSaveProjectRename = async (id: string, value: string | null) => {
    const name = value?.trim();
    if (name && name !== projects.find((p) => p.id === id)?.name) {
      await updateProject(id, { name });
    }
    setEditingProjectId(null);
  };

  const handleDeleteProject = async (id: string) => {
    const yes = await useConfirmStore.getState().confirm({
      title: "Delete Project",
      message: "Are you sure you want to delete this project? Its sessions are kept as loose chats.",
      kind: "warning",
    });
    if (yes) {
      if (path === `/projects/${id}`) {
        navigate("/projects");
      }
      await deleteProject(id);
    }
  };

  const isActive = (route: string) => {
    if (route === "/") return path === "/" || path.startsWith("/chat");
    return path.startsWith(route);
  };

  const handleNewChat = useCallback(() => {
    navigate("/chat");
  }, [navigate]);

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

  const recentSessions = sessions.slice(0, 4);

  const nav = [
    { label: "Projects", icon: FolderKanban, to: "/projects" },
    { label: "Sessions", icon: MessageSquare, to: "/sessions" },
    { label: "Memories", icon: Brain, to: "/memories" },
    { label: "Knowledge Graph", icon: Network, to: "/knowledge-graph" },
    { label: "Models", icon: Cpu, to: "/models" },
    // Pipelines is hidden while the agent loop takes over its job (decision D8).
  ];

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className={cn("pt-4 pb-3", collapsed ? "items-center px-2" : "px-3")}>
        <Brand />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup className="pt-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={handleNewChat} tooltip="New Chat" className="group/kbd font-medium">
                <Plus />
                <span>New Chat</span>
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
                  isActive={isActive(item.to)}
                  tooltip={item.label}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>

        {/* Projects (pinned + recent), each expandable to its sessions */}
        {!collapsed && projects.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Projects</SidebarGroupLabel>
            <SidebarMenu>
              {projects.slice(0, 5).map((p) => {
                const projectSessions = sessions.filter((s) => s.project_id === p.id);
                const isExpanded = expandedProjectId === p.id;

                return (
                  <SidebarMenuItem key={p.id}>
                    {editingProjectId === p.id ? (
                      <RenameInput
                        initial={p.name}
                        onDone={(v) => handleSaveProjectRename(p.id, v)}
                      />
                    ) : (
                      <>
                        <SidebarMenuButton
                          onClick={() => {
                            touchProject(p.id);
                            navigate(`/projects/${p.id}`);
                          }}
                          isActive={path === `/projects/${p.id}`}
                          className="pl-7"
                        >
                          <span className="truncate">{p.name}</span>
                        </SidebarMenuButton>
                        <button
                          onClick={() => setExpandedProjectId(isExpanded ? null : p.id)}
                          className="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                          aria-label={isExpanded ? "Collapse" : "Expand"}
                          aria-expanded={isExpanded}
                        >
                          <ChevronRight
                            className={cn("size-3.5 transition-transform", isExpanded && "rotate-90")}
                          />
                        </button>
                        <ItemActions
                          label="Project actions"
                          onRename={() => setEditingProjectId(p.id)}
                          onDelete={() => handleDeleteProject(p.id)}
                        />
                      </>
                    )}

                    {isExpanded && (
                      <SidebarMenuSub className="mr-0 pr-0">
                        {projectSessions.slice(0, 3).map((s) => (
                          <SidebarMenuSubItem key={s.id} className="group/menu-item">
                            {editingSessionId === s.id ? (
                              <RenameInput
                                initial={s.title}
                                onDone={(v) => handleSaveRename(s.id, v)}
                              />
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
                                  sub
                                  label="Session actions"
                                  onRename={() => setEditingSessionId(s.id)}
                                  onDelete={() => handleDeleteSession(s.id)}
                                />
                              </>
                            )}
                          </SidebarMenuSubItem>
                        ))}
                        {projectSessions.length > 3 && (
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              onClick={() => navigate(`/projects/${p.id}`)}
                              className="cursor-pointer text-xs text-muted-foreground"
                            >
                              View all {projectSessions.length} sessions
                              <ChevronRight />
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        )}
                      </SidebarMenuSub>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        )}

        {/* Recent sessions */}
        {!collapsed && recentSessions.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Recent</SidebarGroupLabel>
            <SidebarMenu>
              {recentSessions.map((session) => (
                <SidebarMenuItem key={session.id}>
                  {editingSessionId === session.id ? (
                    <RenameInput
                      initial={session.title}
                      onDone={(v) => handleSaveRename(session.id, v)}
                    />
                  ) : (
                    <>
                      <SidebarMenuButton
                        onClick={() => navigate(`/chat/${session.id}`)}
                        isActive={path === `/chat/${session.id}`}
                      >
                        <span className="truncate">{session.title}</span>
                      </SidebarMenuButton>
                      <ItemActions
                        label="Session actions"
                        onRename={() => setEditingSessionId(session.id)}
                        onDelete={() => handleDeleteSession(session.id)}
                      />
                    </>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )}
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
