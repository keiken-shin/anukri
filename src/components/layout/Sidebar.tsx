import React, { useState, useEffect, useRef, useCallback } from "react";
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
  Edit2,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  FolderKanban,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/utils";
import { useSessionStore } from "@/stores/sessionStore";
import { useProviderStore } from "@/stores/providerStore";
import { useProjectStore } from "@/stores/projectStore";
import { useUiStore } from "@/stores/uiStore";
import { truncate } from "@/utils";
import { useConfirmStore } from "@/stores/confirmStore";

interface NavItemProps {
  icon: React.ReactNode;
  label: string;
  to?: string;
  onClick?: () => void;
  active?: boolean;
  shortcut?: string;
  className?: string;
}

function NavItem({
  icon,
  label,
  to,
  onClick,
  active,
  shortcut,
  className,
}: NavItemProps) {
  const navigate = useNavigate();
  const { sidebarCollapsed } = useUiStore();

  const handleClick = () => {
    if (onClick) onClick();
    else if (to) navigate(to);
  };

  return (
    <button
      onClick={handleClick}
      title={sidebarCollapsed ? label : undefined}
      className={cn(
        "w-full flex items-center rounded-md text-sm transition-colors group cursor-pointer",
        sidebarCollapsed ? "justify-center px-0 py-2.5" : "justify-between px-3 py-2",
        active
          ? "bg-[var(--color-verdant-active)] text-[var(--color-verdant-primary)] font-medium"
          : "text-[var(--color-verdant-text)] hover:bg-[var(--color-verdant-hover)]",
        className,
      )}
    >
      <div className={cn("flex items-center", sidebarCollapsed ? "justify-center" : "gap-3")}>
        <span
          className={cn(
            "h-4 w-4 shrink-0",
            active ? "text-[var(--color-verdant-primary)]" : "text-zinc-500",
          )}
        >
          {icon}
        </span>
        {!sidebarCollapsed && <span>{label}</span>}
      </div>
      {!sidebarCollapsed && shortcut && (
        <span className="text-[11px] text-zinc-400 font-mono opacity-0 group-hover:opacity-100 transition-opacity duration-150">
          {shortcut}
        </span>
      )}
    </button>
  );
}

// Verdant logo component matching the SVG in design assets
function VerdantLogo() {
  return (
    <svg
      width="34"
      height="34"
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M24 39.2696V39.7801C26.6717 39.7801 28.5641 41.9354 29.1764 43.0131C36.5556 58.2892 39.8716 67.321 46.5424 83C50.1603 73.8682 57.6633 54.856 58.732 51.8613C60.0678 48.1178 63.0735 45.3953 64.0754 44.5445C65.0772 43.6937 70.2536 39.7801 73.4263 34.8456C75.9644 30.8979 76.1536 21.9703 75.931 18C75.4957 19.3535 72.0187 21.0856 64.0754 25.3168C55.899 29.672 56.6725 39.5532 57.7301 43.3534C60.4018 35.1859 66.8584 31.2155 69.7527 30.2513C68.8065 30.9319 66.1459 33.178 63.0735 36.7173C59.3806 40.9712 59.3999 45.2251 56.7282 51.8613L49.715 69.3874C46.1528 61.6169 38.8947 45.4634 38.3603 43.0131C37.826 40.5628 40.5867 39.8368 42.0339 39.7801V39.2696H24Z"
        fill="#99B085"
      />
    </svg>
  );
}

