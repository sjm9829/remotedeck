// Zero-dependency HTTP client for RemoteDeck's /api/link/peer/* API
// (scoped link tokens issued per pane session).

import type {
  PaneAgentStatus,
  PaneLinkMember,
  PaneLinkMessage,
  PaneLinkPeerView,
} from '@remotedeck/types';

export interface RdLinkConfig {
  /** Full base URL of the RemoteDeck server, e.g. 'http://localhost:4100'. */
  baseUrl: string;
  /** Scoped link token issued for this pane session. */
  token: string;
  /** Injectable fetch implementation (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
}

export interface RdLinkSendInput {
  body: string;
  kind?: 'message' | 'task' | 'reply';
  pty?: boolean;
  submit?: boolean;
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): RdLinkConfig {
  const baseUrl = env['REMOTEDECK_LINK_URL'];
  const token = env['REMOTEDECK_LINK_TOKEN'];
  if (!baseUrl) {
    throw new Error('REMOTEDECK_LINK_URL is not set (expected the RemoteDeck server base URL, e.g. http://localhost:4100)');
  }
  if (!token) {
    throw new Error('REMOTEDECK_LINK_TOKEN is not set (expected the scoped link token issued for this pane)');
  }
  return { baseUrl, token };
}

export class RdLinkClient {
  private baseUrl: string;
  private token: string;
  private fetchImpl: typeof fetch;

  constructor(config: RdLinkConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.token = config.token;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  listPeers(): Promise<PaneLinkPeerView[]> {
    return this.request<PaneLinkPeerView[]>('GET', '/api/link/peer/peers');
  }

  send(alias: string, input: RdLinkSendInput): Promise<PaneLinkMessage> {
    const body: Record<string, unknown> = { body: input.body };
    if (input.kind !== undefined) body['kind'] = input.kind;
    if (input.pty !== undefined) body['pty'] = input.pty;
    if (input.submit !== undefined) body['submit'] = input.submit;
    return this.request<PaneLinkMessage>('POST', `/api/link/peer/send/${encodeURIComponent(alias)}`, body);
  }

  tail(alias: string, lines?: number): Promise<{ alias: string; output: string }> {
    const q = lines === undefined ? '' : `?lines=${encodeURIComponent(String(lines))}`;
    return this.request<{ output: string }>('GET', `/api/link/peer/output/${encodeURIComponent(alias)}${q}`)
      .then((d) => ({ alias, output: d.output }));
  }

  async inbox(opts: { sinceId?: string; waitMs?: number; pollMs?: number } = {}): Promise<PaneLinkMessage[]> {
    const { sinceId, waitMs = 0, pollMs = 500 } = opts;
    const fetchInbox = () => {
      const q = sinceId === undefined ? '' : `?sinceId=${encodeURIComponent(sinceId)}`;
      return this.request<PaneLinkMessage[]>('GET', `/api/link/peer/inbox${q}`);
    };
    let messages = await fetchInbox();
    const deadline = Date.now() + waitMs;
    while (messages.length === 0 && Date.now() < deadline) {
      await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
      messages = await fetchInbox();
    }
    return messages;
  }

  reportStatus(status: PaneAgentStatus, note?: string): Promise<PaneLinkMember> {
    const body: Record<string, unknown> = { status };
    if (note !== undefined) body['note'] = note;
    return this.request<PaneLinkMember>('POST', '/api/link/peer/status', body);
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.token}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let parsed: unknown = {};
    try {
      parsed = await res.json();
    } catch {
      parsed = {};
    }
    if (!res.ok) {
      const err = (parsed as { error?: { code?: unknown; message?: unknown } } | null)?.error;
      const code = typeof err?.code === 'string' ? err.code : 'error';
      const message = typeof err?.message === 'string' ? err.message : 'request failed';
      throw new Error(`rd-link ${res.status} ${code}: ${message}`);
    }
    return (parsed as { data?: T }).data as T;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
