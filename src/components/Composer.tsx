import { useRef, useState } from 'react';
import { Plus, ArrowUp, Square, Mic, Globe, Paperclip, X, Sparkles, Clock, Brain, SlidersHorizontal } from 'lucide-react';
import type { Attachment, Skill } from '../types';

export type FocusMode = 'balanced' | 'concise' | 'creative' | 'deep';
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high';
export type ResponseLength = 'short' | 'medium' | 'long';

const FOCUS_CYCLE: FocusMode[] = ['balanced', 'concise', 'creative', 'deep'];
const REASONING_CYCLE: ReasoningLevel[] = ['off', 'low', 'medium', 'high'];
const LENGTH_CYCLE: ResponseLength[] = ['short', 'medium', 'long'];

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  webSearch,
  onToggleWeb,
  onOpenDictation,
  skills,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  focusMode = 'balanced',
  onChangeFocusMode,
  reasoningLevel = 'medium',
  onChangeReasoningLevel,
  responseLength = 'medium',
  onChangeResponseLength,
  temporaryChat = false,
  onToggleTemporaryChat,
  placeholder = 'Ask anything, type / for skills, or drop a file…',
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  webSearch: boolean;
  onToggleWeb: () => void;
  onOpenDictation: () => void;
  skills: Skill[];
  attachments: Attachment[];
  onAddAttachments: (files: Attachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  focusMode?: FocusMode;
  onChangeFocusMode?: (m: FocusMode) => void;
  reasoningLevel?: ReasoningLevel;
  onChangeReasoningLevel?: (r: ReasoningLevel) => void;
  responseLength?: ResponseLength;
  onChangeResponseLength?: (l: ResponseLength) => void;
  temporaryChat?: boolean;
  onToggleTemporaryChat?: () => void;
  placeholder?: string;
}) {
  const [attachOpen, setAttachOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const showSlash = value.startsWith('/') && !value.includes(' ');
  const filteredSkills = showSlash
    ? skills.filter((s) => s.slash.toLowerCase().startsWith(value.toLowerCase()))
    : [];

  async function handleFiles(list: FileList | null) {
    if (!list) return;
    const out: Attachment[] = [];
    for (const file of Array.from(list)) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      if (/\.(pdf|docx|xlsx|odt)$/i.test(file.name)) {
        const dataUrl = await new Promise<string>((resolve) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result || ''));
          fr.readAsDataURL(file);
        });
        try {
          const r = await fetch('/api/attachments/parse', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: file.name, mime_type: file.type, data_url: dataUrl }),
          });
          const parsed = await r.json();
          out.push({ id, name: file.name, mime_type: file.type || 'application/octet-stream', size: file.size, content_text: parsed.text || `[Attached ${file.name}]` });
        } catch {
          out.push({ id, name: file.name, mime_type: file.type || 'application/octet-stream', size: file.size, content_text: `[Attached ${file.name}]` });
        }
      } else if (file.type.startsWith('text/') || /\.(md|json|csv|ts|tsx|js|py|rs|sql|txt|yaml|yml|toml|log|eml)$/i.test(file.name)) {
        const text = await file.text();
        out.push({ id, name: file.name, mime_type: file.type || 'text/plain', size: file.size, content_text: text.slice(0, 12000) });
      } else {
        out.push({ id, name: file.name, mime_type: file.type || 'application/octet-stream', size: file.size, content_text: `[Attached file: ${file.name}, ${file.size} bytes]` });
      }
    }
    onAddAttachments(out);
    setAttachOpen(false);
  }

  return (
    <div className="composer-dock">
      <div className="loci-composer">
        {filteredSkills.length > 0 && (
          <div className="slash-popover" role="listbox" aria-label="Skills">
            {filteredSkills.map((s) => (
              <button
                key={s.id}
                className="slash-item"
                onClick={() => {
                  onChange(s.prompt_template.replace('{{input}}', ''));
                }}
              >
                <span className="slash-item-name">
                  <span style={{ color: 'var(--loci-accent)', fontFamily: 'var(--loci-font-mono)', marginRight: 6 }}>{s.slash}</span>
                  {s.name}
                </span>
                <span className="slash-item-desc">{s.description}</span>
              </button>
            ))}
          </div>
        )}

        {attachOpen && (
          <div className="slash-popover" style={{ width: 220 }}>
            <button className="slash-item" style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }} onClick={() => fileRef.current?.click()}>
              <Paperclip size={14} />
              <span className="slash-item-name">Attach file or code</span>
            </button>
            <button
              className="slash-item"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}
              onClick={() => { onChange('play chess'); setAttachOpen(false); }}
            >
              <Sparkles size={14} />
              <span className="slash-item-name">Open Chess board</span>
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="composer-attachments">
            {attachments.map((a) => (
              <span key={a.id} className="att-chip">
                <Paperclip size={12} style={{ color: 'var(--loci-accent)' }} />
                <span>{a.name}</span>
                <button className="row-mini-btn" onClick={() => onRemoveAttachment(a.id)} aria-label="Remove attachment">
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="loci-composer__field">
          <div className="loci-composer__editor">
            <button
              className="icon-btn attach-btn"
              aria-expanded={attachOpen}
              onClick={() => setAttachOpen((v) => !v)}
              title="Attach or quick action"
            >
              <Plus size={18} />
            </button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
            <textarea
              className="composer-textarea"
              rows={1}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!streaming && value.trim()) onSend();
                }
              }}
              placeholder={placeholder}
            />
            <button className="icon-btn" onClick={onOpenDictation} title="Voice dictation">
              <Mic size={17} />
            </button>
          </div>
          {streaming ? (
            <button className="send-btn stop" onClick={onStop} title="Stop generating">
              <Square size={15} fill="currentColor" />
            </button>
          ) : (
            <button className="send-btn" onClick={onSend} disabled={!value.trim()} title="Send message">
              <ArrowUp size={19} strokeWidth={2.3} />
            </button>
          )}
        </div>

        <div className="composer-meta-row">
          <div className="composer-chips">
            <button className={`mini-toggle${webSearch ? ' on' : ''}`} onClick={onToggleWeb} title="Toggle live web search">
              <Globe size={12} />
              <span>Web</span>
            </button>
            <button
              className={`mini-toggle${focusMode !== 'balanced' ? ' on' : ''}`}
              onClick={() => onChangeFocusMode?.(FOCUS_CYCLE[(FOCUS_CYCLE.indexOf(focusMode) + 1) % FOCUS_CYCLE.length])}
              title="Cycle Focus Mode"
            >
              <Sparkles size={12} />
              <span>{focusMode}</span>
            </button>
            <button
              className={`mini-toggle${reasoningLevel !== 'off' ? ' on' : ''}`}
              onClick={() => onChangeReasoningLevel?.(REASONING_CYCLE[(REASONING_CYCLE.indexOf(reasoningLevel) + 1) % REASONING_CYCLE.length])}
              title="Cycle Reasoning Level"
            >
              <Brain size={12} />
              <span>{reasoningLevel}</span>
            </button>
            <button
              className={`mini-toggle${responseLength !== 'medium' ? ' on' : ''}`}
              onClick={() => onChangeResponseLength?.(LENGTH_CYCLE[(LENGTH_CYCLE.indexOf(responseLength) + 1) % LENGTH_CYCLE.length])}
              title="Cycle Response Length"
            >
              <SlidersHorizontal size={12} />
              <span>{responseLength}</span>
            </button>
            {onToggleTemporaryChat && (
              <button
                className={`mini-toggle${temporaryChat ? ' on' : ''}`}
                onClick={onToggleTemporaryChat}
                title="Temporary Chat (auto-purge)"
              >
                <Clock size={12} />
                <span>Temp</span>
              </button>
            )}
          </div>
          <span>Enter to send · Shift+Enter newline · / for skills</span>
        </div>
      </div>
    </div>
  );
}
