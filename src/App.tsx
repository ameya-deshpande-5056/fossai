import { useEffect, useRef, useState } from 'react';
import { api, streamChat } from './api';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { DictationPill } from './components/DictationPill';
import { SmartCursor } from './components/SmartCursor';
import { ChatScene } from './scenes/ChatScene';
import { ImagesScene } from './scenes/ImagesScene';
import { MailScene } from './scenes/MailScene';
import { RecordingScene } from './scenes/RecordingScene';
import { SlidesScene } from './scenes/SlidesScene';
import { BrowserScene } from './scenes/BrowserScene';
import { RecipesScene } from './scenes/RecipesScene';
import { SettingsModal } from './scenes/SettingsModal';
import { OnboardingModal } from './scenes/OnboardingModal';
import type { Agent, Attachment, Conversation, HealthInfo, Message, Scene, Settings, Skill, ToolResult } from './types';

const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  font: 'inter',
  reduceMotion: false,
  onboardingDone: true,
  defaultProvider: 'auto',
  defaultModel: 'auto',
  ollamaUrl: 'http://127.0.0.1:11434',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: '',
  anthropicApiKey: '',
  geminiApiKey: '',
  customBaseUrl: '',
  customApiKey: '',
  customModel: '',
  imageProvider: 'local-canvas',
  webSearchEnabled: true,
  memoryEnabled: true,
  streamResponses: true,
  userName: 'Explorer',
};

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [scene, setScene] = useState<Scene>('chat');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [activeAgentId, setActiveAgentId] = useState('agent-general');
  const [selectedModel, setSelectedModel] = useState('auto');

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [webSearch, setWebSearch] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamTools, setStreamTools] = useState<ToolResult[]>([]);
  const [pendingToolLabel, setPendingToolLabel] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dictationOpen, setDictationOpen] = useState(false);
  const [smartCursorOpen, setSmartCursorOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400);
  };

  const loadBootstrap = async () => {
    const [s, h, convs, sk, ag] = await Promise.all([
      api.getSettings().catch(() => DEFAULT_SETTINGS),
      api.health().catch(() => null),
      api.listConversations().catch(() => []),
      api.listSkills().catch(() => []),
      api.listAgents().catch(() => []),
    ]);
    setSettings({ ...DEFAULT_SETTINGS, ...s });
    setWebSearch(s.webSearchEnabled ?? true);
    setHealth(h);
    setConversations(convs);
    setSkills(sk);
    setAgents(ag);
  };

  useEffect(() => {
    loadBootstrap();
    const mode = new URLSearchParams(window.location.search).get('mode');
    if (mode === 'dictate') setDictationOpen(true);
    if (mode === 'smart-cursor') setSmartCursorOpen(true);
  }, []);

  // Apply theme, font & reduced-motion attributes on <html>
  useEffect(() => {
    const root = document.documentElement;
    const resolvedTheme = settings.theme === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : settings.theme;
    root.setAttribute('data-theme', resolvedTheme);
    root.setAttribute('data-font', settings.font || 'inter');
    root.setAttribute('data-reduce-motion', settings.reduceMotion ? 'true' : 'false');
  }, [settings.theme, settings.font, settings.reduceMotion]);

  // Global keyboard shortcuts (Ctrl/Cmd+K, Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setSettingsOpen(false);
        setDictationOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function selectConversation(id: string) {
    setSelectedConvId(id);
    const full = await api.getConversation(id);
    setMessages(full.messages || []);
    if (full.agent_id) setActiveAgentId(full.agent_id);
  }

  function newChat() {
    setSelectedConvId(null);
    setMessages([]);
    setDraft('');
    setAttachments([]);
    setStreamText('');
    setStreamTools([]);
  }

  async function updateSettings(patch: Partial<Settings>) {
    setSettings((prev) => ({ ...prev, ...patch }));
    const saved = await api.patchSettings(patch);
    setSettings({ ...DEFAULT_SETTINGS, ...saved });
    api.health().then(setHealth).catch(() => {});
  }

  async function handleSend(override?: string) {
    const prompt = (override ?? draft).trim();
    if (!prompt || streaming) return;
    setDraft('');
    const currentAttachments = [...attachments];
    setAttachments([]);

    const tempUser: Message = {
      id: `tmp-${Date.now()}`,
      conversation_id: selectedConvId || '',
      role: 'user',
      content: prompt,
      status: 'complete',
      created_at: Date.now(),
    };
    setMessages((prev) => [...prev, tempUser]);
    setStreaming(true);
    setStreamText('');
    setStreamTools([]);
    setPendingToolLabel(null);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let convId = selectedConvId;
    let accText = '';
    const accTools: ToolResult[] = [];

    try {
      await streamChat(
        {
          conversationId: convId,
          prompt,
          model: selectedModel,
          agentId: activeAgentId,
          webSearch,
          attachments: currentAttachments,
        },
        {
          onMeta: (d) => {
            convId = d.conversationId;
            setSelectedConvId(d.conversationId);
          },
          onToolStart: (d) => setPendingToolLabel(d.label),
          onToolResult: (r) => {
            setPendingToolLabel(null);
            accTools.push(r);
            setStreamTools([...accTools]);
          },
          onDelta: (delta) => {
            accText += delta;
            setStreamText(accText);
          },
          onDone: (d) => {
            const assistantMsg: Message = {
              id: d.messageId,
              conversation_id: convId || '',
              role: 'assistant',
              content: accText || '*(Stopped)*',
              model: d.model,
              status: 'complete',
              meta: d.meta,
              created_at: Date.now(),
            };
            setMessages((prev) => [...prev, assistantMsg]);
            setStreamText('');
            setStreamTools([]);
            setPendingToolLabel(null);
            setStreaming(false);
            api.listConversations().then(setConversations).catch(() => {});
          },
        },
        ctrl.signal
      );
    } catch {
      setStreaming(false);
      setPendingToolLabel(null);
    }
  }

  function handleStop() {
    abortRef.current?.abort();
    setStreaming(false);
    setPendingToolLabel(null);
  }

  return (
    <div className="loci-shell">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        scene={scene}
        onScene={setScene}
        conversations={conversations}
        selectedId={selectedConvId}
        onSelectConversation={selectConversation}
        onNewChat={newChat}
        onRenameConversation={async (id, title) => {
          await api.patchConversation(id, { title });
          api.listConversations().then(setConversations);
        }}
        onPinConversation={async (id, pinned) => {
          await api.patchConversation(id, { pinned: pinned ? 1 : 0 });
          api.listConversations().then(setConversations);
        }}
        onDeleteConversation={async (id) => {
          await api.deleteConversation(id);
          if (selectedConvId === id) newChat();
          api.listConversations().then(setConversations);
        }}
        onOpenSearch={() => setPaletteOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleDictation={() => setDictationOpen((v) => !v)}
        onToggleSmartCursor={() => setSmartCursorOpen((v) => !v)}
        theme={settings.theme}
        onToggleTheme={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
        health={health}
      />

      <main className="loci-main">
        {scene === 'chat' && (
          <ChatScene
            messages={messages}
            streaming={streaming}
            streamText={streamText}
            streamTools={streamTools}
            pendingToolLabel={pendingToolLabel}
            draft={draft}
            onDraftChange={setDraft}
            onSend={handleSend}
            onStop={handleStop}
            webSearch={webSearch}
            onToggleWeb={() => setWebSearch((w) => !w)}
            onOpenDictation={() => setDictationOpen(true)}
            skills={skills}
            attachments={attachments}
            onAddAttachments={(f) => setAttachments((p) => [...p, ...f])}
            onRemoveAttachment={(id) => setAttachments((p) => p.filter((x) => x.id !== id))}
            agents={agents}
            activeAgentId={activeAgentId}
            onSelectAgent={setActiveAgentId}
            onFeedback={async (id, fb) => {
              await api.patchMessage(id, { feedback: fb });
              setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, feedback: fb } : m)));
              showToast('Feedback saved');
            }}
            onRegenerate={() => {
              const lastUser = [...messages].reverse().find((m) => m.role === 'user');
              if (lastUser) handleSend(lastUser.content);
            }}
            selectedModel={selectedModel}
            onSelectModel={setSelectedModel}
            ollamaModels={health?.ollama?.models || []}
          />
        )}
        {scene === 'images' && <ImagesScene onToast={showToast} />}
        {scene === 'mail' && <MailScene onToast={showToast} />}
        {scene === 'recording' && <RecordingScene onToast={showToast} />}
        {scene === 'slides' && <SlidesScene onToast={showToast} />}
        {scene === 'browser' && <BrowserScene />}
        {scene === 'recipes' && <RecipesScene />}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectConversation={(id) => {
          setScene('chat');
          selectConversation(id);
        }}
        onNewChat={() => {
          setScene('chat');
          newChat();
        }}
        onSwitchScene={setScene}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={updateSettings}
        onRefreshData={loadBootstrap}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        onToast={showToast}
      />

      <DictationPill
        open={dictationOpen}
        onClose={() => setDictationOpen(false)}
        onInsert={(text) => {
          setScene('chat');
          setDraft((d) => (d ? `${d} ${text}` : text));
        }}
      />

      <SmartCursor open={smartCursorOpen} onClose={() => setSmartCursorOpen(false)} />

      <OnboardingModal
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onOpenModels={() => setSettingsOpen(true)}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