export function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { openSearch, toggleSidebar, sidebarCollapsed, openSettings } = useUiStore();
  const { sessions, createSession, updateSession, deleteSession } =
    useSessionStore();
  const { isConnected, providers } = useProviderStore();
  const { projects, touchProject, updateProject, deleteProject } = useProjectStore();

  const path = location.pathname;

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [activeMenuSessionId, setActiveMenuSessionId] = useState<string | null>(
    null,
  );
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editProjectName, setEditProjectName] = useState("");
  const [activeMenuProjectId, setActiveMenuProjectId] = useState<string | null>(null);
  const [logoHovered, setLogoHovered] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setActiveMenuSessionId(null);
        setActiveMenuProjectId(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSaveRename = async (id: string) => {
    if (
      editTitle.trim() &&
      editTitle.trim() !== sessions.find((s) => s.id === id)?.title
    ) {
      await updateSession(id, { title: editTitle.trim() });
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

  const handleSaveProjectRename = async (id: string) => {
    if (
      editProjectName.trim() &&
      editProjectName.trim() !== projects.find((p) => p.id === id)?.name
    ) {
      await updateProject(id, { name: editProjectName.trim() });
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
    navigate('/chat');
  }, [navigate]);

  // Keyboard shortcut listener for New Chat (Cmd+N / Ctrl+N)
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

  // Get the 4 most recent sessions for sidebar "RECENT"
  const recentSessions = sessions.slice(0, 4);

  // Provider status display
  const defaultProvider = providers.find((p) => p.is_default) || providers[0];

  return (
    <aside 
      className={cn(
        "flex flex-col shrink-0 bg-[var(--color-verdant-sidebar-bg)] border-r border-[var(--color-verdant-border)] h-full transition-all duration-200 ease-in-out overflow-x-hidden",
        sidebarCollapsed ? "w-14" : "w-[210px]"
      )}
    >
      {/* Header */}
      {sidebarCollapsed ? (
        <div 
          className="pt-5 pb-4 flex items-center justify-center px-0"
          onMouseEnter={() => setLogoHovered(true)}
          onMouseLeave={() => setLogoHovered(false)}
        >
          <div className="flex items-center justify-center w-[34px] h-[34px] shrink-0">
            {logoHovered ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSidebar();
                }}
                className="p-1.5 rounded hover:bg-[var(--color-verdant-hover)] text-zinc-500 hover:text-zinc-800 transition-colors cursor-pointer"
                title="Expand sidebar"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            ) : (
              <div className="cursor-pointer" onClick={() => navigate("/")}>
                <VerdantLogo />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="px-4 pt-5 pb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => navigate("/")}
              className="cursor-pointer shrink-0 hover:opacity-80 transition-opacity"
            >
              <VerdantLogo />
            </button>
            <button
              onClick={() => navigate("/")}
              className="flex flex-col items-start leading-tight hover:opacity-80 transition-opacity text-left"
            >
              <div className="text-sm font-semibold text-zinc-900">Verdant</div>
              <div className="text-[9px] font-semibold tracking-widest uppercase text-zinc-400">
                LOCAL · PRIVATE
              </div>
            </button>
          </div>
          <button
            onClick={toggleSidebar}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-600 hover:bg-[var(--color-verdant-hover)] transition-colors cursor-pointer shrink-0"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation */}
      <nav className={cn("flex-1 space-y-0.5 overflow-y-auto", sidebarCollapsed ? "px-1" : "px-2")}>
        {/* New Chat */}
        <NavItem
          icon={<Plus className="h-4 w-4" />}
          label="New Chat"
          onClick={handleNewChat}
          shortcut="⌘N"
          className="font-medium"
        />

        {/* Search */}
        <NavItem
          icon={<Search className="h-4 w-4" />}
          label="Search"
          onClick={openSearch}
          shortcut="⌘K"
        />

        {/* Projects */}
        <NavItem
          icon={<FolderKanban className="h-4 w-4" />}
          label="Projects"
          to="/projects"
          active={isActive("/projects")}
        />

        {/* Sessions */}
        <NavItem
          icon={<MessageSquare className="h-4 w-4" />}
          label="Sessions"
          to="/sessions"
          active={isActive("/sessions")}
        />

        {/* Memories */}
        <NavItem
          icon={<Brain className="h-4 w-4" />}
          label="Memories"
          to="/memories"
          active={isActive("/memories")}
        />

        {/* Knowledge Graph */}
        <NavItem
          icon={<Network className="h-4 w-4" />}
          label="Knowledge Graph"
          to="/knowledge-graph"
          active={isActive("/knowledge-graph")}
        />

        {/* Models */}
        <NavItem
          icon={<Cpu className="h-4 w-4" />}
          label="Models"
          to="/models"
          active={isActive("/models")}
        />

        {/*
          Pipelines is hidden while the agent loop takes over its job
          (decision D8). The page and its editor are untouched on disk.
        */}

        {/* Projects (pinned + recent), each expandable to its sessions */}
        {!sidebarCollapsed && projects.length > 0 && (
          <div className="pt-5 pb-1">
            <div className="px-3 pb-2">
              <span className="section-label">Projects</span>
            </div>
            <div className="space-y-0.5">
              {projects.slice(0, 5).map((p) => {
                const projectSessions = sessions.filter((s) => s.project_id === p.id);
                const isExpanded = expandedProjectId === p.id;
                const isProjectActive = path === `/projects/${p.id}`;
                const isEditing = editingProjectId === p.id;
                const isMenuOpen = activeMenuProjectId === p.id;

                return (
                  <div key={p.id}>
                    <div className="relative group w-full flex items-center px-1">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editProjectName}
                          onChange={(e) => setEditProjectName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveProjectRename(p.id);
                            if (e.key === "Escape") setEditingProjectId(null);
                          }}
                          onBlur={() => handleSaveProjectRename(p.id)}
                          autoFocus
                          className="flex-1 ml-6 mr-7 px-2 py-1 text-xs border border-zinc-200 rounded bg-white outline-none focus:border-zinc-300 text-zinc-800 font-normal"
                        />
                      ) : (
                        <>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedProjectId(isExpanded ? null : p.id);
                            }}
                            className="absolute left-2.5 z-10 p-0.5 text-[var(--color-verdant-muted)] hover:text-[var(--color-verdant-text)] shrink-0 cursor-pointer"
                            aria-label={isExpanded ? "Collapse" : "Expand"}
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            onClick={() => {
                              touchProject(p.id);
                              navigate(`/projects/${p.id}`);
                            }}
                            className={cn(
                              "w-full text-left pl-6 pr-7 py-1.5 rounded text-sm transition-colors truncate cursor-pointer",
                              isProjectActive
                                ? "bg-[var(--color-verdant-active)] text-[var(--color-verdant-primary)] font-medium"
                                : "text-[var(--color-verdant-text)] hover:bg-[var(--color-verdant-hover)] hover:text-zinc-800",
                            )}
                          >
                            {truncate(p.name, 20)}
                          </button>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuProjectId(
                                isMenuOpen ? null : p.id,
                              );
                            }}
                            className={cn(
                              "absolute right-2 p-1 rounded hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-muted)] hover:text-[var(--color-verdant-text)] transition-all shrink-0 cursor-pointer",
                              isMenuOpen
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100",
                            )}
                            title="Project actions"
                            aria-label="Project actions"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>

                          {isMenuOpen && (
                            <div
                              ref={menuRef}
                              className="absolute top-full right-2 mt-1 w-48 bg-[var(--color-verdant-surface)] rounded shadow-lg border border-[var(--color-verdant-border)] py-1 z-50 text-[11px]"
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditProjectName(p.name);
                                  setEditingProjectId(p.id);
                                  setActiveMenuProjectId(null);
                                }}
                                className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-text)] hover:text-[var(--color-verdant-accent)] transition-colors cursor-pointer"
                              >
                                <Edit2 className="h-3 w-3 shrink-0" />
                                <span>Rename</span>
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteProject(p.id);
                                  setActiveMenuProjectId(null);
                                }}
                                className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-red-50 text-red-600 hover:text-red-700 transition-colors cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3 shrink-0" />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    {isExpanded && (
                      <div className="mt-0.5 mb-2 space-y-0.5">
                        {projectSessions.slice(0, 3).map((s) => {
                          const isEditing = editingSessionId === s.id;
                          const isMenuOpen = activeMenuSessionId === `project-${s.id}`;
                          const isSessionActive = path === `/chat/${s.id}`;

                          return (
                            <div key={s.id} className="relative group w-full flex items-center pr-1">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleSaveRename(s.id);
                                    if (e.key === "Escape") setEditingSessionId(null);
                                  }}
                                  onBlur={() => handleSaveRename(s.id)}
                                  autoFocus
                                  className="w-full ml-6 px-2 py-1 text-[13px] border border-zinc-200 rounded bg-white outline-none focus:border-zinc-300 text-zinc-800 font-normal"
                                />
                              ) : (
                                <>
                                  <button
                                    onClick={() => navigate(`/chat/${s.id}`)}
                                    className={cn(
                                      "w-full text-left pl-8 pr-6 py-1.5 rounded-md text-[13px] transition-colors truncate cursor-pointer",
                                      isSessionActive
                                        ? "bg-[var(--color-verdant-active)] text-[var(--color-verdant-primary)] font-medium"
                                        : "text-zinc-500 hover:bg-[var(--color-verdant-hover)] hover:text-zinc-800",
                                    )}
                                  >
                                    {truncate(s.title, 22)}
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveMenuSessionId(isMenuOpen ? null : `project-${s.id}`);
                                    }}
                                    className={cn(
                                      "absolute right-1 p-1 rounded hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-muted)] hover:text-[var(--color-verdant-text)] transition-all shrink-0 cursor-pointer",
                                      isMenuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                                    )}
                                    title="Session actions"
                                  >
                                    <MoreHorizontal className="h-3.5 w-3.5" />
                                  </button>

                                  {isMenuOpen && (
                                    <div
                                      ref={menuRef}
                                      className="absolute top-full right-2 mt-1 w-48 bg-[var(--color-verdant-surface)] rounded shadow-lg border border-[var(--color-verdant-border)] py-1 z-50 text-[11px]"
                                    >
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditTitle(s.title);
                                          setEditingSessionId(s.id);
                                          setActiveMenuSessionId(null);
                                        }}
                                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-text)] hover:text-[var(--color-verdant-accent)] transition-colors cursor-pointer"
                                      >
                                        <Edit2 className="h-3 w-3 shrink-0" />
                                        <span>Rename</span>
                                      </button>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDeleteSession(s.id);
                                          setActiveMenuSessionId(null);
                                        }}
                                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-red-50 text-red-600 hover:text-red-700 transition-colors cursor-pointer"
                                      >
                                        <Trash2 className="h-3 w-3 shrink-0" />
                                        <span>Delete</span>
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                        {projectSessions.length > 3 && (
                          <button
                            onClick={() => navigate(`/projects/${p.id}`)}
                            className="w-full text-left pl-8 pr-2 py-1.5 rounded-md text-[12px] font-medium text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 transition-colors cursor-pointer flex items-center gap-1"
                          >
                            View all {projectSessions.length} sessions <ChevronRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent Sessions */}
        {recentSessions.length > 0 && !sidebarCollapsed && (
          <div className="pt-5 pb-1">
            <div className="px-3 pb-2">
              <span className="section-label">Recent</span>
            </div>
            <div className="space-y-0.5">
              {recentSessions.map((session) => {
                const isEditing = editingSessionId === session.id;
                const isMenuOpen = activeMenuSessionId === `recent-${session.id}`;
                const isSessionActive = path === `/chat/${session.id}`;

                return (
                  <div
                    key={session.id}
                    className="relative group w-full flex items-center px-1"
                  >
                    {isEditing ? (
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSaveRename(session.id);
                          if (e.key === "Escape") setEditingSessionId(null);
                        }}
                        onBlur={() => handleSaveRename(session.id)}
                        autoFocus
                        className="w-full px-2 py-1 text-xs border border-zinc-200 rounded bg-white outline-none focus:border-zinc-300 text-zinc-800 font-normal"
                      />
                    ) : (
                      <>
                        <button
                          onClick={() => navigate(`/chat/${session.id}`)}
                          className={cn(
                            "w-full text-left pl-2 pr-7 py-1.5 rounded text-sm transition-colors truncate cursor-pointer",
                            isSessionActive
                              ? "bg-[var(--color-verdant-active)] text-[var(--color-verdant-primary)] font-medium"
                              : "text-[var(--color-verdant-text)] hover:bg-[var(--color-verdant-hover)] hover:text-zinc-800",
                          )}
                        >
                          {truncate(session.title, 22)}
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMenuSessionId(
                              isMenuOpen ? null : `recent-${session.id}`,
                            );
                          }}
                          className={cn(
                            "absolute right-2 p-1 rounded hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-muted)] hover:text-[var(--color-verdant-text)] transition-all shrink-0 cursor-pointer",
                            isMenuOpen
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100",
                          )}
                          title="Session actions"
                          aria-label="Session actions"
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>

                        {isMenuOpen && (
                          <div
                            ref={menuRef}
                            className="absolute top-full right-2 mt-1 w-48 bg-[var(--color-verdant-surface)] rounded shadow-lg border border-[var(--color-verdant-border)] py-1 z-50 text-[11px]"
                          >
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditTitle(session.title);
                                setEditingSessionId(session.id);
                                setActiveMenuSessionId(null);
                              }}
                              className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-[var(--color-verdant-hover)] text-[var(--color-verdant-text)] hover:text-[var(--color-verdant-accent)] transition-colors cursor-pointer"
                            >
                              <Edit2 className="h-3 w-3 shrink-0" />
                              <span>Rename</span>
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteSession(session.id);
                                setActiveMenuSessionId(null);
                              }}
                              className="w-full flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-red-50 text-red-600 hover:text-red-700 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3 shrink-0" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      {/* Footer — Settings Only */}
      <div className={cn("border-t border-[var(--color-verdant-border)] flex", sidebarCollapsed ? "p-3 justify-center" : "p-3")}>
        <button
          onClick={openSettings}
          className={cn(
            "text-[var(--color-verdant-text)] hover:bg-[var(--color-verdant-hover)] transition-colors rounded-md flex items-center w-full cursor-pointer",
            sidebarCollapsed ? "justify-center p-2" : "justify-start px-3 py-2 gap-3"
          )}
          title="Settings"
        >
          <Settings className={cn("shrink-0", sidebarCollapsed ? "h-5 w-5" : "h-4 w-4 text-zinc-500")} />
          {!sidebarCollapsed && <span className="text-sm font-medium">Settings</span>}
        </button>
      </div>
    </aside>
  );
}
