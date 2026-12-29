import { useState } from 'react';
import {
  Search,
  SquarePen,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Mic,
  Pin,
  Trash2,
  Pencil,
  Check,
  X,
  MessageSquare,
  Image,
  Mail,
  Presentation,
  Globe,
  UtensilsCrossed,
  Sun,
  Moon,
  Sparkles,
} from 'lucide-react';
import type { Conversation, HealthInfo, Scene, ThemeMode } from '../types';

export function Sidebar({
  collapsed,
  onToggleCollapse,
  scene,
  onScene,
  conversations,
  selectedId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onPinConversation,
  onDeleteConversation,
  onOpenSearch,
  onOpenSettings,
  onToggleDictation,
  onToggleSmartCursor,
  theme,
  onToggleTheme,
  health,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  scene: Scene;
  onScene: (s: Scene) => void;
  conversations: Conversation[];
  selectedId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onPinConversation: (id: string, pinned: boolean) => void;
  onDeleteConversation: (id: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onToggleDictation: () => void;
  onToggleSmartCursor: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  health: HealthInfo | null;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const pinned = conversations.filter((c) => c.pinned);
  const unpinned = conversations.filter((c) => !c.pinned);

  const scenes: Array<{ id: Scene; label: string; icon: any }> = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'images', label: 'Images', icon: Image },
    { id: 'mail', label: 'Mail', icon: Mail },
    { id: 'recording', label: 'Voice', icon: Mic },
    { id: 'slides', label: 'Slides', icon: Presentation },
    { id: 'browser', label: 'Web', icon: Globe },
    { id: 'recipes', label: 'Recipes', icon: UtensilsCrossed },
  ];

  const renderRow = (c: Conversation) => {
    const isEditing = editingId === c.id;
    return (
      <div
        key={c.id}
        className={`history-row${selectedId === c.id && scene === 'chat' ? ' selected' : ''}`}
        onClick={() => {
          if (!isEditing) {
            onScene('chat');
            onSelectConversation(c.id);
          }
        }}
      >
        {c.activity_state === 'generating' && <span className="history-activity" />}
        {isEditing ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1 }} onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editTitle.trim()) {
                  onRenameConversation(c.id, editTitle.trim());
                  setEditingId(null);
                } else if (e.key === 'Escape') {
                  setEditingId(null);
                }
              }}
              className="field-input"
              style={{ padding: '3px 6px', fontSize: 12.5 }}
            />
            <button
              className="row-mini-btn"
              onClick={() => {
                if (editTitle.trim()) onRenameConversation(c.id, editTitle.trim());
                setEditingId(null);
              }}
            >
              <Check size={12} />
            </button>
            <button className="row-mini-btn" onClick={() => setEditingId(null)}>
              <X size={12} />
            </button>
          </div>
        ) : (
          <>
            {c.pinned === 1 && <Pin size={11} style={{ color: 'var(--loci-accent)', flexShrink: 0 }} />}
            <span className="history-row-title">{c.title}</span>
            <span className="history-row-actions" onClick={(e) => e.stopPropagation()}>
              <button className="row-mini-btn" onClick={() => onPinConversation(c.id, !c.pinned)} title={c.pinned ? 'Unpin' : 'Pin'}>
                <Pin size={12} />
              </button>
              <button
                className="row-mini-btn"
                onClick={() => {
                  setEditingId(c.id);
                  setEditTitle(c.title);
                }}
                title="Rename"
              >
                <Pencil size={12} />
              </button>
              <button className="row-mini-btn" onClick={() => onDeleteConversation(c.id)} title="Delete">
                <Trash2 size={12} />
              </button>
            </span>
          </>
        )}
      </div>
    );
  };

  return (
    <aside className={`loci-sidebar${collapsed ? ' rail' : ''}`} aria-label="Sidebar">
      <div className="sidebar-head">
        {!collapsed && (
          <div className="brand-mark">
            <span className="brand-dot">f</span>
            <span>fossai</span>
          </div>
        )}
        <button className="icon-btn" onClick={onToggleCollapse} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      {!collapsed ? (
        <button className="sidebar-search-btn" onClick={onOpenSearch}>
          <Search size={14} />
          <span>Search…</span>
          <span className="kbd">Ctrl+K</span>
        </button>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
          <button className="icon-btn" onClick={onOpenSearch} title="Search (Ctrl+K)">
            <Search size={16} />
          </button>
        </div>
      )}

      <div className="sidebar-scenes" role="tablist" aria-label="Workspaces">
        {scenes.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.id}
              role="tab"
              aria-selected={scene === s.id}
              className={`scene-tab${scene === s.id ? ' active' : ''}`}
              onClick={() => onScene(s.id)}
              title={s.label}
            >
              <Icon size={14} />
              {!collapsed && <span>{s.label}</span>}
            </button>
          );
        })}
      </div>

      {!collapsed ? (
        <button className="history-new-btn" onClick={() => { onScene('chat'); onNewChat(); }}>
          <SquarePen size={16} className="pen-icon" />
          <span>New chat</span>
        </button>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
          <button className="icon-btn" onClick={() => { onScene('chat'); onNewChat(); }} title="New chat">
            <SquarePen size={16} />
          </button>
        </div>
      )}

      {!collapsed && (
        <nav className="history-list" aria-label="Conversations">
          {pinned.length > 0 && (
            <>
              <div className="history-section-title">Pinned</div>
              {pinned.map(renderRow)}
            </>
          )}
          <div className="history-section-title">Recent</div>
          {unpinned.length === 0 && pinned.length === 0 ? (
            <div style={{ padding: '12px 10px', fontSize: 12.5, color: 'var(--loci-text-tertiary)' }}>
              No conversations yet. Start a new chat above.
            </div>
          ) : (
            unpinned.map(renderRow)
          )}
        </nav>
      )}

      <div className="sidebar-footer" style={collapsed ? { flexDirection: 'column', gap: 6, marginTop: 'auto' } : undefined}>
        <button className="icon-btn gear-btn" onClick={onOpenSettings} title="Settings">
          <Settings size={17} />
        </button>
        <button className="icon-btn mic-btn" onClick={onToggleDictation} title="Voice dictation">
          <Mic size={17} />
        </button>
        <button className="icon-btn" onClick={onToggleSmartCursor} title="Smart Cursor">
          <Sparkles size={16} />
        </button>
        <button className="icon-btn" onClick={onToggleTheme} title="Toggle light/dark theme">
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        {!collapsed && (
          <div className="sidebar-status-pill" title="Backend engine status">
            <span className={`status-dot${health?.ollama?.online ? '' : ' local'}`} />
            <span>{health?.ollama?.online ? 'Ollama' : health?.providers?.openai ? 'OpenAI' : health?.providers?.anthropic ? 'Claude' : health?.providers?.gemini ? 'Gemini' : 'Local'}</span>
          </div>
        )}
      </div>
    </aside>
  );
}
