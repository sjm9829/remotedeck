import { randomBytes, randomUUID } from 'node:crypto';
import type { SessionManager } from '@remotedeck/core/session/manager';
import type { ReverseTunnelHandle, ShellHandle } from '@remotedeck/core/session/transport';
import type {
  PaneAgentStatus,
  PaneLinkEdge,
  PaneLinkGroupSnapshot,
  PaneLinkMember,
  PaneLinkMessage,
  PaneLinkPeerView,
  PaneLinkPermission,
} from '@remotedeck/types';

/** One authenticated caller resolved from a scoped link token. */
export interface PaneLinkCaller {
  groupId: string;
  sessionId: string;
}

interface GroupState {
  paused: boolean;
  members: Map<string, PaneLinkMember>;
  edges: PaneLinkEdge[];
  messages: PaneLinkMessage[];
}

export interface PaneLinkIssueTokenResult {
  token: string;
  groupId: string;
  sessionId: string;
  alias: string;
}

export const LINK_MESSAGE_KINDS = ['message', 'task', 'reply'] as const;
export const LINK_AGENT_STATUSES = ['active', 'idle', 'waiting', 'done'] as const;
export const LINK_PERMISSIONS = ['read', 'send', 'bidirectional'] as const;

const MAX_MESSAGES = 200;
const MAX_BODY_CHARS = 4096;
const MAX_ALIAS_CHARS = 40;

function fail(code: string, message: string): never {
  const e = new Error(message);
  (e as any).code = code;
  throw e;
}

/**
 * In-memory coordination hub for inter-pane agent communication. Groups are
 * created lazily on first access; scoped tokens authenticate agent panes to the
 * peer API without granting the main API token.
 */
export class PaneLinkHub {
  private groups = new Map<string, GroupState>();
  private tokens = new Map<string, PaneLinkCaller>();
  private tunnels = new Map<string, ReverseTunnelHandle>();
  private readonly manager: SessionManager;
  private readonly localApiTarget?: () => { host: string; port: number } | null;

  constructor(opts: {
    manager: SessionManager;
    /** Returns the loopback address/port of the core-server HTTP API (null = unknown). */
    localApiTarget?: () => { host: string; port: number } | null;
  }) {
    this.manager = opts.manager;
    this.localApiTarget = opts.localApiTarget;
  }

  private group(groupId: string): GroupState {
    let g = this.groups.get(groupId);
    if (!g) {
      g = { paused: false, members: new Map(), edges: [], messages: [] };
      this.groups.set(groupId, g);
    }
    return g;
  }

  private findGroup(groupId: string): GroupState | null {
    return this.groups.get(groupId) ?? null;
  }

  getSnapshot(groupId: string): PaneLinkGroupSnapshot {
    const g = this.group(groupId);
    return {
      groupId,
      paused: g.paused,
      members: [...g.members.values()].map((m) => ({ ...m })),
      edges: g.edges.map((e) => ({ ...e })),
      recentMessages: g.messages.map((m) => ({ ...m })),
    };
  }

  private normalizeAlias(input: unknown): string {
    if (typeof input !== 'string') fail('bad_request', 'alias is required');
    const alias = input.trim();
    if (!alias) fail('bad_request', 'alias must be non-empty');
    if (alias.length > MAX_ALIAS_CHARS) fail('bad_request', `alias must be at most ${MAX_ALIAS_CHARS} characters`);
    return alias;
  }

  upsertMember(
    groupId: string,
    sessionId: string,
    input: { alias: string; role?: string; status?: PaneAgentStatus; note?: string },
  ): PaneLinkMember {
    const g = this.group(groupId);
    const alias = this.normalizeAlias(input.alias);
    for (const m of g.members.values()) {
      if (m.alias === alias && m.sessionId !== sessionId) fail('conflict', `alias already taken in this group: ${alias}`);
    }
    const existing = g.members.get(sessionId);
    const member: PaneLinkMember = existing ?? {
      sessionId,
      alias,
      role: 'agent',
      status: 'active',
      note: '',
      updatedAt: new Date().toISOString(),
    };
    member.alias = alias;
    if (input.role !== undefined) {
      if (typeof input.role !== 'string') fail('bad_request', 'role must be a string');
      member.role = input.role;
    }
    if (input.status !== undefined) {
      if (!LINK_AGENT_STATUSES.includes(input.status)) fail('bad_request', 'invalid status');
      member.status = input.status;
    }
    if (input.note !== undefined) {
      if (typeof input.note !== 'string') fail('bad_request', 'note must be a string');
      member.note = input.note;
    }
    member.updatedAt = new Date().toISOString();
    g.members.set(sessionId, member);
    return { ...member };
  }

  removeMember(groupId: string, sessionId: string): void {
    const g = this.findGroup(groupId);
    if (!g) return;
    g.members.delete(sessionId);
    g.edges = g.edges.filter((e) => e.fromSessionId !== sessionId && e.toSessionId !== sessionId);
    this.revokeTokens(groupId, sessionId);
    this.closeTunnel(sessionId);
  }

