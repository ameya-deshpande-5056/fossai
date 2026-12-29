export type Scene = 'chat' | 'images' | 'mail' | 'recording' | 'slides' | 'browser' | 'recipes';
export type ThemeMode = 'light' | 'dark' | 'system';
export type FontChoice = 'inter' | 'figtree' | 'literata' | 'young-serif' | 'opendyslexic';

export interface Settings {
  theme: ThemeMode;
  font: FontChoice;
  reduceMotion: boolean;
  onboardingDone: boolean;
  defaultProvider: string;
  defaultModel: string;
  ollamaUrl: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  anthropicApiKey: string;
  geminiApiKey: string;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  imageProvider: string;
  webSearchEnabled: boolean;
  memoryEnabled: boolean;
  streamResponses: boolean;
  userName: string;
}

export interface Conversation {
  id: string;
  title: string;
  model: string;
  provider: string;
  agent_id: string | null;
  pinned: number;
  archived: number;
  system_prompt: string | null;
  activity_state: 'idle' | 'generating' | 'completed' | 'failed';
  created_at: number;
  updated_at: number;
  messages?: Message[];
}

export interface ToolSource {
  title: string;
  url: string;
  snippet?: string;
  domain?: string;
}

export interface ToolResult {
  ok: boolean;
  name: string;
  label: string;
  summary?: string;
  error?: string;
  data?: any;
  sources?: ToolSource[];
  durationMs?: number;
  widget?: string;
}

export interface Attachment {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  content_text?: string;
  data_url?: string;
}

export interface MessageStats {
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  tokPerSec?: number;
}

export interface MessageMeta {
  provider?: string;
  model?: string;
  stats?: MessageStats;
  tools?: ToolResult[];
  sources?: ToolSource[];
  widget?: string | null;
  attachments?: Array<{ name: string; size: number; mime_type: string }>;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model?: string | null;
  reasoning?: string | null;
  status: string;
  feedback?: 'up' | 'down' | null;
  meta?: MessageMeta;
  created_at: number;
}

export interface Memory {
  id: string;
  content: string;
  scope: string;
  category: string;
  pinned: number;
  created_at: number;
  updated_at: number;
}

export interface Skill {
  id: string;
  slash: string;
  name: string;
  description: string;
  prompt_template: string;
  enabled: number;
}

export interface Agent {
  id: string;
  name: string;
  description: string;
  avatar_color: string;
  system_prompt: string;
  model: string;
  tools_json: string;
  enabled: number;
}

export interface McpServer {
  id: string;
  name: string;
  url: string;
  transport: string;
  enabled: number;
  status: string;
  description: string;
}

export interface GeneratedImage {
  id: string;
  prompt: string;
  style: string;
  aspect: string;
  model: string;
  data_url: string;
  created_at: number;
}

export interface MailMessage {
  id: string;
  account_id: string;
  folder: string;
  sender_name: string;
  sender_email: string;
  recipient: string;
  subject: string;
  snippet: string;
  body: string;
  is_read: number;
  is_starred: number;
  labels_json: string;
  created_at: number;
}

export interface Recording {
  id: string;
  title: string;
  duration_ms: number;
  transcript: string;
  summary: string;
  speakers_json: string;
  audio_data_url?: string | null;
  created_at: number;
}

export interface Slide {
  id: string;
  title: string;
  subtitle?: string;
  bullets: string[];
  notes?: string;
}

export interface SlideDeck {
  id: string;
  title: string;
  theme: string;
  slides_json: string;
  created_at: number;
  updated_at: number;
}

export interface HealthInfo {
  ok: boolean;
  name: string;
  version: string;
  ollama: { online: boolean; models: Array<{ id: string; name: string; provider: string; family?: string }> };
  providers: { ollama: boolean; openai: boolean; anthropic: boolean; gemini: boolean; custom: boolean };
  counts: Record<string, number>;
}
