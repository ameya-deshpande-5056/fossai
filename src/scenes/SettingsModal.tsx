import { useEffect, useState } from 'react';
import {
  X,
  Palette,
  Cpu,
  Brain,
  Sparkles,
  Bot,
  Plug,
  Database,
  Sliders,
  Plus,
  Trash2,
  Download,
  Mail,
  Shield,
  Webhook,
  QrCode,
  Activity,
} from 'lucide-react';
import { api } from '../api';
import { ModelManagerPanel } from '../components/ModelManagerPanel';
import { MailAccountsPanel, ExtensionsPanel, PermissionsPanel, LinkPanel, DiagnosticsPanel } from '../components/SettingsExtraPanels';
import { BotsAndChannelsPanel, UsageMeterPanel, ToolApprovalsPanel, LocaleSelectorPanel, PhoneLinkQrPanel } from '../components/SettingsParityPanels';
import type { Agent, FontChoice, McpServer, Memory, Settings, Skill, ThemeMode } from '../types';

type Tab = 'general' | 'appearance' | 'models' | 'local-models' | 'memories' | 'skills' | 'agents' | 'mcp' | 'mail-accounts' | 'permissions' | 'extensions' | 'link' | 'diagnostics' | 'data';

export function SettingsModal({
  open,
  onClose,
  settings,
  onUpdateSettings,
  onRefreshData,
  onOpenOnboarding,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onUpdateSettings: (patch: Partial<Settings>) => Promise<void>;
  onRefreshData: () => void;
  onOpenOnboarding?: () => void;
  onToast: (msg: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('appearance');
  const [memories, setMemories] = useState<Memory[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [mcp, setMcp] = useState<McpServer[]>([]);
  const [mcpProbe, setMcpProbe] = useState<Record<string, { status: string; tools?: number; error?: string }>>({});
  const [newMemory, setNewMemory] = useState('');
  const [newSkillSlash, setNewSkillSlash] = useState('');
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillPrompt, setNewSkillPrompt] = useState('');

  useEffect(() => {
    if (!open) return;
    api.listMemories().then(setMemories).catch(() => {});
    api.listSkills().then(setSkills).catch(() => {});
    api.listAgents().then(setAgents).catch(() => {});
    api.listMcp().then(setMcp).catch(() => {});
  }, [open]);

  if (!open) return null;

  const nav: Array<{ id: Tab; label: string; icon: any }> = [
    { id: 'general', label: 'General', icon: Sliders },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'models', label: 'Models & APIs', icon: Cpu },
    { id: 'local-models', label: 'Model Manager', icon: Download },
    { id: 'memories', label: 'Memories', icon: Brain },
    { id: 'skills', label: 'Skills', icon: Sparkles },
    { id: 'agents', label: 'Local Agents', icon: Bot },
    { id: 'mcp', label: 'MCP Servers', icon: Plug },
    { id: 'mail-accounts', label: 'Mail Accounts', icon: Mail },
    { id: 'permissions', label: 'Permissions', icon: Shield },
    { id: 'extensions', label: 'Extensions', icon: Webhook },
    { id: 'link', label: 'Link Device', icon: QrCode },
    { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
    { id: 'data', label: 'Data & Backup', icon: Database },
  ];

  const Toggle = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
    <button className={`switch${on ? ' on' : ''}`} onClick={onClick} role="switch" aria-checked={on}>
      <span className="switch-knob" />
    </button>
  );

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <div className="settings-nav">
          <div style={{ fontWeight: 700, fontSize: 15, padding: '6px 10px 12px', color: 'var(--loci-text-primary)' }}>
            Settings
          </div>
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`settings-nav-item${tab === item.id ? ' active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="settings-content">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0, fontSize: 19 }}>{nav.find((n) => n.id === tab)?.label}</h2>
            <button className="icon-btn" onClick={onClose}><X size={17} /></button>
          </div>

          {tab === 'general' && (
            <div>
              <div className="setting-row">
                <div>
                  <strong>Display name</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Used in local greetings and exports.</div>
                </div>
                <input
                  className="field-input"
                  style={{ width: 220 }}
                  value={settings.userName || ''}
                  onChange={(e) => onUpdateSettings({ userName: e.target.value })}
                />
              </div>
              <div className="setting-row">
                <div>
                  <strong>Web search tools</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Enable live DuckDuckGo, Wikipedia, Open-Meteo & CoinGecko lookups.</div>
                </div>
                <Toggle on={Boolean(settings.webSearchEnabled)} onClick={() => onUpdateSettings({ webSearchEnabled: !settings.webSearchEnabled })} />
              </div>
              <div className="setting-row">
                <div>
                  <strong>Memory injection</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Include saved memories in assistant context automatically.</div>
                </div>
                <Toggle on={Boolean(settings.memoryEnabled)} onClick={() => onUpdateSettings({ memoryEnabled: !settings.memoryEnabled })} />
              </div>
              <div className="setting-row">
                <div>
                  <strong>Focus mode</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Matches Loci Android FocusMode steering.</div>
                </div>
                <select
                  className="field-select"
                  style={{ width: 160 }}
                  value={(settings as any).focusMode || 'general'}
                  onChange={(e) => onUpdateSettings({ focusMode: e.target.value } as any)}
                >
                  <option value="general">General</option>
                  <option value="writing">Writing</option>
                  <option value="code">Code</option>
                  <option value="research">Research</option>
                </select>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Reasoning level</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Controls reasoning depth guidance per turn.</div>
                </div>
                <select
                  className="field-select"
                  style={{ width: 160 }}
                  value={(settings as any).reasoningLevel || 'medium'}
                  onChange={(e) => onUpdateSettings({ reasoningLevel: e.target.value } as any)}
                >
                  <option value="off">Off</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Response length</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Matches Loci Android ResponseLengthPreference.</div>
                </div>
                <select
                  className="field-select"
                  style={{ width: 160 }}
                  value={(settings as any).responseLength || 'balanced'}
                  onChange={(e) => onUpdateSettings({ responseLength: e.target.value } as any)}
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
              {onOpenOnboarding && (
                <div className="setting-row">
                  <div>
                    <strong>Welcome tour</strong>
                    <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Re-open the first-run onboarding wizard.</div>
                  </div>
                  <button className="pill-btn" onClick={() => { onClose(); onOpenOnboarding(); }}>
                    Launch Tour
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'appearance' && (
            <div>
              <div className="setting-row">
                <div>
                  <strong>Theme</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Warm paper light or obsidian dark palette.</div>
                </div>
                <select
                  className="field-select"
                  style={{ width: 180 }}
                  value={settings.theme}
                  onChange={(e) => onUpdateSettings({ theme: e.target.value as ThemeMode })}
                >
                  <option value="light">Light (Warm Paper)</option>
                  <option value="dark">Dark (Obsidian)</option>
                  <option value="system">System</option>
                </select>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Typography</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Choose from all 5 typefaces shipped with Loci.</div>
                </div>
                <select
                  className="field-select"
                  style={{ width: 180 }}
                  value={settings.font}
                  onChange={(e) => onUpdateSettings({ font: e.target.value as FontChoice })}
                >
                  <option value="inter">Inter</option>
                  <option value="figtree">Figtree</option>
                  <option value="literata">Literata (Serif)</option>
                  <option value="young-serif">Young Serif</option>
                  <option value="opendyslexic">OpenDyslexic</option>
                </select>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Reduce motion</strong>
                  <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>Disable orbital, spring, and transition animations.</div>
                </div>
                <Toggle on={Boolean(settings.reduceMotion)} onClick={() => onUpdateSettings({ reduceMotion: !settings.reduceMotion })} />
              </div>
            </div>
          )}

          {tab === 'models' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Default Provider</div>
                <select
                  className="field-select"
                  value={settings.defaultProvider}
                  onChange={(e) => onUpdateSettings({ defaultProvider: e.target.value })}
                >
                  <option value="auto">Auto (best available)</option>
                  <option value="fossai-infer">Native fossai-infer (local GGUF)</option>
                  <option value="ollama">Ollama (local)</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="custom">Custom OpenAI-Compatible</option>
                </select>
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Ollama URL</div>
                <input className="field-input" value={settings.ollamaUrl || ''} onChange={(e) => onUpdateSettings({ ollamaUrl: e.target.value })} placeholder="http://127.0.0.1:11434" />
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>OpenAI API Key</div>
                <input type="password" className="field-input" value={settings.openaiApiKey || ''} onChange={(e) => onUpdateSettings({ openaiApiKey: e.target.value })} placeholder="sk-..." />
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Anthropic API Key</div>
                <input type="password" className="field-input" value={settings.anthropicApiKey || ''} onChange={(e) => onUpdateSettings({ anthropicApiKey: e.target.value })} placeholder="sk-ant-..." />
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Google Gemini API Key</div>
                <input type="password" className="field-input" value={settings.geminiApiKey || ''} onChange={(e) => onUpdateSettings({ geminiApiKey: e.target.value })} placeholder="AIza..." />
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Custom Endpoint URL (llama.cpp / LM Studio / vLLM)</div>
                <input className="field-input" value={settings.customBaseUrl || ''} onChange={(e) => onUpdateSettings({ customBaseUrl: e.target.value })} placeholder="http://127.0.0.1:1234/v1" />
              </label>
            </div>
          )}

          {tab === 'local-models' && <ModelManagerPanel onToast={onToast} onUpdateSettings={onUpdateSettings} />}

          {tab === 'memories' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="field-input" value={newMemory} onChange={(e) => setNewMemory(e.target.value)} placeholder="Add a persistent fact or preference…" />
                <button
                  className="pill-btn primary"
                  onClick={async () => {
                    if (!newMemory.trim()) return;
                    const m = await api.createMemory({ content: newMemory.trim(), category: 'fact' });
                    setMemories((p) => [m, ...p]);
                    setNewMemory('');
                    onToast('Memory saved');
                  }}
                >
                  <Plus size={14} /> Add
                </button>
              </div>
              {memories.map((m) => (
                <div key={m.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12 }}>
                  <div>
                    <div style={{ fontSize: 13.5 }}>{m.content}</div>
                    <div style={{ fontSize: 11, color: 'var(--loci-text-tertiary)' }}>{m.scope} · {m.category}</div>
                  </div>
                  <button
                    className="row-mini-btn"
                    onClick={async () => {
                      await api.deleteMemory(m.id);
                      setMemories((p) => p.filter((x) => x.id !== m.id));
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'skills' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="field-input" style={{ width: 130 }} value={newSkillSlash} onChange={(e) => setNewSkillSlash(e.target.value)} placeholder="/review" />
                  <input className="field-input" value={newSkillName} onChange={(e) => setNewSkillName(e.target.value)} placeholder="Skill name" />
                </div>
                <textarea className="field-textarea" rows={2} value={newSkillPrompt} onChange={(e) => setNewSkillPrompt(e.target.value)} placeholder="Prompt template (use {{input}})" />
                <button
                  className="pill-btn primary"
                  style={{ alignSelf: 'flex-end' }}
                  onClick={async () => {
                    if (!newSkillSlash.trim() || !newSkillName.trim()) return;
                    const s = await api.createSkill({ slash: newSkillSlash.trim(), name: newSkillName.trim(), prompt_template: newSkillPrompt || '{{input}}' });
                    setSkills((p) => [...p, s]);
                    setNewSkillSlash(''); setNewSkillName(''); setNewSkillPrompt('');
                    onRefreshData();
                    onToast('Skill created');
                  }}
                >
                  Create Skill
                </button>
              </div>
              {skills.map((s) => (
                <div key={s.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12 }}>
                  <div>
                    <strong style={{ color: 'var(--loci-accent)', fontFamily: 'var(--loci-font-mono)', marginRight: 8 }}>{s.slash}</strong>
                    <strong>{s.name}</strong>
                    <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>{s.description}</div>
                  </div>
                  <button
                    className="row-mini-btn"
                    onClick={async () => {
                      await api.deleteSkill(s.id);
                      setSkills((p) => p.filter((x) => x.id !== s.id));
                      onRefreshData();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'agents' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {agents.map((a) => (
                <div key={a.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                  <span style={{ width: 34, height: 34, borderRadius: 10, background: a.avatar_color, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>
                    {a.name[0]}
                  </span>
                  <div style={{ flex: 1 }}>
                    <strong>{a.name}</strong>
                    <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>{a.description}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'mcp' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {mcp.map((s) => (
                <div key={s.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong>{s.name}</strong>
                    <span style={{ marginLeft: 8, fontSize: 11, color: mcpProbe[s.id]?.status === 'connected' ? 'var(--loci-status-green)' : 'var(--loci-text-tertiary)' }}>
                      {mcpProbe[s.id]?.status || s.status}
                      {mcpProbe[s.id]?.tools !== undefined ? ` (${mcpProbe[s.id].tools} tools)` : ''}
                    </span>
                    <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)', fontFamily: 'var(--loci-font-mono)' }}>{s.url}</div>
                    <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>{s.description}</div>
                    {mcpProbe[s.id]?.error && <div style={{ fontSize: 11, color: 'var(--loci-danger)', marginTop: 2 }}>{mcpProbe[s.id].error}</div>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      className="pill-btn"
                      onClick={async () => {
                        setMcpProbe((p) => ({ ...p, [s.id]: { status: 'probing…' } }));
                        const r = await fetch(`/api/mcp/${encodeURIComponent(s.id)}/probe`, { method: 'POST' });
                        const d = await r.json();
                        setMcpProbe((p) => ({ ...p, [s.id]: { status: d.status, tools: d.tools?.length || 0, error: d.error } }));
                        onToast(`${s.name}: ${d.status}`);
                      }}
                    >
                      Probe
                    </button>
                    <Toggle
                      on={Boolean(s.enabled)}
                      onClick={async () => {
                        const updated = await api.patchMcp(s.id, { enabled: s.enabled ? 0 : 1 });
                        setMcp((p) => p.map((x) => (x.id === s.id ? updated : x)));
                        onToast(`${s.name} ${updated.enabled ? 'enabled' : 'disabled'}`);
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'mail-accounts' && <MailAccountsPanel onToast={onToast} />}
          {tab === 'permissions' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <PermissionsPanel settings={settings} onUpdateSettings={onUpdateSettings} />
              <ToolApprovalsPanel />
            </div>
          )}
          {tab === 'extensions' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <ExtensionsPanel onToast={onToast} />
              <BotsAndChannelsPanel />
            </div>
          )}
          {tab === 'link' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <LinkPanel onToast={onToast} />
              <PhoneLinkQrPanel />
            </div>
          )}
          {tab === 'diagnostics' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <UsageMeterPanel />
              <LocaleSelectorPanel locale={(settings as unknown as { locale?: string }).locale || 'en'} onChange={(code) => onUpdateSettings({ locale: code } as Partial<Settings>)} />
              <DiagnosticsPanel />
            </div>
          )}

          {tab === 'data' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card">
                <strong>Local SQLite Storage</strong>
                <div style={{ fontSize: 12.5, color: 'var(--loci-text-secondary)', marginTop: 4 }}>
                  All conversations, memories, mail, recordings, images, and slides are stored locally in <code>data/fossai.db</code>. Zero telemetry is sent anywhere.
                </div>
                <button
                  className="pill-btn primary"
                  style={{ marginTop: 12 }}
                  onClick={async () => {
                    const data = await api.exportBackup();
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = `fossai-backup-${new Date().toISOString().slice(0, 10)}.json`;
                    a.click();
                    onToast('Backup exported');
                  }}
                >
                  <Download size={14} /> Export Full Backup (JSON)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
