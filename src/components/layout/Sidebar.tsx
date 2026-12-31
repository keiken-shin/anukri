import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { isToday, isYesterday, differenceInCalendarDays } from "date-fns";
import {
  Plus,
  Search,
  MemoryIcon,
  GraphIcon,
  DraftsIcon,
  Settings,
  MoreHorizontal,
  ArchiveIcon,
  IncognitoIcon,
  WorkspaceIcon,
  ChevronRight,
  Download,
  RefreshCw,
} from "@/components/icons";
import { cn } from "@/utils";
import type { Session } from "@/types";
import { useSessionStore } from "@/stores/sessionStore";
import { useProjectStore } from "@/stores/projectStore";
import { useUiStore } from "@/stores/uiStore";
import { useUpdateStore } from "@/stores/updateStore";
import { INCOGNITO, useComposerStore } from "@/stores/composerStore";
import { ChatMenu } from "@/components/chat/ChatMenu";
import { ChosenBar } from "@/components/chat/ChosenBar";
import { Tick } from "@/components/common/ListRow";
import { useChoose } from "@/hooks/useChoose";
import { useSelectionStore } from "@/stores/selectionStore";
import { RenameInput } from "@/components/common/ItemMenu";
import { WorkspaceMenu } from "@/components/workspace/WorkspaceMenu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Kbd } from "@/components/ui/kbd";

const MOD = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

/** How many chats a project shows in the sidebar before "View all". */
const PROJECT_CHATS_SHOWN = 5;
const PROJECTS_SHOWN = 6;
/** Chats outside workspaces: this many at first, and this many more each time. */
const CHATS_SHOWN = 12;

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

/** Chats and workspaces are a step smaller than the places above them, and so is their name while it is changed. */
const LIST = "[&_input]:h-7 [&_input]:text-[13px]";
const ROW = "text-[13px]";

/** A row stays marked while its menu is open. */
const MENU_OPEN = "group-has-[>[aria-haspopup=menu][aria-expanded=true]]/menu-item:bg-sidebar-accent";

