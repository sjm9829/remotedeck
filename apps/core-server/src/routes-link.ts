import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PaneLinkPermission } from '@remotedeck/types';
import {
  LINK_AGENT_STATUSES,
  LINK_MESSAGE_KINDS,
  LINK_PERMISSIONS,
  type PaneLinkCaller,
  type PaneLinkHub,
} from './pane-link.js';

export interface LinkRouteDeps { paneLinkHub: PaneLinkHub }

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

function callerOf(req: unknown): PaneLinkCaller | null {
  return ((req as { __linkCaller?: PaneLinkCaller }).__linkCaller) ?? null;
}

/** Parse an optional ?lines= query param into a validated integer or undefined. */
function parseLines(q: unknown, reply: FastifyReply): number | undefined {
  if (q === undefined || q === '') return undefined;
  const n = Number(q);
  if (!Number.isInteger(n) || n < 1 || n > 500) {
    fail(reply, 400, 'bad_request', 'lines must be an integer between 1 and 500');
    return undefined;
  }
  return n;
}

export function registerLinkRoutes(app: FastifyInstance, deps: LinkRouteDeps): void {
  const { paneLinkHub } = deps;

  // ---- management routes (main API token; used by the deck UI) -------------

  app.get<{ Params: { groupId: string } }>('/api/link/groups/:groupId', async (req) => {
    return { data: paneLinkHub.getSnapshot(req.params.groupId) };
  });

  app.put<{ Params: { groupId: string; sessionId: string }; Body: any }>('/api/link/groups/:groupId/members/:sessionId', async (req) => {
    const b: any = req.body ?? {};
    return { data: paneLinkHub.upsertMember(req.params.groupId, req.params.sessionId, {
      alias: b.alias,
      role: b.role,
      status: b.status,
      note: b.note,
    }) };
  });

  app.delete<{ Params: { groupId: string; sessionId: string } }>('/api/link/groups/:groupId/members/:sessionId', async (req) => {
    paneLinkHub.removeMember(req.params.groupId, req.params.sessionId);
    return { status: 'ok' };
  });

  app.put<{ Params: { groupId: string }; Body: any }>('/api/link/groups/:groupId/edges', async (req, reply) => {
    const b: any = req.body ?? {};
    if (!b.fromSessionId || !b.toSessionId) return fail(reply, 400, 'bad_request', 'fromSessionId and toSessionId are required');
    if (b.permission !== null && !LINK_PERMISSIONS.includes(b.permission)) {
      return fail(reply, 400, 'bad_request', 'permission must be read|send|bidirectional or null');
    }
    return { data: paneLinkHub.setEdge(req.params.groupId, b.fromSessionId, b.toSessionId, b.permission) };
  });

  app.post<{ Params: { groupId: string }; Body: any }>('/api/link/groups/:groupId/pause', async (req) => {
    return { data: paneLinkHub.setPaused(req.params.groupId, (req.body as { paused?: unknown })?.paused) };
  });

  app.post<{ Params: { groupId: string; sessionId: string } }>('/api/link/groups/:groupId/members/:sessionId/token', async (req) => {
    const issued = paneLinkHub.issueToken(req.params.groupId, req.params.sessionId);
    const tunnelUrl = await paneLinkHub.ensureTunnel(req.params.sessionId);
    return { data: { ...issued, tunnelUrl } };
  });

  app.post<{ Params: { groupId: string }; Body: any }>('/api/link/groups/:groupId/send-pty', async (req) => {
    const b: any = req.body ?? {};
    return { data: paneLinkHub.sendManualPty(req.params.groupId, b.fromSessionId, b.toSessionId, b.text, b.submit) };
  });

  app.get<{ Params: { groupId: string; sessionId: string }; Querystring: { lines?: string } }>('/api/link/groups/:groupId/members/:sessionId/output', async (req, reply) => {
    const lines = parseLines(req.query.lines, reply);
    if (reply.sent) return reply;
    return { data: { output: paneLinkHub.readMemberOutput(req.params.groupId, req.params.sessionId, lines) } };
  });

  // ---- peer routes (scoped link tokens; caller injected by the auth hook) ----

  app.get('/api/link/peer/peers', async (req, reply) => {
    const caller = callerOf(req);
    if (!caller) return fail(reply, 401, 'unauthorized', 'missing link caller');
    return { data: paneLinkHub.listPeers(caller.groupId, caller.sessionId) };
  });

  app.post<{ Body: any }>('/api/link/peer/status', async (req, reply) => {
    const caller = callerOf(req);
    if (!caller) return fail(reply, 401, 'unauthorized', 'missing link caller');
    const b: any = req.body ?? {};
    return { data: paneLinkHub.updateStatus(caller.groupId, caller.sessionId, b.status, b.note) };
  });

  app.get<{ Params: { alias: string }; Querystring: { lines?: string } }>('/api/link/peer/output/:alias', async (req, reply) => {
    const caller = callerOf(req);
    if (!caller) return fail(reply, 401, 'unauthorized', 'missing link caller');
    const lines = parseLines(req.query.lines, reply);
    if (reply.sent) return reply;
    return { data: { output: paneLinkHub.readPeerOutput(caller.groupId, caller.sessionId, req.params.alias, lines) } };
  });

  app.post<{ Params: { alias: string }; Body: any }>('/api/link/peer/send/:alias', async (req, reply) => {
    const caller = callerOf(req);
    if (!caller) return fail(reply, 401, 'unauthorized', 'missing link caller');
    const b: any = req.body ?? {};
    const kind = b.kind === undefined ? undefined : b.kind;
    if (kind !== undefined && !LINK_MESSAGE_KINDS.includes(kind)) {
      return fail(reply, 400, 'bad_request', 'kind must be message|task|reply');
    }
    return { data: paneLinkHub.sendToPeer(caller.groupId, caller.sessionId, req.params.alias, {
      body: b.body,
      kind,
      pty: b.pty,
      submit: b.submit,
    }) };
  });

  app.get<{ Querystring: { sinceId?: string } }>('/api/link/peer/inbox', async (req, reply) => {
    const caller = callerOf(req);
    if (!caller) return fail(reply, 401, 'unauthorized', 'missing link caller');
    return { data: paneLinkHub.getInbox(caller.groupId, caller.sessionId, req.query.sinceId) };
  });
}
