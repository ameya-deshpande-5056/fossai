import net from 'node:net';
import tls from 'node:tls';

function connectLine(host, port, useTls, sendOnGreeting, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    const started = Date.now();
    const finish = (res) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve({ ...res, durationMs: Date.now() - started });
    };

    const opts = { host, port: Number(port), rejectUnauthorized: false };
    const sock = useTls ? tls.connect(opts) : net.connect(opts);
    sock.setTimeout(timeoutMs);

    sock.on('timeout', () => finish({ ok: false, error: `Connection timed out (${host}:${port})` }));
    sock.on('error', (err) => finish({ ok: false, error: err.message }));
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (sendOnGreeting && buf.includes('\n')) {
        const cmd = sendOnGreeting;
        sendOnGreeting = null;
        sock.write(cmd);
        return;
      }
      if (buf.length > 0 && (buf.includes('OK') || buf.includes('250') || buf.includes('BAD') || buf.includes('NO') || buf.length > 1024)) {
        finish({ ok: true, banner: buf.trim().slice(0, 400) });
      }
    });
  });
}

export async function probeImap(host, port = 993) {
  if (!host) return { ok: false, error: 'IMAP host required' };
  return connectLine(host, port, Number(port) === 993, 'A1 CAPABILITY\r\n');
}

export async function probeSmtp(host, port = 465) {
  if (!host) return { ok: false, error: 'SMTP host required' };
  return connectLine(host, port, Number(port) === 465, 'EHLO fossai.local\r\n');
}
