import { randomBytes, createHash } from 'node:crypto';
import { getAllSettings, setSetting } from './db.mjs';

// Real OAuth 2.0 + PKCE (RFC 7636 / RFC 8252) for Google & Microsoft Mail

const PROVIDERS = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile https://mail.google.com/',
  },
  microsoft: {
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'openid email profile offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send',
  },
};

const pendingPkce = new Map();

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function startOAuthFlow(provider, clientId, redirectUri) {
  const cfg = PROVIDERS[provider];
  if (!cfg) return { ok: false, error: `Unsupported OAuth provider: ${provider}` };
  const settings = getAllSettings();
  const resolvedClientId =
    clientId ||
    (provider === 'google'
      ? settings.googleClientId || process.env.FOSSAI_GOOGLE_CLIENT_ID
      : settings.microsoftClientId || process.env.FOSSAI_MICROSOFT_CLIENT_ID);
  if (!resolvedClientId) return { ok: false, error: `${provider} OAuth Client ID is required (set in Settings → Mail Accounts or FOSSAI_${provider.toUpperCase()}_CLIENT_ID).` };

  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  const state = base64Url(randomBytes(16));

  pendingPkce.set(state, { provider, clientId: resolvedClientId, redirectUri, verifier, createdAt: Date.now() });

  const url = new URL(cfg.authUrl);
  url.searchParams.set('client_id', resolvedClientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', cfg.scope);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');

  return { ok: true, provider, state, authUrl: url.toString(), redirectUri };
}

export async function completeOAuthCallback(state, code) {
  const entry = pendingPkce.get(state);
  if (!entry) return { ok: false, error: 'Invalid or expired OAuth state.' };
  pendingPkce.delete(state);

  const cfg = PROVIDERS[entry.provider];
  const body = new URLSearchParams({
    client_id: entry.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: entry.redirectUri,
    code_verifier: entry.verifier,
  });

  const res = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) return { ok: false, error: json.error_description || json.error || `HTTP ${res.status}` };

  const tokens = getAllSettings().oauthTokens || {};
  tokens[entry.provider] = {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + (json.expires_in || 3600) * 1000,
    scope: json.scope,
  };
  setSetting('oauthTokens', tokens);
  return { ok: true, provider: entry.provider, expires_at: tokens[entry.provider].expires_at };
}

export function getOAuthStatus() {
  const tokens = getAllSettings().oauthTokens || {};
  return {
    google: { connected: Boolean(tokens.google?.access_token), expires_at: tokens.google?.expires_at || null },
    microsoft: { connected: Boolean(tokens.microsoft?.access_token), expires_at: tokens.microsoft?.expires_at || null },
  };
}
