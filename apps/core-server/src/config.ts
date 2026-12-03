// Config resolution + fail-closed validation for core-server.
import { isIP } from 'node:net';

export interface ResolvedConfig {
  port: number;
  /** Bind address. Defaults to loopback (127.0.0.1). Must be a valid IP literal. */
  listenHost: string;
  dbPath: string;
  logLevel: string;
  /** 64 hex chars (32 bytes) used for AES-256-GCM. Required, fail closed. */
  masterKey: string;
  /** API bearer token. Required, minimum length enforced. Fail closed. */
  apiToken: string;
  /** Explicit CORS allow-list. Empty => same-origin only. */
  allowedOrigins: string[];
  /**
   * Detached-session idle timeout in milliseconds. A detached SSH/SFTP session
   * with no attached client is closed after this much idle time. `0` disables the
   * idle timeout entirely (sessions are kept indefinitely, tmux-style). Sourced from
   * REMOTEDECK_IDLE_TIMEOUT; unset => DEFAULT_IDLE_TIMEOUT_MS.
   */
  idleTimeoutMs: number;
  /**
   * Auto-reconnect stale sessions after a server restart. When true (default),
   * sessions whose host is still trusted are reconnected during startup recovery
   * instead of being dropped. Sourced from REMOTEDECK_AUTO_RECONNECT; unset => true.
   */
  autoReconnect: boolean;
  /**
   * guacd (Apache Guacamole daemon) TCP endpoint used for remote-desktop
   * (rdp/vnc) sessions. REMOTEDECK_GUACD_HOST must be an IP literal
   * (default loopback); REMOTEDECK_GUACD_PORT an integer 1-65535 (default
   * 4822). Invalid values refuse to start (fail closed), like the listen host.
   */
  guacd: { host: string; port: number };
}

export const MIN_API_TOKEN_LENGTH = 32;

/** Default bind address: loopback only. Set REMOTEDECK_LISTEN_HOST=0.0.0.0 for Docker/compose. */
export const DEFAULT_LISTEN_HOST = '127.0.0.1';

/** Default detached-session idle timeout (5 min). REMOTEDECK_IDLE_TIMEOUT overrides; 0 disables. */
export const DEFAULT_IDLE_TIMEOUT_MS = 300_000;

/** Auto-reconnect on restart is enabled by default; REMOTEDECK_AUTO_RECONNECT can disable it. */
export const DEFAULT_AUTO_RECONNECT = true;

/** Default guacd address: loopback only (core-server is the only guacd client). */
export const DEFAULT_GUACD_HOST = '127.0.0.1';

/** Default guacd port (the guacd daemon's standard listen port). */
export const DEFAULT_GUACD_PORT = 4822;

const MASTER_KEY_RE = /^[0-9a-f]{64}$/i;

/**
 * Resolve and validate the listen host. Empty/unset => loopback default.
 * Any non-empty value must be a valid IPv4/IPv6 literal; otherwise fail closed.
 * Hostnames are rejected deliberately so the bind address is always deterministic.
 */
function resolveListenHost(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_LISTEN_HOST;
  if (isIP(value) === 0) {
    throw new Error(
      'REMOTEDECK_LISTEN_HOST must be a valid IPv4/IPv6 address literal ' +
      "(e.g. 127.0.0.1 for loopback-only, 0.0.0.0 for all interfaces). Refusing to start (fail closed)."
    );
  }
  return value;
}


/**
 * Resolve the detached-session idle timeout from REMOTEDECK_IDLE_TIMEOUT.
 * Unset/empty => DEFAULT_IDLE_TIMEOUT_MS. A valid non-negative integer (in ms) is used
 * verbatim; `0` means keep detached sessions indefinitely (no idle close). Any other
 * value is rejected so the timeout is always deterministic (fail closed).
 */
function resolveIdleTimeoutMs(raw: string | undefined): number {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_IDLE_TIMEOUT_MS;
  if (!/^\d+$/.test(value)) {
    throw new Error(
      'REMOTEDECK_IDLE_TIMEOUT must be a non-negative integer number of milliseconds '
      + '(0 disables idle close, keeping detached sessions indefinitely). Refusing to start (fail closed).'
    );
  }
  return parseInt(value, 10);
}

/**
 * Resolve the auto-reconnect-on-restart flag from REMOTEDECK_AUTO_RECONNECT.
 * Unset/empty => enabled (DEFAULT_AUTO_RECONNECT). Recognized booleans are used;
 * any other value is rejected so the recovery mode is always deterministic (fail closed).
 */
function resolveAutoReconnect(raw: string | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '') return DEFAULT_AUTO_RECONNECT;
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new Error(
    'REMOTEDECK_AUTO_RECONNECT must be a boolean (true/false, or 1/0). ' +
    'Refusing to start (fail closed).'
  );
}

/**
 * Resolve the guacd host. Empty/unset => loopback default. Any non-empty value
 * must be a valid IPv4/IPv6 literal (same rule as the listen host); otherwise
 * fail closed so the guacd target is always deterministic.
 */
function resolveGuacdHost(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_GUACD_HOST;
  if (isIP(value) === 0) {
    throw new Error(
      'REMOTEDECK_GUACD_HOST must be a valid IPv4/IPv6 address literal ' +
      '(e.g. 127.0.0.1 for a localhost-only guacd container). Refusing to start (fail closed).'
    );
  }
  return value;
}

/**
 * Resolve the guacd port from REMOTEDECK_GUACD_PORT. Unset/empty => 4822.
 * Any other value must be an integer 1-65535; otherwise fail closed.
 */
function resolveGuacdPort(raw: string | undefined): number {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_GUACD_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      'REMOTEDECK_GUACD_PORT must be an integer between 1 and 65535. Refusing to start (fail closed).'
    );
  }
  return port;
}

export function resolveConfig(env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  const masterKey = (env.REMOTEDECK_MASTER_KEY ?? '').trim();
  if (!MASTER_KEY_RE.test(masterKey)) {
    throw new Error(
      'REMOTEDECK_MASTER_KEY must be a 64-hex-char (32-byte) key. Refusing to start (fail closed).'
    );
  }

  const apiToken = (env.REMOTEDECK_API_TOKEN ?? '').trim();
  if (apiToken.length < MIN_API_TOKEN_LENGTH) {
    throw new Error(
      `REMOTEDECK_API_TOKEN is required and must be at least ${MIN_API_TOKEN_LENGTH} characters. Refusing to start (fail closed).`
    );
  }

  const listenHost = resolveListenHost(env.REMOTEDECK_LISTEN_HOST);

  const allowedOrigins = (env.REMOTEDECK_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  return {
    port: parseInt(env.PORT || '4100', 10),
    listenHost,
    dbPath: env.DATABASE_PATH || './data/remotedeck.db',
    logLevel: env.LOG_LEVEL || 'info',
    masterKey,
    apiToken,
    allowedOrigins,
    idleTimeoutMs: resolveIdleTimeoutMs(env.REMOTEDECK_IDLE_TIMEOUT),
    autoReconnect: resolveAutoReconnect(env.REMOTEDECK_AUTO_RECONNECT),
    guacd: {
      host: resolveGuacdHost(env.REMOTEDECK_GUACD_HOST),
      port: resolveGuacdPort(env.REMOTEDECK_GUACD_PORT),
    },
  };
}
