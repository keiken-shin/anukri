// ─── Core Types ───────────────────────────────────────────────────────────────

export interface Session {
  id: string;
  title: string;
  tag?: string;
  model_id?: string;
  provider_id?: string;
  is_pinned: boolean;
  preview?: string;
  project_id?: string;
  summary?: string;
  summary_updated_at?: string;
  /** The optional tools switched on for this chat, as a JSON list of names. */
  tools?: string | null;
  /** Put away: out of the side bar and the lists (T8.10). */
  archived?: boolean;
  /** Not kept: in no list, and deleted when it ends (T8.27). */
  incognito?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  instructions?: string;
  color?: string;
  is_pinned: boolean;
  persona_id?: string;
  /**
   * The folder on disk this project works in.
   *
   * The model's file tools are confined to it. When it is empty, the file
   * tools are not offered to the model at all, so a project with no folder
   * behaves exactly as the app did before Phase 1.
   */
  workspace_root?: string;
  /** Keeps its memory and its graph to itself (T8.2). */
  isolated?: boolean;
  /** Put away: out of the side bar and the lists (T8.10). */
  archived?: boolean;
  last_opened_at?: string;
  created_at: string;
  updated_at: string;
}

export interface Persona {
  id: string;
  name: string;
  description?: string;
  prompt: string;
  /** A bundled picture, p01 to p16. */
  avatar?: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  id: string;
  project_id: string;
  name: string;
  ext?: string;
  size: number;
  object_id: string;
  include_mode: IncludeMode;
  summary?: string | null;
  created_at: string;
}

/** inline: sent whole. search: only passages that match the question. summary: the summary. reference: never sent automatically. */
export type IncludeMode = 'inline' | 'search' | 'summary' | 'reference';

export interface Attachment {
  id: string;
  /** 'document' is read and searched by the app; 'text' is the older inline kind. */
  type: 'image' | 'text' | 'document';
  name: string;
  objectId: string;
}

export interface Message {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model_id?: string;
  created_at: string;
  sort_order: number;
  parent_id?: string | null;
  attachments?: string;
  tool_calls?: string;
  tool_call_id?: string;
  /** JSON list of the numbered passages the answer could cite. */
  sources?: string | null;
  /** The run that wrote this message. Null on anything the user typed. */
  run_id?: string | null;
}


export interface GraphNode {
  id: string;
  label: string;
  category: NodeCategory;
  color?: string;
  x: number;
  y: number;
  metadata: string;
  project_id?: string;
  created_at: string;
  updated_at: string;
}

export interface GraphEdge {
  id: string;
  source_id: string;
  target_id: string;
  label?: string;
  metadata: string;
  project_id?: string;
  created_at: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type NodeCategory = 'ENTITY' | 'TOPIC' | 'DECISION' | 'ACTION' | 'QUESTION' | 'INSIGHT' | 'TOOL';

export interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  endpoint: string;
  api_key?: string;
  is_default: boolean;
  config_json: string;
  created_at: string;
  updated_at: string;
}

export type ProviderType = 'ollama' | 'openai_compat' | 'lmstudio' | 'localai' | 'vllm';

export interface Setting {
  key: string;
  value: string;
}

// ─── LLM Provider Interface ───────────────────────────────────────────────────

export interface OllamaModel {
  name: string;
  model: string;
  modified_at: string;
  size: number;
  digest: string;
  details: {
    parent_model?: string;
    format?: string;
    family?: string;
    families?: string[];
    parameter_size?: string;
    quantization_level?: string;
  };
}

export interface ModelInfo {
  id: string;
  name: string;
  displayName: string;
  provider: string;
  providerId: string;
  size?: string;
  /** The size on the disk. */
  bytes?: number;
  contextLength?: number;
  vendor?: string;
  pulledAt?: string;
  isLocal: boolean;
  isActive?: boolean;
  capabilities?: string[];
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: Record<string, any>;
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, any>;
      required?: string[];
    };
  };
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  images?: string[];
  tool_calls?: ToolCall[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  tools?: ToolDefinition[];
}

export interface ChatResponse {
  content: string;
  model: string;
  done: boolean;
}

export interface HealthCheckResult {
  connected: boolean;
  version?: string;
  /** Which program it is: `Kind::name` in core/server.rs. */
  server?: string;
  error?: string;
}

export interface LLMProvider {
  id: string;
  name: string;
  type: ProviderType;
  endpoint: string;
  isConnected(): Promise<boolean>;
  healthCheck(): Promise<HealthCheckResult>;
  listModels(): Promise<ModelInfo[]>;
  chat(request: ChatRequest): Promise<ChatResponse>;
}

// ─── UI State Types ───────────────────────────────────────────────────────────

export interface AppSettings {
  ollama_host: string;
  ollama_num_ctx: number;
  auto_remember: boolean;
  show_graph_panel: boolean;
  anonymous_telemetry: boolean;
  theme: ThemeSetting;
  accent: AccentSetting;
  extraction_model: string;
  /** The model every start begins with. Empty means the first one installed. */
  default_model: string;
  default_persona_id: string;
  /** A code such as "en", or "auto". */
  dictation_language: string;
  /** An id from the `microphones` command. Empty means the one chosen in Windows. */
  microphone: string;
  /** For the greeting on the start page. Empty is fine. */
  user_name: string;
  /** The start page still asks for the name. */
  ask_name: boolean;
  /** The first start was seen, or this person was here before it existed. */
  first_start_done: boolean;
  start_cat: boolean;
  start_ideas: boolean;
  start_chats: boolean;
  start_drafts: boolean;
  start_workspaces: boolean;
}

/** "system" follows the operating system's light or dark mode. */
export type ThemeSetting = 'system' | 'light' | 'dark';

/** The accent color. Neel (indigo) is the brand color and the default. */
export type AccentSetting = 'neel' | 'peacock' | 'graphite';

export type SessionTag ='RESEARCH' | 'WRITING' | 'READING' | 'DESIGN' | 'CODING' | 'OTHER';

export const SESSION_TAGS: SessionTag[] = ['RESEARCH', 'WRITING', 'READING', 'DESIGN', 'CODING', 'OTHER'];

export const NODE_CATEGORIES: NodeCategory[] = ['ENTITY', 'TOPIC', 'DECISION', 'ACTION', 'QUESTION', 'INSIGHT', 'TOOL'];

/** "Decision", as a person reads it. */
export const categoryName = (c: NodeCategory) => c.charAt(0) + c.slice(1).toLowerCase();

export const NODE_CATEGORY_COLORS: Record<NodeCategory, string> = {
  ENTITY:   '#E8853D', // amber   — concrete named things
  TOPIC:    '#5A67D8', // indigo  — abstract themes/subjects
  DECISION: '#D97706', // gold    — choices made
  ACTION:   '#059669', // emerald — tasks/next steps
  QUESTION: '#8B5CF6', // violet  — open questions
  INSIGHT:  '#EC4899', // pink    — conclusions/learnings
  TOOL:     '#64748B', // slate   — technologies/libraries
};