  /**
   * Ensure an SSH reverse tunnel exists for the session so its agent can reach
   * core-server via http://127.0.0.1:<remotePort>. Returns null when tunneling
   * is unavailable (no local target, no shell, transport unsupported, or the
   * remote server refuses forwarding, e.g. AllowTcpForwarding no).
   */
  async ensureTunnel(sessionId: string): Promise<string | null> {
    const existing = this.tunnels.get(sessionId);
    if (existing) return `http://127.0.0.1:${existing.remotePort}`;
    const target = this.localApiTarget?.() ?? null;
    const shell = this.manager.getShell(sessionId);
    if (!target || !shell || typeof shell.openReverseTunnel !== 'function' || shell.closed) return null;
    try {
      const handle = await shell.openReverseTunnel(target.host, target.port);
      this.tunnels.set(sessionId, handle);
      shell.once('close', () => this.closeTunnel(sessionId));
      return `http://127.0.0.1:${handle.remotePort}`;
    } catch {
      return null;
    }
  }

  closeTunnel(sessionId: string): void {
    const handle = this.tunnels.get(sessionId);
    if (!handle) return;
    this.tunnels.delete(sessionId);
    try { handle.close(); } catch { /* best effort */ }
  }

  dispose(): void {
    for (const sessionId of [...this.tunnels.keys()]) this.closeTunnel(sessionId);
  }

  setEdge(
    groupId: string,
    fromSessionId: string,
    toSessionId: string,
    permission: PaneLinkPermission | null,
  ): PaneLinkGroupSnapshot {
    if (fromSessionId === toSessionId) fail('bad_request', 'self edges are not allowed');
    const g = this.group(groupId);
    if (!g.members.has(fromSessionId) || !g.members.has(toSessionId)) fail('not_found', 'member not in group');
    g.edges = g.edges.filter((e) => !(e.fromSessionId === fromSessionId && e.toSessionId === toSessionId));
    if (permission !== null) g.edges.push({ fromSessionId, toSessionId, permission });
    return this.getSnapshot(groupId);
  }

  setPaused(groupId: string, paused: unknown): PaneLinkGroupSnapshot {
    if (typeof paused !== 'boolean') fail('bad_request', 'paused must be a boolean');
    this.group(groupId).paused = paused;
    return this.getSnapshot(groupId);
  }

  private revokeTokens(groupId: string, sessionId: string): void {
    for (const [token, caller] of this.tokens) {
      if (caller.groupId === groupId && caller.sessionId === sessionId) this.tokens.delete(token);
    }
  }

  issueToken(groupId: string, sessionId: string): PaneLinkIssueTokenResult {
    const member = this.group(groupId).members.get(sessionId);
    if (!member) fail('not_found', 'member not in group');
    this.revokeTokens(groupId, sessionId); // one live token per (group, session)
    const token = randomBytes(32).toString('hex');
    this.tokens.set(token, { groupId, sessionId });
    return { token, groupId, sessionId, alias: member.alias };
  }

  resolveToken(token: string): PaneLinkCaller | null {
    if (typeof token !== 'string') return null;
    return this.tokens.get(token) ?? null;
  }

  private findEdge(g: GroupState, fromSessionId: string, toSessionId: string): PaneLinkEdge | null {
    return g.edges.find((e) => e.fromSessionId === fromSessionId && e.toSessionId === toSessionId) ?? null;
  }

  /** from can read to's output: its own read/bidirectional edge, or a bidirectional edge back. */
  canRead(groupId: string, fromSessionId: string, toSessionId: string): boolean {
    const g = this.findGroup(groupId);
    if (!g) return false;
    const fwd = this.findEdge(g, fromSessionId, toSessionId);
    if (fwd && (fwd.permission === 'read' || fwd.permission === 'bidirectional')) return true;
    const rev = this.findEdge(g, toSessionId, fromSessionId);
    return rev?.permission === 'bidirectional';
  }

  /** from can send to to: its own send/bidirectional edge, or a bidirectional edge back. */
  canSend(groupId: string, fromSessionId: string, toSessionId: string): boolean {
    const g = this.findGroup(groupId);
    if (!g) return false;
    const fwd = this.findEdge(g, fromSessionId, toSessionId);
    if (fwd && (fwd.permission === 'send' || fwd.permission === 'bidirectional')) return true;
    const rev = this.findEdge(g, toSessionId, fromSessionId);
    return rev?.permission === 'bidirectional';
  }

  listPeers(groupId: string, callerSessionId: string): PaneLinkPeerView[] {
    const g = this.group(groupId);
    const peers: PaneLinkPeerView[] = [];
    for (const m of g.members.values()) {
      if (m.sessionId === callerSessionId) continue;
      const canRead = this.canRead(groupId, callerSessionId, m.sessionId);
      const canSend = this.canSend(groupId, callerSessionId, m.sessionId);
      if (!canRead && !canSend) continue;
      peers.push({
        sessionId: m.sessionId,
        alias: m.alias,
        role: m.role,
        status: m.status,
        note: m.note,
        canRead,
        canSend,
        updatedAt: m.updatedAt,
      });
    }
    return peers;
  }

