// 2026-11-23: Workbench "터미널에서 이어가기". The Workbench app (same origin,
// RemoteDeck embedded in it) posts {type: 'workbench.attach', session, host}
// to this frame; RemoteDeck opens a tab on that host and types one fixed
// command: `tmux attach -t <session>`. Nothing else can be run this way.

export const WORKBENCH_ATTACH_TYPE = 'workbench.attach';
/** Posted to the embedding Workbench once RemoteDeck listens, so a request sent before it loaded is not lost. */
export const REMOTEDECK_READY_TYPE = 'remotedeck.ready';

/** tmux sessions the Workbench opens for an engine session: wb-<engine>-<first 12 chars of the session id>. */
const SESSION_NAME = /^wb-(claude|codex|agy|cmd)-[0-9A-Za-z_-]{1,12}$/;
const HOST_TARGET = /^([a-z_][a-z0-9_.-]{0,31})@([0-9A-Za-z.:-]{1,253})$/;

export interface AttachRequest {
  session: string;
  user: string;
  hostname: string;
}

/**
 * The attach request in a window message, or null. Only a message from this
 * page's own origin (the Workbench that embeds RemoteDeck) is accepted.
 */
export function parseAttachRequest(event: { origin: string; data: unknown }, ownOrigin: string): AttachRequest | null {
  if (!ownOrigin || event.origin !== ownOrigin) return null;
  const data = event.data as { type?: unknown; session?: unknown; host?: unknown } | null;
  if (!data || typeof data !== 'object' || data.type !== WORKBENCH_ATTACH_TYPE) return null;
  if (typeof data.session !== 'string' || !SESSION_NAME.test(data.session)) return null;
  const target = typeof data.host === 'string' ? HOST_TARGET.exec(data.host) : null;
  if (!target) return null;
  return { session: data.session, user: target[1], hostname: target[2] };
}

/** The saved host the request names (user and address both match), or null. */
export function findAttachHost<T extends { hostname: string; username: string }>(hosts: readonly T[], request: AttachRequest): T | null {
  return hosts.find((host) => host.hostname === request.hostname && host.username === request.user) ?? null;
}

/** The only input an attach request ever types. */
export function attachInput(request: AttachRequest): string {
  return `tmux attach -t ${request.session}\r`;
}
