import { createRequire } from 'module';
import { getStore } from '@netlify/blobs';

const require = createRequire(import.meta.url);
const { DEFAULT_CONFIG } = require('../../cms-defaults.js');

const STORE_NAME = 'romantic-original-cms';
const KEY = 'site-state';
const FALLBACK_ADMIN_KEY = 'Torres911Panel2026!';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function deepMerge(base, extra) {
  const output = Array.isArray(base) ? clone(base) : { ...(base || {}) };
  if (!extra || typeof extra !== 'object') return output;
  Object.keys(extra).forEach((key) => {
    const value = extra[key];
    if (Array.isArray(value)) output[key] = clone(value);
    else if (value && typeof value === 'object') output[key] = deepMerge(base?.[key] || {}, value);
    else output[key] = value;
  });
  return output;
}

function normalizeCardLocks(config) {
  config.cardLocks = config.cardLocks || {};
  config.cardLocks.messages = {
    local: config.cardLocks.messages?.local || 'Carta bloqueada por aquí',
    remote: config.cardLocks.messages?.remote || 'Carta bloqueada remoto'
  };
  config.cardLocks.states = config.cardLocks.states || {};
  (config.cards || []).forEach((card) => {
    const current = config.cardLocks.states[card.id] || {};
    config.cardLocks.states[card.id] = { local: !!current.local, remote: !!current.remote };
  });
  return config;
}

function normalizeState(raw = {}) {
  const config = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, raw.config || {}));
  return {
    activated: !!raw.activated,
    activatedAt: raw.activatedAt || '',
    updatedAt: raw.updatedAt || '',
    note: raw.note || '',
    config
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,x-remote-admin-key'
    }
  });
}

async function getState(store) {
  const raw = await store.get(KEY, { type: 'json' }).catch(() => null);
  return normalizeState(raw || { activated: false, config: clone(DEFAULT_CONFIG) });
}

function getIncomingSecret(request, body) {
  return request.headers.get('x-remote-admin-key') || body?.secret || '';
}

async function handleHttpRequest(request) {
  const store = getStore(STORE_NAME);

  if (request.method === 'OPTIONS') return json({}, 204);

  if (request.method === 'GET') {
    const state = await getState(store);
    return json(state);
  }

  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }

  const secret = String(getIncomingSecret(request, body) || '').trim();
  const expected = globalThis.Netlify?.env?.get?.('REMOTE_ACTIVATION_ADMIN_KEY') || process.env.REMOTE_ACTIVATION_ADMIN_KEY || FALLBACK_ADMIN_KEY;
  if (!secret || secret !== expected) {
    return json({ error: 'Clave incorrecta.' }, 401);
  }

  const mode = String(body.mode || 'inspect');
  const state = await getState(store);
  const now = new Date().toISOString();

  if (mode === 'inspect') return json(state);

  if (mode === 'save' || mode === 'saveActivate') {
    state.config = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, body.config || {}));
    state.updatedAt = now;
    state.note = typeof body.note === 'string' ? body.note : state.note;
    if (mode === 'saveActivate') {
      state.activated = true;
      state.activatedAt = now;
    }
    await store.setJSON(KEY, state);
    return json(state);
  }

  if (mode === 'updateCardLocks') {
    const existingLocks = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, state.config || {})).cardLocks;
    const incomingLocks = body.cardLocks && typeof body.cardLocks === 'object' ? body.cardLocks : {};
    state.config.cardLocks = normalizeCardLocks({ ...state.config, cardLocks: deepMerge(existingLocks, incomingLocks) }).cardLocks;
    state.updatedAt = now;
    state.note = typeof body.note === 'string' ? body.note : state.note;
    await store.setJSON(KEY, state);
    return json(state);
  }

  if (mode === 'activate') {
    state.activated = true;
    state.activatedAt = now;
    state.updatedAt = now;
    await store.setJSON(KEY, state);
    return json(state);
  }

  if (mode === 'deactivate') {
    state.activated = false;
    state.updatedAt = now;
    await store.setJSON(KEY, state);
    return json(state);
  }

  return json({ error: 'Modo no soportado.' }, 400);
}

async function responseToClassic(result) {
  return {
    statusCode: result.status,
    headers: Object.fromEntries(result.headers.entries()),
    body: await result.text()
  };
}

export default async (request) => handleHttpRequest(request);

export async function handler(event) {
  const method = event.httpMethod || 'GET';
  const headers = new Headers(event.headers || {});
  const url = event.rawUrl || `https://${headers.get('host') || 'example.com'}${event.path || '/.netlify/functions/remote-activation'}`;
  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD' && event.body != null) {
    init.body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  }
  const request = new Request(url, init);
  const result = await handleHttpRequest(request);
  return await responseToClassic(result);
}
