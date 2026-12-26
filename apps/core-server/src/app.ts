import Fastify, { type FastifyInstance, type FastifyError, type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { SessionManager } from '@remotedeck/core/session/manager';
import { SftpSessionManager } from '@remotedeck/core/session/sftp-manager';
import type { SftpTransport } from '@remotedeck/core/session/sftp-transport';
import { registerSftpRoutes } from './routes-sftp.js';
import { TicketStore } from '@remotedeck/core/ticket';
import type { Store } from '@remotedeck/core/store';
import type { SshTransport } from '@remotedeck/core/session/transport';
import type { ResolvedConfig } from './config.js';
import { registerRoutes } from './routes.js';
import { PaneLinkHub } from './pane-link.js';
import { registerLinkRoutes } from './routes-link.js';
import { attachWebSocketServer as attachWs } from './ws.js';
import { DesktopSessionManager, type GuacdConnect } from './desktop/desktop-manager.js';
import { attachDesktopWebSocketServer as attachDesktopWs } from './desktop/ws-desktop.js';
import { constantTimeTokenEquals, extractBearer } from './auth.js';
import { createLivenessChecker } from './liveness.js';
import { createSessionMetrics } from './metrics.js';
import { Ssh2Transport } from './transport-ssh2.js';

export const HEALTH_PATH = '/healthz';
export const VERSION = '0.2.0';

export interface AppDeps {
  store: Store;
  transport: SshTransport;
  sftpTransport: SftpTransport;
  config: ResolvedConfig;
  manager?: SessionManager;
  sftpManager?: SftpSessionManager;
  ticketStore?: TicketStore;
  /** Transport used for host liveness probes; defaults to a real one with a short timeout. */
  livenessTransport?: SshTransport;
  /** Desktop (rdp/vnc) session manager; defaults to one wired to config.guacd. */
  desktopManager?: DesktopSessionManager;
  /** Injectable guacd TCP connect factory (tests point it at a fake guacd). */
  guacdConnect?: GuacdConnect;
  /** Inter-pane link hub; defaults to one wired to the session manager. */
  paneLinkHub?: PaneLinkHub;
}
export interface AppHandle {
  app: FastifyInstance;
  manager: SessionManager;
  sftpManager: SftpSessionManager;
  ticketStore: TicketStore;
  store: Store;
  transport: SshTransport;
  desktopManager: DesktopSessionManager;
  paneLinkHub: PaneLinkHub;
  attachWebSocketServer: () => import('ws').WebSocketServer;
  attachDesktopWebSocketServer: () => import('ws').WebSocketServer;
}

const CODE_STATUS: Record<string, number> = {
  not_found: 404, conflict: 409, forbidden: 403, invalid_state: 409, bad_request: 400, unauthorized: 401,
  // SFTP file-operation error codes -> stable 4xx/5xx mapping.
  no_such_file: 404, exists: 409, not_empty: 409, not_a_directory: 400, not_a_file: 400,
  outside_root: 403, root_operation: 400, invalid_path: 400, invalid_root: 400,
  permission_denied: 403, sftp_failure: 500,
  session_closed: 409, session_not_found: 404,
  sftp_connect_failed: 502, fingerprint_mismatch: 409, unreachable: 502,
  auth_failed: 502, timeout: 502, subsystem_failed: 502, not_supported: 400,
  host_not_found: 404, invalid_credential: 400, upstream_unavailable: 502,
  desktop_session_not_found: 404,
};

/**
 * Loopback address/port the core-server HTTP API listens on, used as the
 * forward target for SSH reverse tunnels (agents hit http://127.0.0.1:<port>
 * on the remote host, which lands back here). Prefers the actual bound
 * address; falls back to config when the server is not yet listening.
 */
export function resolveLoopbackTarget(app: FastifyInstance, config: ResolvedConfig): { host: string; port: number } | null {
  const addr = app.server.address();
  if (addr && typeof addr === 'object' && addr.port > 0) {
    const wildcard = addr.address === '0.0.0.0' || addr.address === '::';
    return { host: wildcard ? '127.0.0.1' : addr.address, port: addr.port };
  }
  const host = config.listenHost === '0.0.0.0' || config.listenHost === '::' ? '127.0.0.1' : config.listenHost;
  return { host, port: config.port };
}

export function createApp(deps: AppDeps, opts: { logger?: boolean; idleTimeoutMs?: number; autoReconnect?: boolean } = {}): AppHandle {
  const { config, store } = deps;
  const manager = deps.manager ?? new SessionManager({ store, transport: deps.transport, idleTimeoutMs: opts.idleTimeoutMs, autoReconnect: opts.autoReconnect });
  const sftpManager = deps.sftpManager ?? new SftpSessionManager({ store, transport: deps.sftpTransport, idleTimeoutMs: opts.idleTimeoutMs, autoReconnect: opts.autoReconnect });
  const ticketStore = deps.ticketStore ?? new TicketStore();
  const desktopManager = deps.desktopManager ?? new DesktopSessionManager({ store, guacd: config.guacd, guacdConnect: deps.guacdConnect });
  const paneLinkHub = deps.paneLinkHub ?? new PaneLinkHub({ manager, localApiTarget: () => resolveLoopbackTarget(app, config) });

  const app = Fastify({ logger: opts.logger ?? false });
  app.register(cors, { origin: config.allowedOrigins, credentials: true });
  app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

  app.setErrorHandler((err: FastifyError, _req: FastifyRequest, reply: FastifyReply) => {
    const status = (err as any).statusCode ?? CODE_STATUS[(err as any).code] ?? 500;
    const code = CODE_STATUS[(err as any).code] ? (err as any).code : (status === 400 ? 'validation' : 'internal_error');
    reply.code(status).type('application/json').send({ error: { code, message: err.message } });
  });

  // Auth hook: only /healthz is unauthenticated. WS upgrade is authenticated via ticket (see ws.ts).
  // Link peer routes use scoped pane-link tokens instead of the main API token.
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];
    if (path === HEALTH_PATH) return;
    const presented = extractBearer(req.headers.authorization);
    if (path.startsWith('/api/link/peer/')) {
      const caller = presented ? paneLinkHub.resolveToken(presented) : null;
      if (!caller) {
        await reply.code(401).send({ error: { code: 'unauthorized', message: 'Missing or invalid link token' } });
        return;
      }
      (req as any).__linkCaller = caller;
      return;
    }
    if (!presented || !constantTimeTokenEquals(presented, config.apiToken)) {
      await reply.code(401).send({ error: { code: 'unauthorized', message: 'Missing or invalid token' } });
    }
  });

  app.get(HEALTH_PATH, async () => ({ status: 'ok', timestamp: new Date().toISOString() }));
  const livenessTransport = deps.livenessTransport ?? new Ssh2Transport({ readyTimeoutMs: 3_000 });
  registerRoutes(app, { store, manager, sftpManager, ticketStore, startTime: Date.now(), version: VERSION, checkHost: createLivenessChecker(livenessTransport), sessionMetrics: createSessionMetrics((id) => manager.getShell(id)), desktopManager });
  registerSftpRoutes(app, { sftpManager, store });
  registerLinkRoutes(app, { paneLinkHub });

  const attachWebSocketServer = attachWs(app, { manager, ticketStore });
  const attachDesktopWebSocketServer = attachDesktopWs(app, { ticketStore, desktopManager });

  return { app, manager, sftpManager, ticketStore, store, transport: deps.transport, desktopManager, paneLinkHub, attachWebSocketServer, attachDesktopWebSocketServer };
}
