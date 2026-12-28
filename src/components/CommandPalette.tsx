import { useEffect, useState } from 'react';
import { Search, MessageSquare, Image, Mail, Mic, Presentation, Globe, Settings, Plus } from 'lucide-react';
import { api } from '../api';
import type { Scene } from '../types';

export function CommandPalette({
  open,
  onClose,
  onSelectConversation,
  onNewChat,
  onSwitchScene,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onSwitchScene: (s: Scene) => void;
  onOpenSettings: () => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ conversations: any[]; memories: any[]; mail: any[] }>({ conversations: [], memories: [], mail: [] });

  useEffect(() => {
    if (!open) { setQ(''); return; }
    const timer = setTimeout(() => {
      if (q.trim()) api.search(q).then(setResults).catch(() => {});
      else setResults({ conversations: [], memories: [], mail: [] });
    }, 120);
    return () => clearTimeout(timer);
  }, [q, open]);

  if (!open) return null;

  const actions = [
    { label: 'New chat', icon: <Plus size={15} />, run: () => { onNewChat(); onClose(); } },
    { label: 'Open Images Studio', icon: <Image size={15} />, run: () => { onSwitchScene('images'); onClose(); } },
    { label: 'Open Mail', icon: <Mail size={15} />, run: () => { onSwitchScene('mail'); onClose(); } },
    { label: 'Open Recording & Transcribe', icon: <Mic size={15} />, run: () => { onSwitchScene('recording'); onClose(); } },
    { label: 'Open Slides Workspace', icon: <Presentation size={15} />, run: () => { onSwitchScene('slides'); onClose(); } },
    { label: 'Open Browser Stage', icon: <Globe size={15} />, run: () => { onSwitchScene('browser'); onClose(); } },
    { label: 'Open Settings', icon: <Settings size={15} />, run: () => { onOpenSettings(); onClose(); } },
  ];

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="palette-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Search and commands">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--loci-separator)' }}>
          <Search size={16} style={{ color: 'var(--loci-text-tertiary)' }} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats, memories, mail, or jump to a studio…"
            style={{ flex: 1, background: 'transparent', border: 0, outline: 'none', fontSize: 14.5 }}
          />
          <span className="kbd">ESC</span>
        </div>
        <div style={{ overflowY: 'auto', padding: 8 }}>
          {results.conversations.length > 0 && (
            <>
              <div className="history-section-title">Conversations</div>
              {results.conversations.map((c) => (
                <button
                  key={c.id}
                  className="slash-item"
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
                  onClick={() => { onSelectConversation(c.id); onClose(); }}
                >
                  <MessageSquare size={14} style={{ color: 'var(--loci-accent)' }} />
                  <span className="slash-item-name">{c.title}</span>
                </button>
              ))}
            </>
          )}
          <div className="history-section-title">Quick actions</div>
          {actions
            .filter((a) => !q.trim() || a.label.toLowerCase().includes(q.toLowerCase()))
            .map((a) => (
              <button
                key={a.label}
                className="slash-item"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
                onClick={a.run}
              >
                <span style={{ color: 'var(--loci-text-secondary)' }}>{a.icon}</span>
                <span className="slash-item-name">{a.label}</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
