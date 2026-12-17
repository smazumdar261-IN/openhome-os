// Pure OpenWrt JSON-RPC (/ubus) client + UCI rollback helpers
const UBUS_URL = '/ubus';
const ZERO_SID = '00000000000000000000000000000000';
const SID_KEY = 'untangled-session';
const UBUS_ERRORS = ['OK', 'INVALID_COMMAND', 'INVALID_ARGUMENT', 'METHOD_NOT_FOUND', 'NOT_FOUND', 'NO_DATA', 'PERMISSION_DENIED', 'TIMEOUT', 'NOT_SUPPORTED', 'UNKNOWN', 'CONNECTION_FAILED'];

let reqId = 1;
function readStoredSid() {
  try {
    const s = sessionStorage.getItem(SID_KEY);
    if (s && /^[0-9a-f]{32}$/.test(s)) return s;
  } catch {}
  return ZERO_SID;
}

let sid = readStoredSid();

let onAuthExpired = null;
export function setAuthExpiredHandler(fn) { onAuthExpired = fn; }

function currentSid() {
  if (sid && sid !== ZERO_SID) return sid;
  const stored = readStoredSid();
  if (stored !== ZERO_SID) sid = stored;
  return sid;
}

function saveSid(next) {
  sid = next || ZERO_SID;
  try {
    if (sid !== ZERO_SID) sessionStorage.setItem(SID_KEY, sid);
    else sessionStorage.removeItem(SID_KEY);
  } catch {}
}

export class UbusError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = 'UbusError';
  }
}

// Limit concurrent in-flight /ubus calls to match OpenWrt uhttpd max_requests (3)
const MAX_CONCURRENT = 3;
let inFlight = 0;
const queue = [];
function withRpcSlot(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      inFlight++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        inFlight--;
        const next = queue.shift();
        if (next) next();
      });
    };
    if (inFlight < MAX_CONCURRENT) run();
    else queue.push(run);
  });
}

let authCheckPromise = null;
async function checkAuthExpired(object, callSid) {
  if (!callSid || callSid === ZERO_SID || callSid !== sid || object === 'session') return;
  if (!authCheckPromise) {
    authCheckPromise = fetch(UBUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method: 'call', params: [callSid, 'session', 'access', {}] })
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return true; // Transient HTTP failure — do not wrongly log out
        if (d.error && (d.error.code === -32002 || d.error.code === 6)) return false;
        if (Array.isArray(d.result)) return d.result[0] === 0;
        return true;
      })
      .catch(() => true) // Transient network error — keep active session
      .finally(() => { authCheckPromise = null; });
  }
  const stillValid = await authCheckPromise;
  if (!stillValid && sid === callSid && sid !== ZERO_SID) {
    saveSid(ZERO_SID);
    onAuthExpired?.();
  }
}

export async function ubusCall(object, method, args = {}) {
  return withRpcSlot(async () => {
    const callSid = object === 'session' && method === 'login' ? ZERO_SID : currentSid();
    if (object !== 'session' && callSid === ZERO_SID) {
      onAuthExpired?.();
      throw new UbusError(6, `PERMISSION_DENIED (${object}.${method})`);
    }
    const res = await fetch(UBUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method: 'call', params: [callSid, object, method, args] })
    });
    if (!res.ok) throw new UbusError(-1, `HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) {
      if ((data.error.code === -32002 || data.error.code === 6) && callSid !== ZERO_SID && object !== 'session') {
        await checkAuthExpired(object, callSid);
      }
      throw new UbusError(data.error.code ?? -1, data.error.message || 'RPC error');
    }
    const r = data.result;
    if (Array.isArray(r)) {
      const [code, payload] = r;
      if (code !== 0) {
        if (code === 6 && callSid !== ZERO_SID && object !== 'session') {
          await checkAuthExpired(object, callSid);
        }
        const label = UBUS_ERRORS[code] || `ubus error ${code}`;
        throw new UbusError(code, code === 6 ? `${label} (${object}.${method})` : label);
      }
      return payload;
    }
    return r;
  });
}

export async function ubusList(pattern) {
  return withRpcSlot(async () => {
    const res = await fetch(UBUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method: 'list', params: [currentSid(), pattern || '*'] })
    });
    if (!res.ok) throw new UbusError(-1, `HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new UbusError(data.error.code ?? -1, data.error.message || 'RPC list error');
    return data.result || {};
  });
}

export async function login(username, password) {
  const prev = sid;
  sid = ZERO_SID;
  try {
    const res = await ubusCall('session', 'login', { username, password, timeout: 3600 });
    saveSid(res.ubus_rpc_session);
    return res;
  } catch (e) {
    saveSid(prev);
    throw e;
  }
}

export async function logout() {
  try { await ubusCall('session', 'destroy', {}); } catch {}
  saveSid(ZERO_SID);
}

export async function restoreSession() {
  if (currentSid() === ZERO_SID) return null;
  try {
    await ubusCall('session', 'access', {});
    try {
      const s = await ubusCall('session', 'get', {});
      return s?.values?.username || 'root';
    } catch { return 'root'; }
  } catch {
    saveSid(ZERO_SID);
    return null;
  }
}

export const uciGet = (config, section) => ubusCall('uci', 'get', section ? { config, section } : { config });
export const uciSet = (config, section, values) => ubusCall('uci', 'set', { config, section, values });
export const uciAdd = (config, type, name, values = {}) => ubusCall('uci', 'add', name ? { config, type, name, values } : { config, type, values });
export const uciDelete = (config, section, option) => ubusCall('uci', 'delete', option ? { config, section, option } : { config, section });
export const uciCommit = (config) => ubusCall('uci', 'commit', { config });
export const uciApply = (rollback = false, timeout = 90) => ubusCall('uci', 'apply', { rollback, ...(rollback ? { timeout } : {}) });
export const uciConfirm = () => ubusCall('uci', 'confirm', {});
export const uciRevert = () => ubusCall('uci', 'rollback', {});

export const fileRead = (path) => ubusCall('file', 'read', { path });
export const fileWrite = (path, data, mode) => ubusCall('file', 'write', mode != null ? { path, data, mode } : { path, data });
export const fileExec = (command, params = []) => ubusCall('file', 'exec', { command, params });
export const fileList = (path) => ubusCall('file', 'list', { path });

export const sanitizeName = (s) => String(s || '').replace(/openwrt(\s*\+\s*snapshot|\s*snapshot)?/gi, 'OpenHome OS').trim();
