import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';

import {
  clearMoomooSession,
  clearPendingMoomooPkce,
  loadMoomooSession,
  loadPendingMoomooPkce,
  loadRegisteredMoomooClient,
  type MoomooAuthSession,
  saveMoomooSession,
  savePendingMoomooPkce,
  saveRegisteredMoomooClient,
} from '@/services/moomooStorage';
import {
  formatMoomooAccountLabel,
  type MoomooAccount,
  type MoomooRawFill,
  type MoomooRawPosition,
  parseOAuthCallbackInput,
} from '@/utils/moomoo';

const MOOMOO_API_BASE = 'https://webapi.moomoo.com';
const MOBILE_OAUTH_BRIDGE_URL =
  'https://mikey1819.github.io/hold-my-stock/moomoo-callback.html';
export const MOOMOO_APP_RETURN_URL = 'holdmystock://moomoo-callback';
const MOOMOO_READ_SCOPES = 'trade:read accid:*';

function bytesToBase64Url(bytes: Uint8Array): string {
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += chars[(triple >> 18) & 63];
    out += chars[(triple >> 12) & 63];
    if (i + 1 < bytes.length) out += chars[(triple >> 6) & 63];
    if (i + 2 < bytes.length) out += chars[triple & 63];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBase64Url(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getMoomooRedirectUri(): string {
  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    window.location?.origin
  ) {
    return `${window.location.origin}/moomoo-callback`;
  }
  return MOBILE_OAUTH_BRIDGE_URL;
}

function buildRequestUrl(targetUrl: string): string {
  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    window.location?.hostname
  ) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return `/api/proxy?url=${encodeURIComponent(targetUrl)}`;
    }
  }
  return targetUrl;
}

async function moomooFetchJson<T>(
  pathOrUrl: string,
  init: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const fullUrl = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${MOOMOO_API_BASE}${pathOrUrl}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 12000);

  try {
    const res = await fetch(buildRequestUrl(fullUrl), {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
      body: init.body,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      const desc =
        (json &&
          (typeof json.error_description === 'string'
            ? json.error_description
            : typeof json.message === 'string'
              ? json.message
              : typeof json.error === 'string'
                ? json.error
                : null)) ||
        text.slice(0, 140) ||
        `HTTP ${res.status}`;
      throw new Error(`Moomoo API (${res.status}): ${desc}`);
    }

    if (!json) {
      throw new Error('Unexpected empty response from Moomoo API.');
    }

    if (json.s === 'error' || (typeof json.code === 'number' && json.code !== 0)) {
      const msg =
        (typeof json.m === 'string' && json.m) ||
        (typeof json.message === 'string' && json.message) ||
        (typeof json.error_description === 'string' && json.error_description) ||
        'Moomoo rejected the request.';
      throw new Error(msg);
    }

    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}> {
  const verifierBytes = await Crypto.getRandomBytesAsync(32);
  const stateBytes = await Crypto.getRandomBytesAsync(16);
  const codeVerifier = bytesToBase64Url(verifierBytes);
  const state = bytesToBase64Url(stateBytes);

  const shaB64 = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    codeVerifier,
    { encoding: Crypto.CryptoEncoding.BASE64 }
  );
  const codeChallenge = base64ToBase64Url(shaB64);

  return { codeVerifier, codeChallenge, state };
}

async function ensureRegisteredClientId(redirectUri: string): Promise<string> {
  const cached = await loadRegisteredMoomooClient(redirectUri);
  if (cached) return cached;

  const reg = await moomooFetchJson<{ client_id?: string }>('/oauth2/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: Platform.OS === 'web' ? 'HoldMyStock Web' : 'HoldMyStock Mobile',
    }),
  });

  if (!reg.client_id) {
    throw new Error('Moomoo OAuth client registration did not return a client_id.');
  }

  await saveRegisteredMoomooClient(reg.client_id, redirectUri);
  return reg.client_id;
}

/**
 * Prepares a read-only OAuth 2.1 + PKCE authorization session with Moomoo.
 * Persists the PKCE verifier securely on-device before launching the browser.
 */