/** The three dots at the end of a row, shown while the pointer is on it. */
const dots = (label: string, className?: string) => (
  <SidebarMenuAction showOnHover aria-label={label} className={className}>
    <MoreHorizontal />
  </SidebarMenuAction>
);

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { openSearch, openSettings } = useUiStore();
  const { sessions: allSessions, incognito, updateSession } = useSessionStore();
  const { projects: allProjects, touchProject, updateProject } = useProjectStore();
  const projects = useMemo(
    () => allProjects.filter((p) => !p.archived).sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned)),
    [allProjects]
  );
  // A chat of a workspace that was put away is put away with it.
  const sessions = useMemo(() => {
    const away = new Set(allProjects.filter((p) => p.archived).map((p) => p.id));
    return allSessions.filter((s) => !s.archived && !(s.project_id && away.has(s.project_id)));
  }, [allSessions, allProjects]);
  const anyArchived = allProjects.some((p) => p.archived) || allSessions.some((s) => s.archived);
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const path = location.pathname;
  const ids = useSelectionStore((s) => s.ids);
  const { choosing, chosen, click } = useChoose();

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});

  const renameSession = (id: string, title: string | null) => {
    setEditingSessionId(null);
    if (title) void updateSession(id, { title });
  };
  const renameProject = (id: string, name: string | null) => {
    setEditingProjectId(null);
    if (name) void updateProject(id, { name });
  };

  const handleNewChat = useCallback(() => {
    navigate("/chat");
    // Already there, nothing would happen: put the cursor in the box.
    useComposerStore.getState().focus();
  }, [navigate]);

  // Ctrl+N / Cmd+N starts a new chat, and Ctrl+, opens Settings.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "n") {
        e.preventDefault();
        handleNewChat();
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleNewChat, openSettings]);

  // A project's chats live under the project; Recent holds only loose chats.
  const pinned = useMemo(() => sessions.filter((s) => s.is_pinned), [sessions]);
  const [shown, setShown] = useState(CHATS_SHOWN);
  const loose = useMemo(() => sessions.filter((s) => !s.project_id && !s.is_pinned), [sessions]);
  // The chat on the page is always in the list, however old it is.
  const recentGroups = groupByDate(loose.filter((s, i) => i < shown || path === `/chat/${s.id}`));

  // Open the project of the chat being read, so the current place is visible.
  const currentProjectId = useMemo(() => {
    const m = path.match(/^\/(?:chat|workspaces)\/([^/]+)/);
    if (!m) return null;
    if (path.startsWith("/workspaces/")) return m[1];
    return sessions.find((s) => s.id === m[1])?.project_id ?? null;
  }, [path, sessions]);

  const nav = [
    { label: "Workspaces", icon: WorkspaceIcon, to: "/workspaces", exact: true },
    { label: "Notes", icon: MemoryIcon, to: "/memory" },
    { label: "Graph", icon: GraphIcon, to: "/graph" },
    { label: "Drafts", icon: DraftsIcon, to: "/drafts" },
  ];

  const sessionItem = (s: Session) => (
    <SidebarMenuItem key={s.id}>
      {editingSessionId === s.id ? (
        <RenameInput initial={s.title} onDone={(v) => renameSession(s.id, v)} />
      ) : (
        <>
          <SidebarMenuButton
            onClick={click(s.id, () => navigate(`/chat/${s.id}`))}
            data-chat={s.id}
            aria-pressed={chosen(s.id)}
            isActive={chosen(s.id) ?? path === `/chat/${s.id}`}
            size="sm"
            className={cn(ROW, MENU_OPEN)}
          >
            {choosing && <Tick on={!!chosen(s.id)} />}
            <span>{s.title}</span>
          </SidebarMenuButton>
          {!choosing && <ChatMenu chat={s} trigger={dots(`More for ${s.title}`)} onRename={() => setEditingSessionId(s.id)} />}
        </>
      )}
    </SidebarMenuItem>
  );

  return (
    // "floating" is shadcn's own sheet-on-a-ground variant: it pads the
    // sidebar away from the window edge and rounds it, which is what every
    // other panel does. The brand and the collapse button moved to the title
    // bar, so this starts straight at the chat list.
    // shadcn pins the sidebar to the window with `fixed inset-y-0 h-svh`, so
    // without this it would cover the title bar. It starts below the bar
    // instead; `!` because those two classes set the same properties.
    <Sidebar
      collapsible="icon"
      variant="floating"
      className="top-10! h-[calc(100svh-2.5rem)]!"
    >
      <SidebarContent data-chats role="navigation" aria-label="Side bar" className="pt-2">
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
                  isActive={item.exact ? path === item.to : path.startsWith(item.to)}
                  tooltip={item.label}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
            {/* The way back to it, for as long as it is there. */}
            {incognito && (
              <SidebarMenuItem>
                <SidebarMenuButton onClick={() => navigate(`/chat/${INCOGNITO}`)} isActive={path === `/chat/${INCOGNITO}`} tooltip="Incognito chat">
                  <IncognitoIcon />
                  <span>Incognito chat</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarGroup>

        {/* No heading: right below the places, and the arrows say what they are. */}
        {!collapsed && projects.length > 0 && (
          <SidebarGroup className="arrive">
            <SidebarMenu aria-label="Workspaces" className={LIST}>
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
                              navigate(`/workspaces/${p.id}`);
                            }}
                            isActive={path === `/workspaces/${p.id}`}
                            size="sm"
                            className={cn(ROW, "pl-8", MENU_OPEN)}
                          >
                            <span>{p.name}</span>
                          </SidebarMenuButton>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuAction
                              className="right-auto left-1.5 text-muted-foreground data-[state=open]:[&>svg]:rotate-90"
                              aria-label={open ? `Hide chats in ${p.name}` : `Show chats in ${p.name}`}
                            >
                              <ChevronRight className="transition-transform" />
                            </SidebarMenuAction>
                          </CollapsibleTrigger>
                          <WorkspaceMenu workspace={p} trigger={dots(`More for ${p.name}`)} onRename={() => setEditingProjectId(p.id)} />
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
                                    onClick={click(s.id, () => navigate(`/chat/${s.id}`))}
                                    data-chat={s.id}
                                    aria-pressed={chosen(s.id)}
                                    isActive={chosen(s.id) ?? path === `/chat/${s.id}`}
                                    className={cn(ROW, "cursor-pointer row-on:has-[~[aria-haspopup=menu]]:pr-7", MENU_OPEN)}
                                  >
                                    {choosing && <Tick on={!!chosen(s.id)} />}
                                    <span>{s.title}</span>
                                  </SidebarMenuSubButton>
                                  {!choosing && (
                                    <ChatMenu
                                      chat={s}
                                      trigger={dots(`More for ${s.title}`, 'top-1 right-0')}
                                      onRename={() => setEditingSessionId(s.id)}
                                    />
                                  )}
                                </>
                              )}
                            </SidebarMenuSubItem>
                          ))}
                          {chats.length > PROJECT_CHATS_SHOWN && (
                            <SidebarMenuSubItem>
                              <SidebarMenuSubButton
                                onClick={() => navigate(`/workspaces/${p.id}`)}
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
                  <SidebarMenuButton onClick={() => navigate("/workspaces")} className="text-xs text-muted-foreground">
                    All {projects.length} workspaces
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroup>
        )}

        {!collapsed && pinned.length > 0 && (
          <SidebarGroup className="arrive">
            <SidebarGroupLabel>Pinned</SidebarGroupLabel>
            <SidebarMenu className={LIST}>{pinned.map(sessionItem)}</SidebarMenu>
          </SidebarGroup>
        )}

        {!collapsed &&
          recentGroups.map((g, i) => (
            <SidebarGroup key={g.label} className={cn("arrive", i > 0 && "pt-0")}>
              <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
              <SidebarMenu className={LIST}>{g.items.map(sessionItem)}</SidebarMenu>
            </SidebarGroup>
          ))}
        {!collapsed && loose.length > CHATS_SHOWN && (
          <SidebarGroup className="pt-0">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={() => setShown(loose.length > shown ? shown + CHATS_SHOWN : CHATS_SHOWN)}
                  className="text-xs text-muted-foreground"
                >
                  {loose.length > shown ? 'Show more' : 'Show less'}
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border">
        {ids && !collapsed ? (
          <ChosenBar ids={ids} />
        ) : (
          <SidebarMenu>
            {anyArchived && (
              <SidebarMenuItem>
                <SidebarMenuButton onClick={() => navigate("/archive")} isActive={path === "/archive"} tooltip="Archive">
                  <ArchiveIcon />
                  <span>Archive</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <NewVersion />
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => openSettings()} tooltip="Settings">
                <Settings />
                <span>Settings</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}

/** Stands above Settings while there is a newer Anukri, and goes on with one press at a time. */
function NewVersion() {
  const { step, version, part, get, restart } = useUpdateStore();
  if (step !== "there" && step !== "getting" && step !== "ready") return null;
  const says = step === "there" ? `Get version ${version}` : step === "ready" ? "Restart to update" : `Getting it, ${Math.round(part * 100)}%`;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        onClick={() => void (step === "ready" ? restart() : get())}
        aria-disabled={step === "getting"}
        tooltip={says}
        className="text-primary tabular-nums hover:text-primary"
      >
        {step === "ready" ? <RefreshCw /> : <Download />}
        <span>{says}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