  updateStatus(groupId: string, sessionId: string, status: PaneAgentStatus, note?: string): PaneLinkMember {
    const g = this.group(groupId);
    if (!LINK_AGENT_STATUSES.includes(status)) fail('bad_request', 'invalid status');
    const member = g.members.get(sessionId);
    if (!member) fail('not_found', 'member not in group');
    if (note !== undefined && typeof note !== 'string') fail('bad_request', 'note must be a string');
    member.status = status;
    if (note !== undefined) member.note = note;
    member.updatedAt = new Date().toISOString();
    return { ...member };
  }

  private memberByAlias(g: GroupState, alias: string): PaneLinkMember | null {
    for (const m of g.members.values()) {
      if (m.alias === alias) return m;
    }
    return null;
  }

  private validateBody(body: unknown): string {
    if (typeof body !== 'string' || body.length === 0) fail('bad_request', 'body must be a non-empty string');
    if (body.length > MAX_BODY_CHARS) fail('bad_request', `body must be at most ${MAX_BODY_CHARS} characters`);
    return body;
  }

  readPeerOutput(groupId: string, callerSessionId: string, targetAlias: string, lines?: number): string {
    const g = this.group(groupId);
    if (g.paused) fail('conflict', 'link group is paused');
    const target = this.memberByAlias(g, targetAlias);
    if (!target) fail('not_found', `no member with alias ${targetAlias}`);
    if (!this.canRead(groupId, callerSessionId, target.sessionId)) fail('forbidden', 'no read permission for this peer');
    return this.manager.readTail(target.sessionId, { lines });
  }

  sendToPeer(
    groupId: string,
    callerSessionId: string,
    targetAlias: string,
    input: { body: string; kind?: 'message' | 'task' | 'reply'; pty?: boolean; submit?: boolean },
  ): PaneLinkMessage {
    const g = this.group(groupId);
    if (g.paused) fail('conflict', 'link group is paused');
    const body = this.validateBody(input.body);
    const target = this.memberByAlias(g, targetAlias);
    if (!target) fail('not_found', `no member with alias ${targetAlias}`);
    if (!this.canSend(groupId, callerSessionId, target.sessionId)) fail('forbidden', 'no send permission for this peer');
    const from = g.members.get(callerSessionId);
    if (!from) fail('not_found', 'caller not in group');
    const msg: PaneLinkMessage = {
      id: randomUUID(),
      groupId,
      fromSessionId: callerSessionId,
      fromAlias: from.alias,
      toSessionId: target.sessionId,
      toAlias: target.alias,
      body,
      kind: input.pty ? 'pty' : (input.kind ?? 'message'),
      createdAt: new Date().toISOString(),
    };
    this.appendMessage(g, msg);
    if (input.pty) this.manager.injectInput(target.sessionId, input.submit ? body + '\n' : body);
    return { ...msg };
  }

  getInbox(groupId: string, callerSessionId: string, sinceId?: string): PaneLinkMessage[] {
    const g = this.group(groupId);
    let start = 0;
    if (sinceId !== undefined) {
      const idx = g.messages.findIndex((m) => m.id === sinceId);
      if (idx >= 0) start = idx + 1;
    }
    return g.messages.slice(start).filter((m) => m.toSessionId === callerSessionId).map((m) => ({ ...m }));
  }

  sendManualPty(
    groupId: string,
    fromSessionId: string,
    toSessionId: string,
    text: string,
    submit?: boolean,
  ): PaneLinkMessage {
    const g = this.group(groupId);
    if (g.paused) fail('conflict', 'link group is paused');
    const body = this.validateBody(text);
    const target = g.members.get(toSessionId);
    if (!target) fail('not_found', 'target member not in group');
    const from = g.members.get(fromSessionId);
    if (!from) fail('not_found', 'from member not in group');
    this.manager.injectInput(toSessionId, submit ? body + '\n' : body);
    const msg: PaneLinkMessage = {
      id: randomUUID(),
      groupId,
      fromSessionId,
      fromAlias: from.alias,
      toSessionId,
      toAlias: target.alias,
      body,
      kind: 'pty',
      createdAt: new Date().toISOString(),
    };
    this.appendMessage(g, msg);
    return { ...msg };
  }

  readMemberOutput(groupId: string, sessionId: string, lines?: number): string {
    return this.manager.readTail(sessionId, { lines });
  }

  private appendMessage(g: GroupState, msg: PaneLinkMessage): void {
    g.messages.push(msg);
    if (g.messages.length > MAX_MESSAGES) g.messages.splice(0, g.messages.length - MAX_MESSAGES);
  }
}