export async function prepareMoomooOAuthLogin(): Promise<{
  authUrl: string;
  redirectUri: string;
  state: string;
}> {
  const redirectUri = getMoomooRedirectUri();
  const [clientId, pkce] = await Promise.all([
    ensureRegisteredClientId(redirectUri),
    generatePkcePair(),
  ]);

  await savePendingMoomooPkce({
    clientId,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    state: pkce.state,
    createdAt: Date.now(),
  });

  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
    state: pkce.state,
    scope: MOOMOO_READ_SCOPES,
    lang: 'en-us',
  });

  return {
    authUrl: `${MOOMOO_API_BASE}/oauth2/authorize/confirm?${query.toString()}`,
    redirectUri,
    state: pkce.state,
  };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

/**
 * Completes Moomoo OAuth PKCE exchange from either an intercepted redirect URL
 * or a manually pasted callback URL / authorization code.
 */
export async function completeMoomooOAuthCallback(
  rawUrlOrCode: string
): Promise<MoomooAuthSession> {
  const parsed = parseOAuthCallbackInput(rawUrlOrCode);
  if (parsed.error) {
    throw new Error(parsed.errorDescription || `Moomoo authorization declined (${parsed.error}).`);
  }
  if (!parsed.code) {
    throw new Error('No authorization code found. Please try connecting Moomoo again.');
  }

  const pending = await loadPendingMoomooPkce();
  if (!pending) {
    throw new Error('Login session expired — tap "Connect Moomoo" to start a fresh sign-in.');
  }
  if (parsed.state && parsed.state !== pending.state) {
    throw new Error('OAuth state mismatch — please start Moomoo login again for security.');
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: pending.clientId,
    code: parsed.code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.codeVerifier,
  });

  const tokenRes = await moomooFetchJson<TokenResponse>('/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  if (!tokenRes.access_token) {
    throw new Error('Moomoo token exchange succeeded without an access_token.');
  }

  const now = Date.now();
  const expiresInSec =
    typeof tokenRes.expires_in === 'number' && tokenRes.expires_in > 0
      ? tokenRes.expires_in
      : 7200;

  let session: MoomooAuthSession = {
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    accessToken: tokenRes.access_token,
    refreshToken: tokenRes.refresh_token ?? null,
    expiresAt: now + expiresInSec * 1000,
    scope: tokenRes.scope ?? MOOMOO_READ_SCOPES,
    accountId: null,
    accounts: [],
    connectedAt: now,
    lastSyncAt: null,
  };

  try {
    const accounts = await fetchMoomooAuthorizedAccounts(session.accessToken);
    const preferred = pickDefaultLiveAccount(accounts);
    session = {
      ...session,
      accounts,
      accountId: preferred?.accountId ?? null,
    };
  } catch {
    // Save session even if initial account discovery fails temporarily; sync will retry
  }

  await saveMoomooSession(session);
  await clearPendingMoomooPkce();
  return session;
}

export function pickDefaultLiveAccount(
  accounts: MoomooAccount[]
): MoomooAccount | null {
  if (accounts.length === 0) return null;
  const live = accounts.filter((a) => a.simAccType === 0);
  const pool = live.length > 0 ? live : accounts;
  // Prefer Moomoo MY (securityFirm === 7) if present, else first live account
  return pool.find((a) => a.securityFirm === 7) ?? pool[0];
}

export async function refreshMoomooSession(
  session: MoomooAuthSession
): Promise<MoomooAuthSession> {
  if (!session.refreshToken) {
    throw new Error('Moomoo session expired — please reconnect Moomoo in Settings.');
  }

  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: session.clientId,
    refresh_token: session.refreshToken,
  });

  const tokenRes = await moomooFetchJson<TokenResponse>('/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  if (!tokenRes.access_token) {
    await clearMoomooSession();
    throw new Error('Moomoo token refresh expired — please reconnect Moomoo.');
  }

  const expiresInSec =
    typeof tokenRes.expires_in === 'number' && tokenRes.expires_in > 0
      ? tokenRes.expires_in
      : 7200;

  const refreshed: MoomooAuthSession = {
    ...session,
    accessToken: tokenRes.access_token,
    // Keep existing refresh token if Moomoo does not rotate it
    refreshToken: tokenRes.refresh_token || session.refreshToken,
    expiresAt: Date.now() + expiresInSec * 1000,
    scope: tokenRes.scope || session.scope,
  };

  await saveMoomooSession(refreshed);
  return refreshed;
}

