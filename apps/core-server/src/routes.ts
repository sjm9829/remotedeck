import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Store } from '@remotedeck/core/store';
import type { SessionManager } from '@remotedeck/core/session/manager';
import type { SftpSessionManager } from '@remotedeck/core/session/sftp-manager';
import type { TicketStore } from '@remotedeck/core/ticket';
import { v4 as uuidv4 } from 'uuid';
import type { LivenessChecker } from './liveness.js';
import type { SessionMetricsProvider } from './metrics.js';

export interface RouteDeps { store: Store; manager: SessionManager; sftpManager: SftpSessionManager; ticketStore: TicketStore; startTime: number; version: string; checkHost: LivenessChecker; sessionMetrics: SessionMetricsProvider; }

const CRED_TYPES = new Set(['key', 'password', 'agent']);
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/=]+$/;

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { store, manager, sftpManager, ticketStore, startTime, version, checkHost, sessionMetrics } = deps;

  app.get('/api/status', async () => {
    const c = store.statusCounts();
    return { status: 'ok', version, uptime: Math.floor((Date.now() - startTime) / 1000), sessions: c.sessions, connections: c.connections };
  });

  // ---- hosts ----
  app.get('/api/hosts', async () => ({ data: store.listHosts() }));

  app.get<{ Params: { id: string } }>('/api/hosts/:id', async (req, reply) => {
    const h = store.getHost(req.params.id);
    return h ? { data: h } : fail(reply, 404, 'not_found', 'host not found');
  });

  app.post<{ Body: any }>('/api/hosts', async (req, reply) => {
    const b: any = req.body ?? {};
    for (const f of ['name', 'hostname', 'user']) if (!b[f] || typeof b[f] !== 'string') return fail(reply, 400, 'bad_request', `${f} is required`);
    if (b.credentialId && !store.getCredential(b.credentialId)) return fail(reply, 400, 'bad_request', 'unknown credentialId');
    const port = b.port === undefined ? 22 : Number(b.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return fail(reply, 400, 'bad_request', 'invalid port');
    const row = store.createHost({ name: b.name, hostname: b.hostname, port, username: b.user,
      credentialId: b.credentialId ?? null, tags: Array.isArray(b.tags) ? b.tags : [],
      hostKeyFingerprint: null, hostKeyTrusted: false });
    return reply.code(201).send({ data: row });
  });

  app.patch<{ Params: { id: string }; Body: any }>('/api/hosts/:id', async (req, reply) => {
    const cur = store.getHost(req.params.id);
    if (!cur) return fail(reply, 404, 'not_found', 'host not found');
    const b: any = req.body ?? {};
    if (b.credentialId && !store.getCredential(b.credentialId)) return fail(reply, 400, 'bad_request', 'unknown credentialId');
    const hasField = (k: string) => k in b;
    if (!hasField('name') && !hasField('hostname') && !hasField('user') && !hasField('port') && !hasField('credentialId') && !hasField('tags'))
      return fail(reply, 400, 'bad_request', 'no fields to update');
    // Merge on the CURRENT record so partial updates work and `user` maps to username.
    const name = hasField('name') ? b.name : cur.name;
    const hostname = hasField('hostname') ? b.hostname : cur.hostname;
    const username = hasField('user') ? b.user : cur.username;
    const port = hasField('port') ? b.port : cur.port;
    if (typeof name !== 'string' || !name) return fail(reply, 400, 'bad_request', 'name must be a non-empty string');
    if (typeof hostname !== 'string' || !hostname) return fail(reply, 400, 'bad_request', 'hostname must be a non-empty string');
    if (typeof username !== 'string' || !username) return fail(reply, 400, 'bad_request', 'user must be a non-empty string');
    const newPort = Number(port);
    if (!Number.isInteger(newPort) || newPort < 1 || newPort > 65535) return fail(reply, 400, 'bad_request', 'invalid port');
    const credentialId = hasField('credentialId') ? b.credentialId : cur.credentialId;
    const tags = hasField('tags') ? (Array.isArray(b.tags) ? b.tags : []) : cur.tags;
    // Snapshot the current endpoint + trust BEFORE mutating: store.updateHost mutates the
    // live row in place, so `cur` would already reflect the new values otherwise.
    const origHost = cur.hostname;
    const origPort = cur.port;
    const origTrusted = cur.hostKeyTrusted;
    const row = store.updateHost(req.params.id, { name, hostname, port: newPort, username, credentialId, tags });
    // Endpoint change invalidates any existing trust (the host key is now unknown).
    const endpointChanged = hostname !== origHost || newPort !== origPort;
    if (endpointChanged && origTrusted) store.updateHost(req.params.id, { hostKeyFingerprint: null, hostKeyTrusted: false });
    return { data: store.getHost(req.params.id) };
  });

  // Deleting a host removes its stored connection/session history. Terminal
  // sessions (closed/failed) never block deletion; a live SSH or SFTP session
  // does. `?closeSessions=true` closes those live sessions first, so the UI can
  // delete a host whose tabs are still open. Credentials are never deleted here.
  app.delete<{ Params: { id: string }; Querystring: { closeSessions?: string } }>('/api/hosts/:id', async (req, reply) => {
    const host = store.getHost(req.params.id);
    if (!host) return fail(reply, 404, 'not_found', 'host not found');
    const closeSessions = req.query?.closeSessions === 'true' || req.query?.closeSessions === '1';
    const live = store.hostHasLiveSessions(req.params.id);
    if (live && !closeSessions) return fail(reply, 409, 'conflict', 'host has live sessions');
    if (live) {
      const terminal = ['closed', 'failed'];
      for (const session of store.listSessions().filter((s) => s.hostId === req.params.id && !terminal.includes(s.state))) {
        try { await manager.closeSession(session.id); }
        catch { store.updateSession(session.id, { state: 'closed', writerId: null, closedAt: new Date().toISOString() }); }
      }
      const liveSftp = ['starting', 'awaiting-trust', 'ready'];
      for (const sftp of store.listSftpSessions().filter((s) => s.hostId === req.params.id && s.closedAt === null && liveSftp.includes(s.status))) {
        try { await sftpManager.close(sftp.id); }
        catch { store.updateSftpSession(sftp.id, { status: 'error', reason: 'host deleted', closedAt: new Date().toISOString() }); }
      }
    }
    store.deleteHost(req.params.id);
    return reply.code(204).send();
  });

  // Explicit trust: required before connecting to a host whose key is not yet trusted.
  app.post<{ Params: { id: string }; Body: any }>('/api/hosts/:id/trust', async (req, reply) => {
    const b: any = req.body ?? {};
    if (!b.fingerprint || typeof b.fingerprint !== 'string' || !FINGERPRINT_RE.test(b.fingerprint))
      return fail(reply, 400, 'bad_request', 'fingerprint must match SHA256:<base64>');
    if (!store.getHost(req.params.id)) return fail(reply, 404, 'not_found', 'host not found');
    await manager.trustHost(req.params.id, b.fingerprint);
    return { data: store.getHost(req.params.id) };
  });

  // Reachability probe: KEX-only SSH connect (no authentication attempt), short
  // timeout + TTL cache in the checker. Resolves with { alive, code, checkedAt }.
  app.get<{ Params: { id: string } }>('/api/hosts/:id/liveness', async (req, reply) => {
    const h = store.getHost(req.params.id);
    if (!h) return fail(reply, 404, 'not_found', 'host not found');
    return { data: await checkHost(h) };
  });

  // ---- credentials (never return the secret) ----
  app.get('/api/credentials', async () => ({ data: store.listCredentials() }));

  app.get<{ Params: { id: string } }>('/api/credentials/:id', async (req, reply) => {
    const c = store.getCredential(req.params.id);
    return c ? { data: c } : fail(reply, 404, 'not_found', 'credential not found');
  });

  app.post<{ Body: any }>('/api/credentials', async (req, reply) => {
    const b: any = req.body ?? {};
    if (!b.name || typeof b.name !== 'string') return fail(reply, 400, 'bad_request', 'name is required');
    if (!b.type || !CRED_TYPES.has(b.type)) return fail(reply, 400, 'bad_request', `type must be one of ${[...CRED_TYPES].join('|')}`);
    if (b.type !== 'agent' && !b.secret && !b.keyPath) return fail(reply, 400, 'bad_request', 'secret or keyPath required for this type');
    const row = store.createCredential({ name: b.name, type: b.type, secret: b.secret ?? null, keyPath: b.keyPath ?? null });
    return reply.code(201).send({ data: row });
  });

  app.patch<{ Params: { id: string }; Body: any }>('/api/credentials/:id', async (req, reply) => {
    const b: any = req.body ?? {};
    const fields: any = {};
    if ('name' in b) fields.name = b.name;
    if ('type' in b) { if (!CRED_TYPES.has(b.type)) return fail(reply, 400, 'bad_request', 'invalid type'); fields.type = b.type; }
    if ('keyPath' in b) fields.keyPath = b.keyPath;
    if ('secret' in b && b.secret) fields.secret = b.secret; // empty secret => keep existing
    if (Object.keys(fields).length === 0) return fail(reply, 400, 'bad_request', 'no fields to update');
    const row = store.updateCredential(req.params.id, fields);
    return row ? { data: row } : fail(reply, 404, 'not_found', 'credential not found');
  });

  app.delete<{ Params: { id: string } }>('/api/credentials/:id', async (req, reply) => {
    if (!store.getCredential(req.params.id)) return fail(reply, 404, 'not_found', 'credential not found');
    if (store.credentialReferenced(req.params.id)) return fail(reply, 409, 'conflict', 'credential is referenced');
    store.deleteCredential(req.params.id);
    return reply.code(204).send();
  });

  // ---- sessions ----
  app.get('/api/sessions', async () => ({ data: store.listSessions() }));

  app.get<{ Params: { id: string } }>('/api/sessions/:id', async (req, reply) => {
    const s = store.getSession(req.params.id);
    return s ? { data: s } : fail(reply, 404, 'not_found', 'session not found');
  });

  app.post<{ Body: any }>('/api/sessions', async (req, reply) => {
    const b: any = req.body ?? {};
    if (!b.hostId) return fail(reply, 400, 'bad_request', 'hostId is required');
    if (!store.getHost(b.hostId)) return fail(reply, 404, 'not_found', 'host not found');
    // Let transport/credential errors propagate to the app error handler, which maps
    // stable codes (not_found, not_supported, fingerprint_mismatch, auth_failed,
    // timeout, unreachable) to consistent HTTP statuses — consistent with SFTP.
    const { session, requiresTrust, fingerprint } = await manager.createSession({ hostId: b.hostId, credentialId: b.credentialId ?? null });
    if (requiresTrust) return reply.code(202).send({ data: { ...session, requiresTrust: true, fingerprint } });
    return reply.code(201).send({ data: { ...session, requiresTrust: false } });
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/close', async (req, reply) => {
    const s = store.getSession(req.params.id);
    if (!s) return fail(reply, 404, 'not_found', 'session not found');
    try { await manager.closeSession(req.params.id); } catch { store.updateSession(req.params.id, { state: 'closed', closedAt: new Date().toISOString() }); }
    return { data: store.getSession(req.params.id) };
  });

  // Issue a single-use, short-lived WS ticket (authenticated REST; WS uses subprotocol).
  app.post<{ Params: { id: string }; Body: any }>('/api/sessions/:id/ws-ticket', async (req, reply) => {
    const b: any = req.body ?? {};
    const role = b.role ?? 'writer';
    if (role !== 'writer' && role !== 'viewer') return fail(reply, 400, 'bad_request', "role must be 'writer' or 'viewer'");
    if (!store.getSession(req.params.id)) return fail(reply, 404, 'not_found', 'session not found');
    const t = ticketStore.issue(req.params.id, role);
    return { data: { ticket: t.value, sessionId: t.sessionId, role: t.role, expiresAt: new Date(t.expiresAt).toISOString() } };
  });

  // Server resource metrics over the session's SSH connection (read-only one-shot
  // command, server-side TTL cache). `data: null` means unavailable (non-Linux host,
  // shell gone) and the client hides the metric segments.
  app.get<{ Params: { id: string } }>('/api/sessions/:id/metrics', async (req, reply) => {
    if (!store.getSession(req.params.id)) return fail(reply, 404, 'not_found', 'session not found');
    return { data: await sessionMetrics(req.params.id) };
  });
}
