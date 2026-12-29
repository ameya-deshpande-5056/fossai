// server/db-migrations.mjs — Full Loci v2.3.5 (Windows) + v1.3.89 (Android) schema breadth
// Adds extended tables idempotently alongside the core 15 tables + FTS5.
export function applyExtendedMigrations(db) {
  db.exec(`
    -- Execution checkpoints, streams & run parts
    CREATE TABLE IF NOT EXISTS checkpoints (id TEXT PRIMARY KEY, conversation_id TEXT, step INTEGER DEFAULT 0, state_json TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS streams (id TEXT PRIMARY KEY, conversation_id TEXT, message_id TEXT, status TEXT DEFAULT 'open', cursor INTEGER DEFAULT 0, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS run_parts (id TEXT PRIMARY KEY, run_id TEXT, kind TEXT, payload_json TEXT, seq INTEGER DEFAULT 0, created_at INTEGER);

    -- Drafts & send pipeline
    CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, scope TEXT, target_id TEXT, body TEXT, meta_json TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS draft_actions (id TEXT PRIMARY KEY, draft_id TEXT, action TEXT, status TEXT DEFAULT 'pending', created_at INTEGER);
    CREATE TABLE IF NOT EXISTS draft_attachments (id TEXT PRIMARY KEY, draft_id TEXT, file_id TEXT, name TEXT, size INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS draft_preparations (id TEXT PRIMARY KEY, draft_id TEXT, prepared_json TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS native_send_attempts (id TEXT PRIMARY KEY, target TEXT, status TEXT, error TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS pending_hf (id TEXT PRIMARY KEY, repo_id TEXT, filename TEXT, status TEXT, progress REAL DEFAULT 0, updated_at INTEGER);

    -- Semantic chunking & vector indices
    CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, source_type TEXT, source_id TEXT, seq INTEGER, text TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS chunk_words (chunk_id TEXT, word TEXT, freq INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS chunk_vectors (chunk_id TEXT PRIMARY KEY, dims INTEGER, vector_blob TEXT, model TEXT);
    CREATE TABLE IF NOT EXISTS containers (id TEXT PRIMARY KEY, kind TEXT, name TEXT, meta_json TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS memberships (container_id TEXT, item_id TEXT, role TEXT DEFAULT 'member', PRIMARY KEY (container_id, item_id));
    CREATE TABLE IF NOT EXISTS roots (id TEXT PRIMARY KEY, path TEXT UNIQUE, label TEXT, indexed_at INTEGER);

    -- Mail sync & embeddings
    CREATE TABLE IF NOT EXISTS mail_changes (id TEXT PRIMARY KEY, account_id TEXT, uid TEXT, change_type TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS mail_embedding_meta (message_id TEXT PRIMARY KEY, model TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS mail_embedding_vectors (message_id TEXT PRIMARY KEY, dims INTEGER, vector_blob TEXT);
    CREATE TABLE IF NOT EXISTS folder_creations (id TEXT PRIMARY KEY, account_id TEXT, folder_name TEXT, status TEXT, created_at INTEGER);

    -- Memory scrubbing, origins & vector tables
    CREATE TABLE IF NOT EXISTS memory_grams (memory_id TEXT, gram TEXT);
    CREATE TABLE IF NOT EXISTS memory_meta (memory_id TEXT PRIMARY KEY, source TEXT DEFAULT 'user', confidence REAL DEFAULT 1.0, scrubbed INTEGER DEFAULT 0, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS memory_native_origins (memory_id TEXT PRIMARY KEY, origin_app TEXT, origin_ref TEXT, imported_at INTEGER);
    CREATE TABLE IF NOT EXISTS memory_text_scrubbed (memory_id TEXT PRIMARY KEY, text_scrubbed TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS memory_vector_meta (memory_id TEXT PRIMARY KEY, model TEXT, dims INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS memory_vector_scrubbed (memory_id TEXT PRIMARY KEY, vector_blob TEXT);
    CREATE TABLE IF NOT EXISTS tombstones (id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, deleted_at INTEGER);
    CREATE TABLE IF NOT EXISTS rebuild_state (name TEXT PRIMARY KEY, status TEXT, cursor TEXT, updated_at INTEGER);

    -- Android Room parity tables
    CREATE TABLE IF NOT EXISTS temporary_chat_purges (conversation_id TEXT PRIMARY KEY, purge_after INTEGER, reason TEXT DEFAULT 'temporary', created_at INTEGER);
    CREATE TABLE IF NOT EXISTS link_conversation_mirror_sources (conversation_id TEXT PRIMARY KEY, peer_id TEXT, readonly INTEGER DEFAULT 1, granted_at INTEGER);
    CREATE TABLE IF NOT EXISTS downloaded_models (id TEXT PRIMARY KEY, name TEXT, path TEXT, format TEXT, size_bytes INTEGER, sha256 TEXT, active INTEGER DEFAULT 0, downloaded_at INTEGER);

    -- Calendar, tasks, day plan, scratchpad, recipes
    CREATE TABLE IF NOT EXISTS calendar_events (id TEXT PRIMARY KEY, title TEXT NOT NULL, start_iso TEXT NOT NULL, end_iso TEXT, location TEXT, description TEXT, source TEXT DEFAULT 'local', uid_hash TEXT UNIQUE, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS calendar_undo_log (id TEXT PRIMARY KEY, event_id TEXT, action TEXT, prev_json TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS scheduled_tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, cron_or_iso TEXT, command TEXT, enabled INTEGER DEFAULT 1, last_run INTEGER, next_run INTEGER, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS day_plans (date_iso TEXT PRIMARY KEY, summary TEXT, blocks_json TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS scratchpad_notes (id TEXT PRIMARY KEY, title TEXT, body TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, title TEXT NOT NULL, servings INTEGER DEFAULT 2, prep_minutes INTEGER DEFAULT 15, ingredients_json TEXT, steps_json TEXT, notes TEXT, tags_json TEXT, created_at INTEGER, updated_at INTEGER);

    -- Usage stats, tool approval levels, consent & nudges
    CREATE TABLE IF NOT EXISTS usage_events (id TEXT PRIMARY KEY, provider TEXT, model TEXT, prompt_tokens INTEGER DEFAULT 0, completion_tokens INTEGER DEFAULT 0, duration_ms INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS tool_approvals (tool_name TEXT PRIMARY KEY, approval_level TEXT DEFAULT 'auto', updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS consent_log (id TEXT PRIMARY KEY, action TEXT, target TEXT, decision TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS nudges (id TEXT PRIMARY KEY, kind TEXT, title TEXT, body TEXT, dismissed INTEGER DEFAULT 0, created_at INTEGER);

    -- Code index, custom voices, bots/channels, link peers, notifications & deep research
    CREATE TABLE IF NOT EXISTS code_index_files (path TEXT PRIMARY KEY, lang TEXT, mtime INTEGER, size INTEGER, hash TEXT, indexed_at INTEGER);
    CREATE TABLE IF NOT EXISTS code_index_symbols (id TEXT PRIMARY KEY, file_path TEXT, name TEXT, kind TEXT, line INTEGER, signature TEXT);
    CREATE TABLE IF NOT EXISTS custom_voices (id TEXT PRIMARY KEY, name TEXT, sample_path TEXT, notes TEXT, engine TEXT DEFAULT 'piper', created_at INTEGER);
    CREATE TABLE IF NOT EXISTS bot_channels (id TEXT PRIMARY KEY, platform TEXT, channel_name TEXT, webhook_url TEXT, token_masked TEXT, enabled INTEGER DEFAULT 1, voice_enabled INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS link_peers (id TEXT PRIMARY KEY, name TEXT, psk_fingerprint TEXT, transport TEXT DEFAULT 'websocket', readonly_mirror INTEGER DEFAULT 1, last_seen INTEGER, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS link_grants (id TEXT PRIMARY KEY, peer_id TEXT, scope TEXT, expires_at INTEGER, revoked INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS app_notifications (id TEXT PRIMARY KEY, title TEXT, body TEXT, kind TEXT DEFAULT 'info', read INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS research_runs (id TEXT PRIMARY KEY, query TEXT, status TEXT, plan_json TEXT, findings_json TEXT, report_md TEXT, created_at INTEGER, updated_at INTEGER);

    -- Indexes for hot queries
    CREATE INDEX IF NOT EXISTS idx_calendar_start ON calendar_events(start_iso);
    CREATE INDEX IF NOT EXISTS idx_code_sym_name ON code_index_symbols(name);
    CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_temp_purge ON temporary_chat_purges(purge_after);
    CREATE INDEX IF NOT EXISTS idx_memory_grams_gram ON memory_grams(gram);
  `);
}

export function purgeExpiredTemporaryChats(db) {
  const ts = Date.now();
  const expired = db.prepare('SELECT conversation_id FROM temporary_chat_purges WHERE purge_after <= ?').all(ts);
  for (const row of expired) {
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(row.conversation_id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(row.conversation_id);
    db.prepare('DELETE FROM temporary_chat_purges WHERE conversation_id = ?').run(row.conversation_id);
  }
  return expired.length;
}
