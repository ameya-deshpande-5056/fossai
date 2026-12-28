import { useEffect, useState } from 'react';
import { Inbox, Send, FileEdit, Star, Trash2, Plus, X } from 'lucide-react';
import { api } from '../api';
import type { MailMessage } from '../types';

export function MailScene({ onToast }: { onToast: (msg: string) => void }) {
  const [folder, setFolder] = useState('inbox');
  const [items, setItems] = useState<MailMessage[]>([]);
  const [selected, setSelected] = useState<MailMessage | null>(null);
  const [composing, setComposing] = useState(false);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');

  const load = async (f: string) => {
    const rows = await api.listMail(f);
    setItems(rows);
    setSelected(rows[0] || null);
  };

  useEffect(() => {
    load(folder).catch(() => {});
  }, [folder]);

  const folders = [
    { id: 'inbox', label: 'Inbox', icon: Inbox },
    { id: 'starred', label: 'Starred', icon: Star },
    { id: 'sent', label: 'Sent', icon: Send },
    { id: 'drafts', label: 'Drafts', icon: FileEdit },
    { id: 'trash', label: 'Trash', icon: Trash2 },
  ];

  async function send() {
    if (!subject.trim() && !body.trim()) return;
    await api.sendMail({ recipient: to, subject, body, folder: 'sent' });
    setComposing(false);
    setTo('');
    setSubject('');
    setBody('');
    onToast('Message saved to Sent');
    if (folder === 'sent') load('sent');
  }

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">Mail</span>
        </div>
        <div className="topbar-right">
          <button className="pill-btn primary" onClick={() => setComposing(true)}>
            <Plus size={14} />
            <span>Compose</span>
          </button>
        </div>
      </div>

      <div className="mail-layout">
        <div className="mail-folders">
          {folders.map((f) => {
            const Icon = f.icon;
            return (
              <button
                key={f.id}
                className={`settings-nav-item${folder === f.id ? ' active' : ''}`}
                onClick={() => setFolder(f.id)}
              >
                <Icon size={15} />
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mail-list">
          {items.length === 0 ? (
            <div style={{ padding: 18, fontSize: 13, color: 'var(--loci-text-tertiary)' }}>No messages in {folder}.</div>
          ) : (
            items.map((m) => (
              <button
                key={m.id}
                className={`mail-item${selected?.id === m.id ? ' active' : ''}`}
                onClick={async () => {
                  setSelected(m);
                  if (!m.is_read) {
                    await api.patchMail(m.id, { is_read: 1 });
                    setItems((prev) => prev.map((x) => (x.id === m.id ? { ...x, is_read: 1 } : x)));
                  }
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: 12.5 }}>
                  <strong style={{ fontWeight: m.is_read ? 500 : 700 }}>{m.sender_name}</strong>
                  {m.is_starred === 1 && <Star size={12} fill="var(--loci-accent)" color="var(--loci-accent)" />}
                </div>
                <div style={{ fontSize: 13, fontWeight: m.is_read ? 400 : 600, color: 'var(--loci-text-primary)' }}>{m.subject}</div>
                <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                  {m.snippet}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="mail-reader">
          {selected ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 18 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>{selected.subject}</h2>
                  <div style={{ fontSize: 12.5, color: 'var(--loci-text-secondary)', marginTop: 4 }}>
                    From <strong>{selected.sender_name}</strong> &lt;{selected.sender_email}&gt; → {selected.recipient}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="icon-btn"
                    onClick={async () => {
                      const next = selected.is_starred ? 0 : 1;
                      await api.patchMail(selected.id, { is_starred: next });
                      setSelected({ ...selected, is_starred: next });
                      setItems((p) => p.map((x) => (x.id === selected.id ? { ...x, is_starred: next } : x)));
                    }}
                    title="Star"
                  >
                    <Star size={16} fill={selected.is_starred ? 'var(--loci-accent)' : 'none'} color={selected.is_starred ? 'var(--loci-accent)' : 'currentColor'} />
                  </button>
                  <button
                    className="icon-btn"
                    onClick={async () => {
                      await api.deleteMail(selected.id);
                      load(folder);
                      onToast('Message deleted');
                    }}
                    title="Delete"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <div className="card" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65, fontSize: 14 }}>
                {selected.body}
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--loci-text-tertiary)', marginTop: 40 }}>Select a message to read.</div>
          )}
        </div>
      </div>

      {composing && (
        <div className="modal-scrim" onClick={() => setComposing(false)}>
          <div className="palette-sheet" style={{ padding: 20, gap: 10 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>New Message</strong>
              <button className="icon-btn" onClick={() => setComposing(false)}><X size={16} /></button>
            </div>
            <input className="field-input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="To" />
            <input className="field-input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />
            <textarea className="field-textarea" rows={7} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message…" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="pill-btn" onClick={() => setComposing(false)}>Cancel</button>
              <button className="pill-btn primary" onClick={send}>Send</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
