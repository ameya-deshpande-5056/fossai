import { useEffect, useState } from 'react';
import { Trash2, Plus, RefreshCw, Copy, Check } from 'lucide-react';
import type { Settings } from '../types';

export function MailAccountsPanel({ onToast }: { onToast: (m: string) => void }) {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [imap, setImap] = useState('imap.gmail.com');
  const [smtp, setSmtp] = useState('smtp.gmail.com');
  const [probe, setProbe] = useState<Record<string, any>>({});
  const [syncId, setSyncId] = useState<string | null>(null);
  const [syncPass, setSyncPass] = useState('');
  const [oauthStatus, setOauthStatus] = useState<any>({ google: { connected: false }, microsoft: { connected: false } });
  const [googleId, setGoogleId] = useState('');
  const [msId, setMsId] = useState('');

  const load = () => {
    fetch('/api/mail/accounts').then((r) => r.json()).then(setAccounts).catch(() => {});
    fetch('/api/oauth/status').then((r) => r.json()).then(setOauthStatus).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  const startOAuth = async (provider: 'google' | 'microsoft', clientId: string) => {
    const r = await fetch('/api/oauth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, clientId: clientId.trim() || undefined }),
    });
    const d = await r.json();
    if (d.ok && d.authUrl) {
      window.open(d.authUrl, '_blank');
      onToast(`Opened ${provider} OAuth2 PKCE login`);
    } else {
      onToast(d.error || 'OAuth start failed');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <strong>OAuth 2.0 + PKCE Mail Login (Google / Microsoft)</strong>
        <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)' }}>
          Redirect URI: <code>http://127.0.0.1:4319/api/oauth/callback</code> (or set <code>FOSSAI_GOOGLE_CLIENT_ID</code> / <code>FOSSAI_MICROSOFT_CLIENT_ID</code>).
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input className="field-input" value={googleId} onChange={(e) => setGoogleId(e.target.value)} placeholder="Google OAuth Client ID" />
          <button className="pill-btn" onClick={() => startOAuth('google', googleId)}>
            {oauthStatus.google?.connected ? 'Google ✓' : 'Sign in Google'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input className="field-input" value={msId} onChange={(e) => setMsId(e.target.value)} placeholder="Microsoft OAuth Client ID" />
          <button className="pill-btn" onClick={() => startOAuth('microsoft', msId)}>
            {oauthStatus.microsoft?.connected ? 'Microsoft ✓' : 'Sign in Microsoft'}
          </button>
        </div>
      </div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <strong>Add IMAP / SMTP Account</strong>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Label (e.g. Work)" />
          <input className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@domain.com" />
          <input className="field-input" value={imap} onChange={(e) => setImap(e.target.value)} placeholder="IMAP host (port 993 TLS)" />
          <input className="field-input" value={smtp} onChange={(e) => setSmtp(e.target.value)} placeholder="SMTP host (port 465 TLS)" />
        </div>
        <button
          className="pill-btn primary"
          style={{ alignSelf: 'flex-end' }}
          onClick={async () => {
            if (!email.trim()) return;
            await fetch('/api/mail/accounts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name || email, email, imap_host: imap, smtp_host: smtp }),
            });
            setName(''); setEmail('');
            load();
            onToast('Mail account added');
          }}
        >
          <Plus size={14} /> Add Account
        </button>
      </div>
      {accounts.map((a) => (
        <div key={a.id} className="card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <strong>{a.name}</strong> <span style={{ fontSize: 12, color: 'var(--loci-text-tertiary)' }}>{a.email}</span>
            <div style={{ fontSize: 11.5, color: 'var(--loci-text-secondary)' }}>{a.imap_host || 'local'} · {a.smtp_host || 'local'}</div>
            {probe[a.id] && (
              <div style={{ fontSize: 11, color: probe[a.id].ok ? 'var(--loci-status-green)' : 'var(--loci-danger)', marginTop: 3 }}>
                IMAP: {probe[a.id].imap?.skipped ? 'skip' : probe[a.id].imap?.ok ? 'OK' : probe[a.id].imap?.error} · SMTP: {probe[a.id].smtp?.skipped ? 'skip' : probe[a.id].smtp?.ok ? 'OK' : probe[a.id].smtp?.error}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="pill-btn"
              onClick={async () => {
                const r = await fetch(`/api/mail/accounts/${encodeURIComponent(a.id)}/test`, { method: 'POST' });
                const d = await r.json();
                setProbe((p) => ({ ...p, [a.id]: d }));
                onToast(d.ok ? 'IMAP/SMTP reachable' : 'Connection test failed');
              }}
            >
              Test TLS
            </button>
            {a.imap_host && (
              <button className="pill-btn" onClick={() => { setSyncId(syncId === a.id ? null : a.id); setSyncPass(''); }}>
                Sync Inbox
              </button>
            )}
            {a.id !== 'mail-local' && (
              <button className="row-mini-btn" onClick={async () => { await fetch(`/api/mail/accounts/${encodeURIComponent(a.id)}`, { method: 'DELETE' }); load(); }}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
          {syncId === a.id && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8, width: '100%' }}>
              <input
                type="password"
                className="field-input"
                style={{ padding: '5px 8px', fontSize: 12 }}
                value={syncPass}
                onChange={(e) => setSyncPass(e.target.value)}
                placeholder="IMAP App Password (never stored)"
              />
              <button
                className="pill-btn primary"
                disabled={!syncPass}
                onClick={async () => {
                  const r = await fetch(`/api/mail/accounts/${encodeURIComponent(a.id)}/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: a.email, password: syncPass }),
                  });
                  const d = await r.json();
                  setSyncPass('');
                  setSyncId(null);
                  onToast(d.ok ? `Synced ${d.added} new message(s)` : `Sync failed: ${d.error}`);
                }}
              >
                Fetch
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function ExtensionsPanel({ onToast }: { onToast: (m: string) => void }) {
  const [list, setList] = useState<any[]>([]);
  const [kind, setKind] = useState('discord');
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');

  const load = () => fetch('/api/extensions').then((r) => r.json()).then(setList).catch(() => {});
  useEffect(() => { load(); }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <strong>Add Discord / Slack Webhook</strong>
        <div style={{ display: 'flex', gap: 8 }}>
          <select className="field-select" style={{ width: 130 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="discord">Discord</option>
            <option value="slack">Slack</option>
          </select>
          <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Channel name" />
        </div>
        <input className="field-input" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/..." />
        <button
          className="pill-btn primary"
          style={{ alignSelf: 'flex-end' }}
          onClick={async () => {
            if (!webhookUrl.trim()) return;
            await fetch('/api/extensions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ kind, name: name || kind, webhookUrl }),
            });
            setName(''); setWebhookUrl('');
            load();
            onToast('Extension added');
          }}
        >
          <Plus size={14} /> Add Webhook
        </button>
      </div>
      {list.map((e) => (
        <div key={e.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ minWidth: 0 }}>
            <strong>{e.name}</strong> <span className="msg-model-tag">{e.kind}</span>
            <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.webhookUrl}</div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="pill-btn"
              onClick={async () => {
                const r = await fetch(`/api/extensions/${encodeURIComponent(e.id)}/test`, { method: 'POST' });
                const d = await r.json();
                onToast(d.ok ? 'Test message sent' : `Failed: ${d.error || d.status}`);
              }}
            >
              Send Test
            </button>
            <button className="row-mini-btn" onClick={async () => { await fetch(`/api/extensions/${encodeURIComponent(e.id)}`, { method: 'DELETE' }); load(); }}>
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function PermissionsPanel({ settings, onUpdateSettings }: { settings: Settings; onUpdateSettings: (p: Partial<Settings>) => Promise<void> }) {
  const perms: Record<string, string> = (settings as any).toolPermissions || {};
  const tools = ['web_search', 'wikipedia', 'weather', 'crypto', 'web_fetch', 'calculator', 'chess', 'mcp'];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {tools.map((t) => (
        <div key={t} className="setting-row">
          <div>
            <strong style={{ fontFamily: 'var(--loci-font-mono)', fontSize: 13 }}>{t}</strong>
            <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Approval policy for this built-in tool.</div>
          </div>
          <select
            className="field-select"
            style={{ width: 130 }}
            value={perms[t] || 'auto'}
            onChange={(e) => onUpdateSettings({ toolPermissions: { ...perms, [t]: e.target.value } } as any)}
          >
            <option value="auto">Auto-run</option>
            <option value="ask">Ask first</option>
            <option value="off">Disabled</option>
          </select>
        </div>
      ))}
    </div>
  );
}

export function LinkPanel({ onToast }: { onToast: (m: string) => void }) {
  const [info, setInfo] = useState<{ ip: string; port: number; url: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch('/api/link/info').then((r) => r.json()).then(setInfo).catch(() => {});
  }, []);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <strong>Link Companion Device (LAN)</strong>
      <div style={{ fontSize: 12.5, color: 'var(--loci-text-secondary)' }}>
        Pair a phone or tablet on the same local network using the pairing URL and token below.
      </div>
      {info && (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input className="field-input" readOnly value={info.url} />
            <button
              className="pill-btn"
              onClick={() => {
                navigator.clipboard.writeText(info.url);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
                onToast('Pairing link copied');
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--loci-text-tertiary)' }}>
            Pairing code: <strong style={{ color: 'var(--loci-text-primary)', fontFamily: 'var(--loci-font-mono)' }}>{info.token}</strong> · Host: {info.ip}:{info.port}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)' }}>
            On Linux, open the pairing URL from another device on the same LAN while <code>fossai</code> is running.
          </div>
        </>
      )}
    </div>
  );
}

export function DiagnosticsPanel() {
  const [d, setD] = useState<any>(null);
  const load = () => fetch('/api/diagnostics').then((r) => r.json()).then(setD).catch(() => {});
  useEffect(() => { load(); }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 12.5, color: 'var(--loci-text-secondary)' }}>Live Linux runtime & storage diagnostics</span>
        <button className="pill-btn" onClick={load}><RefreshCw size={13} /> Refresh</button>
      </div>
      {d && (
        <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 12.5 }}>
          <div><strong>OS:</strong> {d.os}</div>
          <div><strong>Node.js:</strong> {d.node}</div>
          <div><strong>Native Binary:</strong> {d.nativeBinary ? '✅ fossai-desktop' : '❌ missing'}</div>
          <div><strong>SQLite Size:</strong> {(d.dbBytes / 1024).toFixed(1)} KB</div>
          <div><strong>FTS5 Indexed:</strong> {d.ftsIndexedMessages} messages</div>
          <div><strong>LAN IP:</strong> {d.lanIp}:{d.port}</div>
          <div><strong>pdftotext (PDF):</strong> {d.tools?.pdftotext ? '✅ installed' : '❌ missing'}</div>
          <div><strong>unzip (DOCX/XLSX):</strong> {d.tools?.unzip ? '✅ installed' : '❌ missing'}</div>
          <div><strong>ffmpeg (Audio):</strong> {d.tools?.ffmpeg ? '✅ installed' : '❌ missing'}</div>
          <div><strong>whisper (Offline STT):</strong> {d.tools?.whisper ? '✅ installed' : 'not installed'}</div>
        </div>
      )}
    </div>
  );
}
