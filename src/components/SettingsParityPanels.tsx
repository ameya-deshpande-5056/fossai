import { useEffect, useState } from 'react';
import { SUPPORTED_LOCALES, applyLocaleDir } from '../i18n/locales';

export function BotsAndChannelsPanel() {
  const [channels, setChannels] = useState<Array<{ id: string; platform: string; channel_name: string; enabled: number; voice_enabled: number }>>([]);
  const [platform, setPlatform] = useState('discord');
  const [name, setName] = useState('');
  const [webhook, setWebhook] = useState('');

  const load = () => fetch('/api/bots/channels').then((r) => r.json()).then((d) => setChannels(d.channels || []));
  useEffect(() => { load(); }, []);

  async function add() {
    if (!name.trim()) return;
    await fetch('/api/bots/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, channel_name: name.trim(), webhook_url: webhook }),
    });
    setName(''); setWebhook('');
    load();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h4 style={{ margin: 0 }}>Bots & Channels</h4>
      <div style={{ display: 'flex', gap: 8 }}>
        <select className="input" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          <option value="discord">Discord</option>
          <option value="slack">Slack</option>
          <option value="webhook">Webhook</option>
        </select>
        <input className="input" placeholder="Channel name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" placeholder="Webhook URL (optional)" value={webhook} onChange={(e) => setWebhook(e.target.value)} style={{ flex: 1 }} />
        <button className="btn-primary" onClick={add}>Add</button>
      </div>
      {channels.map((c) => (
        <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--loci-bg-secondary)', borderRadius: 8 }}>
          <span><strong>{c.platform}</strong> #{c.channel_name}</span>
          <button className="row-mini-btn" onClick={() => fetch(`/api/bots/channels/${c.id}`, { method: 'DELETE' }).then(load)}>Remove</button>
        </div>
      ))}
    </div>
  );
}

export function UsageMeterPanel() {
  const [usage, setUsage] = useState<{ turns: number; prompt_tokens: number; completion_tokens: number; conversations: number; messages: number; memories: number } | null>(null);
  useEffect(() => { fetch('/api/usage').then((r) => r.json()).then(setUsage); }, []);
  if (!usage) return <div style={{ color: 'var(--loci-text-tertiary)' }}>Loading usage…</div>;
  const totalTok = (usage.prompt_tokens || 0) + (usage.completion_tokens || 0);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
      {[
        ['Conversations', usage.conversations],
        ['Messages', usage.messages],
        ['Memories', usage.memories],
        ['Total Tokens', totalTok],
      ].map(([label, val]) => (
        <div key={String(label)} style={{ background: 'var(--loci-bg-secondary)', borderRadius: 10, padding: 12 }}>
          <div style={{ fontSize: 11, color: 'var(--loci-text-tertiary)' }}>{label}</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{val}</div>
        </div>
      ))}
    </div>
  );
}

export function ToolApprovalsPanel() {
  const tools = ['web_search', 'web_fetch', 'shell', 'device_control', 'calendar', 'code_index', 'video_creation'];
  const [levels, setLevels] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch('/api/tools/approvals').then((r) => r.json()).then((d) => {
      const m: Record<string, string> = {};
      for (const a of d.approvals || []) m[a.tool_name] = a.approval_level;
      setLevels(m);
    });
  }, []);
  async function update(tool: string, level: string) {
    setLevels((prev) => ({ ...prev, [tool]: level }));
    await fetch('/api/tools/approvals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool_name: tool, approval_level: level }),
    });
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h4 style={{ margin: 0 }}>Granular Tool Permissions</h4>
      {tools.map((t) => (
        <div key={t} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', background: 'var(--loci-bg-secondary)', borderRadius: 8 }}>
          <code style={{ fontSize: 12 }}>{t}</code>
          <select className="input" value={levels[t] || (['shell', 'device_control', 'video_creation'].includes(t) ? 'ask' : 'auto')} onChange={(e) => update(t, e.target.value)}>
            <option value="auto">Auto Allow</option>
            <option value="ask">Ask First</option>
            <option value="deny">Deny</option>
          </select>
        </div>
      ))}
    </div>
  );
}

export function LocaleSelectorPanel({ locale, onChange }: { locale: string; onChange: (code: string) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <label style={{ fontSize: 13 }}>Language (24 locales)</label>
      <select className="input" value={locale} onChange={(e) => { applyLocaleDir(e.target.value); onChange(e.target.value); }}>
        {SUPPORTED_LOCALES.map((l) => (
          <option key={l.code} value={l.code}>{l.nativeName} ({l.name})</option>
        ))}
      </select>
    </div>
  );
}

export function PhoneLinkQrPanel() {
  const [bundle, setBundle] = useState<{ code: string; fingerprint: string; qrSvg: string } | null>(null);
  const load = () => fetch('/api/link/pairing').then((r) => r.json()).then(setBundle);
  useEffect(() => { load(); }, []);
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
      {bundle?.qrSvg && <div dangerouslySetInnerHTML={{ __html: bundle.qrSvg }} style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--loci-separator)' }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <strong>Pair Mobile Companion</strong>
        <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Pairing code: <code>{bundle?.code || '…'}</code></div>
        <div style={{ fontSize: 12, color: 'var(--loci-text-tertiary)' }}>PSK Fingerprint: <code>{bundle?.fingerprint || '…'}</code></div>
        <button className="btn-secondary" onClick={load}>Regenerate QR</button>
      </div>
    </div>
  );
}
