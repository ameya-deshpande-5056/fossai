import type {
  Agent,
  Attachment,
  Conversation,
  GeneratedImage,
  HealthInfo,
  MailMessage,
  McpServer,
  Memory,
  Recording,
  Settings,
  Skill,
  SlideDeck,
  ToolResult,
} from './types';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

export const api = {
  health: () => json<HealthInfo>('/api/health'),
  getSettings: () => json<Settings>('/api/settings'),
  patchSettings: (patch: Partial<Settings>) => json<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),

  listConversations: (q = '') => json<Conversation[]>(`/api/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getConversation: (id: string) => json<Conversation>(`/api/conversations/${encodeURIComponent(id)}`),
  createConversation: (data: Partial<Conversation> = {}) => json<Conversation>('/api/conversations', { method: 'POST', body: JSON.stringify(data) }),
  patchConversation: (id: string, patch: Partial<Conversation>) =>
    json<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteConversation: (id: string) => json<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  patchMessage: (id: string, patch: { feedback?: string | null; content?: string }) =>
    json(`/api/messages/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  listMemories: () => json<Memory[]>('/api/memories'),
  createMemory: (data: Partial<Memory>) => json<Memory>('/api/memories', { method: 'POST', body: JSON.stringify(data) }),
  patchMemory: (id: string, patch: Partial<Memory>) => json<Memory>(`/api/memories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteMemory: (id: string) => json(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listSkills: () => json<Skill[]>('/api/skills'),
  createSkill: (data: Partial<Skill>) => json<Skill>('/api/skills', { method: 'POST', body: JSON.stringify(data) }),
  deleteSkill: (id: string) => json(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listAgents: () => json<Agent[]>('/api/agents'),
  createAgent: (data: Partial<Agent> & { tools?: string[] }) => json<Agent>('/api/agents', { method: 'POST', body: JSON.stringify(data) }),
  deleteAgent: (id: string) => json(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listMcp: () => json<McpServer[]>('/api/mcp'),
  createMcp: (data: Partial<McpServer>) => json<McpServer>('/api/mcp', { method: 'POST', body: JSON.stringify(data) }),
  patchMcp: (id: string, patch: Partial<McpServer>) => json<McpServer>(`/api/mcp/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteMcp: (id: string) => json(`/api/mcp/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listImages: () => json<GeneratedImage[]>('/api/images'),
  generateImage: (data: { prompt: string; style: string; aspect: string; provider?: string }) =>
    json<GeneratedImage>('/api/images/generate', { method: 'POST', body: JSON.stringify(data) }),
  deleteImage: (id: string) => json(`/api/images/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listMail: (folder = 'inbox') => json<MailMessage[]>(`/api/mail?folder=${encodeURIComponent(folder)}`),
  sendMail: (data: { recipient: string; subject: string; body: string; folder?: string }) =>
    json<MailMessage>('/api/mail', { method: 'POST', body: JSON.stringify(data) }),
  patchMail: (id: string, patch: Partial<MailMessage>) => json<MailMessage>(`/api/mail/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteMail: (id: string) => json(`/api/mail/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listRecordings: () => json<Recording[]>('/api/recordings'),
  createRecording: (data: Partial<Recording>) => json<Recording>('/api/recordings', { method: 'POST', body: JSON.stringify(data) }),
  deleteRecording: (id: string) => json(`/api/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listSlides: () => json<SlideDeck[]>('/api/slides'),
  createDeck: (data: { title: string; theme?: string; slides: any[] }) => json<SlideDeck>('/api/slides', { method: 'POST', body: JSON.stringify(data) }),
  patchDeck: (id: string, data: { title?: string; theme?: string; slides?: any[] }) =>
    json<SlideDeck>(`/api/slides/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteDeck: (id: string) => json(`/api/slides/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  smartCursor: (action: string, input: string) =>
    json<{ id: string; action: string; input_text: string; output_text: string; created_at: number }>('/api/smart-cursor', {
      method: 'POST',
      body: JSON.stringify({ action, input }),
    }),
  smartCursorHistory: () => json<any[]>('/api/smart-cursor/history'),

  search: (q: string) =>
    json<{ conversations: any[]; memories: any[]; mail: any[] }>(`/api/search?q=${encodeURIComponent(q)}`),

  exportBackup: () => json<any>('/api/backup/export'),
};

export interface StreamCallbacks {
  onMeta?: (d: { conversationId: string; userMessageId: string }) => void;
  onToolStart?: (d: { name: string; label: string }) => void;
  onToolResult?: (r: ToolResult) => void;
  onAssistantStart?: (d: { messageId: string }) => void;
  onDelta?: (delta: string) => void;
  onDone?: (d: { messageId: string; model: string; provider: string; meta: any }) => void;
  onError?: (err: string) => void;
}

export async function streamChat(
  payload: {
    conversationId?: string | null;
    prompt: string;
    model?: string;
    provider?: string;
    agentId?: string;
    webSearch?: boolean;
    attachments?: Attachment[];
  },
  cb: StreamCallbacks,
  signal?: AbortSignal
) {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`Stream failed: ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let eventName = 'message';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split('\n\n');
    buf = chunks.pop() || '';
    for (const chunk of chunks) {
      let dataLine = '';
      eventName = 'message';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      const data = JSON.parse(dataLine);
      if (eventName === 'meta') cb.onMeta?.(data);
      else if (eventName === 'tool_start') cb.onToolStart?.(data);
      else if (eventName === 'tool_result') cb.onToolResult?.(data);
      else if (eventName === 'assistant_start') cb.onAssistantStart?.(data);
      else if (eventName === 'delta') cb.onDelta?.(data.delta);
      else if (eventName === 'done') cb.onDone?.(data);
      else if (eventName === 'error') cb.onError?.(data.message);
    }
  }
}