export async function getValidMoomooSession(): Promise<MoomooAuthSession> {
  const session = await loadMoomooSession();
  if (!session) {
    throw new Error('Moomoo is not connected yet.');
  }
  if (session.expiresAt - Date.now() < 5 * 60 * 1000) {
    return refreshMoomooSession(session);
  }
  return session;
}

export async function fetchMoomooAuthorizedAccounts(
  accessToken: string
): Promise<MoomooAccount[]> {
  const res = await moomooFetchJson<{
    d?: { accounts?: Record<string, unknown>[] };
    data?: { accounts?: Record<string, unknown>[] };
  }>('/api/v1.0/accounts/authorized_trd_accs', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const rawList = res.d?.accounts ?? res.data?.accounts ?? [];
  const out: MoomooAccount[] = [];
  for (const item of rawList) {
    const accountId = String(item.account_id ?? '').trim();
    if (!accountId) continue;
    const securityFirm =
      typeof item.security_firm === 'number' ? item.security_firm : null;
    const accountType =
      typeof item.account_type === 'number' ? item.account_type : null;
    const simAccType =
      typeof item.sim_acc_type === 'number' ? item.sim_acc_type : 0;
    const accStatus =
      typeof item.acc_status === 'number' ? item.acc_status : null;
    out.push({
      accountId,
      securityFirm,
      accountType,
      simAccType,
      accStatus,
      label: formatMoomooAccountLabel({
        accountId,
        securityFirm,
        accountType,
        simAccType,
      }),
    });
  }
  return out;
}

export async function fetchMoomooUsFillsHistory(
  accessToken: string,
  accountId: string,
  daysBack = 90
): Promise<MoomooRawFill[]> {
  const endUs = BigInt(Date.now()) * 1000n;
  const startUs =
    BigInt(Date.now() - Math.min(90, Math.max(1, daysBack)) * 24 * 60 * 60 * 1000) *
    1000n;

  const allFills: MoomooRawFill[] = [];
  let pageFlag = '';

  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({
      trd_market: 'US',
      start: startUs.toString(),
      end: endUs.toString(),
      page_size: '50',
      ...(pageFlag ? { page_flag: pageFlag } : {}),
    });

    const res = await moomooFetchJson<{
      d?: {
        order_fills?: MoomooRawFill[];
        page_flag?: string;
        completed?: boolean;
      };
      data?: {
        order_fills?: MoomooRawFill[];
        page_flag?: string;
        completed?: boolean;
      };
    }>(`/api/v1.0/accounts/${encodeURIComponent(accountId)}/fills_history?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const payload = res.d ?? res.data;
    const batch = payload?.order_fills ?? [];
    allFills.push(...batch);

    const nextFlag = payload?.page_flag ?? '';
    if (payload?.completed || !nextFlag || batch.length === 0) {
      break;
    }
    pageFlag = nextFlag;
  }

  return allFills;
}

export async function fetchMoomooOrderFeeUsd(
  accessToken: string,
  accountId: string,
  orderId: string
): Promise<number | null> {
  try {
    const res = await moomooFetchJson<{
      d?: { total_fee?: string | number; currency?: string };
      data?: { total_fee?: string | number; currency?: string };
    }>(
      `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders/${encodeURIComponent(
        orderId
      )}/fees`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeoutMs: 8000,
      }
    );

    const payload = res.d ?? res.data;
    const rawFee = payload?.total_fee;
    const num =
      typeof rawFee === 'number'
        ? rawFee
        : typeof rawFee === 'string'
          ? Number(rawFee.trim())
          : Number.NaN;
    return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
  } catch {
    // Fee lookup is optional enrichment; never block trade sync if unavailable
    return null;
  }
}

export async function fetchMoomooUsPositions(
  accessToken: string,
  accountId: string
): Promise<MoomooRawPosition[]> {
  const res = await moomooFetchJson<{
    d?: { positions?: MoomooRawPosition[] };
    data?: { positions?: MoomooRawPosition[] };
  }>(`/api/v1.0/accounts/${encodeURIComponent(accountId)}/positions`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  return res.d?.positions ?? res.data?.positions ?? [];
}
