import tls from 'node:tls';

// Zero-dependency TLS IMAP client (port 993) for fetching recent inbox headers/envelopes.
function runImapSession(host, port, commands, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    let idx = 0;
    const responses = [];
    const finish = (res) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(res);
    };

    const sock = tls.connect({ host, port: Number(port) || 993, rejectUnauthorized: false });
    sock.setTimeout(timeoutMs);
    sock.on('timeout', () => finish({ ok: false, error: 'IMAP session timed out', responses }));
    sock.on('error', (err) => finish({ ok: false, error: err.message, responses }));

    const sendNext = () => {
      if (idx >= commands.length) {
        return finish({ ok: true, responses });
      }
      const cmd = commands[idx++];
      sock.write(`${cmd}\r\n`);
    };

    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (idx === 0 && buf.includes('\n')) {
        buf = '';
        return sendNext();
      }
      const tag = `A${idx}`;
      const re = new RegExp(`^${tag} (OK|NO|BAD).*$`, 'm');
      if (re.test(buf)) {
        responses.push(buf);
        const failed = new RegExp(`^${tag} (NO|BAD)`, 'm').test(buf);
        const last = buf;
        buf = '';
        if (failed) return finish({ ok: false, error: last.trim().slice(0, 240), responses });
        return sendNext();
      }
    });
  });
}

function escapeImap(s) {
  return `"${String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function fetchImapInbox({ host, port = 993, username, password, limit = 15 }) {
  if (!host || !username || !password) {
    return { ok: false, error: 'Host, username, and app password are required.' };
  }
  const cmds = [
    `A1 LOGIN ${escapeImap(username)} ${escapeImap(password)}`,
    'A2 SELECT INBOX',
    `A3 SEARCH ALL`,
    'A4 LOGOUT',
  ];
  const session = await runImapSession(host, port, cmds);
  if (!session.ok) return { ok: false, error: session.error, messages: [] };

  const searchResp = session.responses[2] || '';
  const m = searchResp.match(/\* SEARCH (.+)/);
  const ids = m ? m[1].trim().split(/\s+/).filter(Boolean).slice(-limit).reverse() : [];
  if (ids.length === 0) return { ok: true, messages: [] };

  const range = ids.join(',');
  const fetchSession = await runImapSession(host, port, [
    `A1 LOGIN ${escapeImap(username)} ${escapeImap(password)}`,
    'A2 SELECT INBOX',
    `A3 FETCH ${range} (BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])`,
    'A4 LOGOUT',
  ]);
  if (!fetchSession.ok) return { ok: false, error: fetchSession.error, messages: [] };

  const raw = fetchSession.responses[2] || '';
  const blocks = raw.split(/\* \d+ FETCH/).slice(1);
  const messages = blocks.map((blk, i) => {
    const get = (hdr) => {
      const hm = blk.match(new RegExp(`^${hdr}:\\s*(.+)$`, 'im'));
      return hm ? hm[1].trim() : '';
    };
    const from = get('From');
    const nameMatch = from.match(/^"?([^"<]+)"?\s*<([^>]+)>/);
    return {
      sender_name: nameMatch ? nameMatch[1].trim() : from || 'Unknown',
      sender_email: nameMatch ? nameMatch[2].trim() : from,
      recipient: get('To') || username,
      subject: get('Subject') || '(No subject)',
      body: `Header date: ${get('Date') || 'Unknown'}\n\n(Fetched envelope via IMAP TLS from ${host})`,
      snippet: `From ${from || 'Unknown'} · ${get('Date') || ''}`.slice(0, 120),
      external_idx: i,
    };
  });
  return { ok: true, messages };
}
