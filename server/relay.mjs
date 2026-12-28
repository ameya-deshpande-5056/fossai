import { createHmac, randomBytes } from 'node:crypto';
import { getAllSettings, setSetting } from './db.mjs';
import { getLanIp } from './diagnostics.mjs';

// Clean-room self-hosted LAN/Tailscale companion relay (replaces proprietary askloci.ai cloud relay)

const relayQueue = [];

function getSecret() {
  let s = getAllSettings().relaySecret;
  if (!s) {
    s = randomBytes(24).toString('hex');
    setSetting('relaySecret', s);
  }
  return s;
}

export function signRelayToken(deviceId) {
  const payload = `${deviceId}.${Date.now()}`;
  const sig = createHmac('sha256', getSecret()).update(payload).digest('hex').slice(0, 24);
  return `${payload}.${sig}`;
}

export function verifyRelayToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = createHmac('sha256', getSecret()).update(payload).digest('hex').slice(0, 24);
  return parts[2] === expected;
}

export function getRelayStatus(port = 4319) {
  const ip = getLanIp();
  return {
    mode: 'self-hosted-local',
    cloudRelayDisabled: true,
    endpoint: `http://${ip}:${port}/api/relay`,
    queuedMessages: relayQueue.length,
  };
}

export function pushRelayMessage(deviceId, content) {
  const msg = { id: randomBytes(6).toString('hex'), deviceId, content, ts: Date.now() };
  relayQueue.push(msg);
  if (relayQueue.length > 200) relayQueue.shift();
  return msg;
}

export function listRelayMessages() {
  return relayQueue;
}
