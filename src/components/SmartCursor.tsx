import { useState } from 'react';
import { Sparkles, X, Copy, Check } from 'lucide-react';
import { api } from '../api';

export function SmartCursor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [action, setAction] = useState('polish');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  async function run(act: string) {
    if (!input.trim()) return;
    setAction(act);
    setLoading(true);
    try {
      const res = await api.smartCursor(act, input);
      setOutput(res.output_text);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="card"
      style={{
        position: 'fixed',
        right: 22,
        bottom: 84,
        width: 340,
        zIndex: 900,
        boxShadow: '0 18px 46px var(--loci-lift)',
        animation: 'loci-dialog-pop 180ms var(--loci-ease)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: 'var(--loci-highlight)',
              color: 'var(--loci-accent)',
              display: 'grid',
              placeItems: 'center',
              animation: 'smart-cursor-pulse 2s infinite',
            }}
          >
            <Sparkles size={13} />
          </span>
          <strong style={{ fontSize: 13.5 }}>Smart Cursor</strong>
        </div>
        <button className="icon-btn" onClick={onClose}><X size={15} /></button>
      </div>
      <textarea
        className="field-textarea"
        rows={3}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Paste text to polish, summarize, explain, or bulletize…"
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {[
          ['polish', 'Polish'],
          ['summarize', 'Summarize'],
          ['explain', 'Explain'],
          ['bullets', 'Bullets'],
        ].map(([k, label]) => (
          <button
            key={k}
            className={`pill-btn${action === k && output ? ' active' : ''}`}
            disabled={loading || !input.trim()}
            onClick={() => run(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {output && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 10, background: 'var(--loci-bg-input)', fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
            <button
              className="row-mini-btn"
              onClick={() => {
                navigator.clipboard.writeText(output);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
              title="Copy output"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </div>
          {output}
        </div>
      )}
    </div>
  );
}
