// server/infer-daemon.mjs — Persistent background fossai-infer daemon client
// Eliminates per-turn cold reload, manages KV-cache snapshots, prefix rewind,
// memory-budgeted residency, and GBNF/chat-template commands over JSON-Lines IPC.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NATIVE_INFER = join(__dirname, '..', 'fossai-infer');

class InferenceDaemon {
  constructor() {
    this.proc = null;
    this.rl = null;
    this.ready = false;
    this.seq = 0;
    this.pending = new Map();
    this.loadedModel = null;
    this.lastResidency = null;
  }

  isAvailable() {
    return existsSync(NATIVE_INFER);
  }

  ensureStarted() {
    if (this.proc && this.proc.exitCode === null) return Promise.resolve(true);
    if (!this.isAvailable()) return Promise.resolve(false);

    return new Promise((resolve) => {
      this.proc = spawn(NATIVE_INFER, ['--daemon'], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.rl = readline.createInterface({ input: this.proc.stdout });

      let settled = false;
      const done = (val) => {
        if (!settled) { settled = true; resolve(val); }
      };

      this.rl.on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.event === 'ready') {
          this.ready = true;
          done(true);
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.residency) this.lastResidency = msg.residency;
          res(msg);
        }
      });

      this.proc.on('exit', () => {
        this.ready = false;
        this.proc = null;
        this.rl = null;
        for (const [, p] of this.pending) p.resolve({ ok: false, error: 'Daemon exited' });
        this.pending.clear();
        done(false);
      });

      setTimeout(() => done(this.ready), 3000);
    });
  }

  async send(cmd, payload = {}, timeoutMs = 15000) {
    const ok = await this.ensureStarted();
    if (!ok || !this.proc) return { ok: false, error: 'Inference daemon unavailable' };
    const id = String(++this.seq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `Daemon command "${cmd}" timed out` });
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      this.proc.stdin.write(JSON.stringify({ id, cmd, ...payload }) + '\n');
    });
  }

  async loadModel(modelPath, memoryBudgetMb = 4096) {
    const r = await this.send('load', { model: modelPath, memory_budget_mb: memoryBudgetMb });
    if (r.ok) this.loadedModel = modelPath;
    return r;
  }

  async loadLora(loraPath) {
    return this.send('load_lora', { path: loraPath });
  }

  async renderChat(arch, system, user) {
    return this.send('render_chat', { arch, system, user });
  }

  async saveKv(conversationId) {
    return this.send('kv_save', { conversation_id: conversationId });
  }

  async restoreKv(conversationId) {
    return this.send('kv_restore', { conversation_id: conversationId });
  }

  async rewind(prefixLen) {
    return this.send('rewind', { prefix_len: prefixLen });
  }

  async shedContext() {
    return this.send('shed_context');
  }

  async restoreContext() {
    return this.send('restore_context');
  }

  async getResidency() {
    return this.send('residency');
  }

  async shutdown() {
    if (!this.proc) return { ok: true };
    const r = await this.send('shutdown', {}, 2000);
    try { this.proc?.kill('SIGTERM'); } catch {}
    this.proc = null;
    this.ready = false;
    return r;
  }

  status() {
    return {
      running: Boolean(this.proc && this.proc.exitCode === null && this.ready),
      pid: this.proc?.pid || null,
      loadedModel: this.loadedModel,
      residency: this.lastResidency,
    };
  }
}

export const inferDaemon = new InferenceDaemon();
