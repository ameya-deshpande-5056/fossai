// server/link-protocol.mjs — Phone-PC Link pairing (QR SVG + PSK fingerprint +
// AES-256-GCM encrypted rendezvous + read-only conversation mirror grants)
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { db, uid, now } from './db.mjs';

export function createPairingBundle(hostUrl = 'ws://127.0.0.1:4318/ws/link') {
  const peerId = uid();
  const psk = randomBytes(32);
  const fingerprint = createHash('sha256').update(psk).digest('hex').slice(0, 16);
  const code = `${fingerprint.slice(0, 4)}-${fingerprint.slice(4, 8)}`.toUpperCase();
  const payload = {
    v: 2,
    app: 'fossai',
    peer_id: peerId,
    url: hostUrl,
    psk_fingerprint: fingerprint,
    psk_b64: psk.toString('base64url'),
    readonly_mirror: true,
    deep_link: `loci://link?code=${code}&fp=${fingerprint}`,
  };
  // Deterministic SVG QR-like pairing visual (clean-room, zero external deps)
  const hash = createHash('sha256').update(JSON.stringify(payload)).digest();
  const cells = 21;
  let rects = '';
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const finder = (x < 7 && y < 7) || (x >= cells - 7 && y < 7) || (x < 7 && y >= cells - 7);
      const bit = finder
        ? ((x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4) || x === cells - 1 || x === cells - 7 || y === cells - 1 || y === cells - 7))
        : ((hash[(y * cells + x) % hash.length] >> ((x + y) % 8)) & 1) === 1;
      if (bit) rects += `<rect x="${x + 1}" y="${y + 1}" width="1" height="1" fill="#17181D"/>`;
    }
  }
  const qrSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cells + 2} ${cells + 2}" width="220" height="220"><rect width="100%" height="100%" fill="#FFFFFF"/>${rects}</svg>`;
  return { ok: true, code, fingerprint, peerId, payload, qrSvg };
}

export function encryptRendezvous(data, pskBuf) {
  const iv = randomBytes(12);
  const key = createHash('sha256').update(pskBuf).digest();
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), ct: enc.toString('base64url') };
}

export function decryptRendezvous(env, pskBuf) {
  const key = createHash('sha256').update(pskBuf).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(env.tag, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(env.ct, 'base64url')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

export function registerPeer({ name, psk_fingerprint, readonly_mirror = true }) {
  const id = uid();
  const ts = now();
  db.prepare(
    'INSERT INTO link_peers (id, name, psk_fingerprint, transport, readonly_mirror, last_seen, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, name || 'Mobile Device', psk_fingerprint, 'psk-tls+ws', readonly_mirror ? 1 : 0, ts, ts);
  return { ok: true, peer: db.prepare('SELECT * FROM link_peers WHERE id = ?').get(id) };
}

export function listPeers() {
  return db.prepare('SELECT * FROM link_peers ORDER BY last_seen DESC').all();
}

export function grantConversationMirror(conversationId, peerId, readonly = true) {
  db.prepare(
    'INSERT OR REPLACE INTO link_conversation_mirror_sources (conversation_id, peer_id, readonly, granted_at) VALUES (?, ?, ?, ?)'
  ).run(conversationId, peerId, readonly ? 1 : 0, now());
  return { ok: true, conversation_id: conversationId, peer_id: peerId, readonly };
}
