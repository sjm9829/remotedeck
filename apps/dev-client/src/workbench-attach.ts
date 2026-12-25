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

// 2026-12-25: Workbench Servers page "터미널". {type: 'workbench.open-host', address}
// opens (or re-activates) the tab of the saved host with that address. It
// carries no command: the tab is a plain shell, as if picked from the list.
export const WORKBENCH_OPEN_HOST_TYPE = 'workbench.open-host';
const HOST_ADDRESS = /^[0-9A-Za-z][0-9A-Za-z.:-]{0,252}$/;

/** The address an open-host message asks for, or null; same-origin only, like the attach request. */
export function parseOpenHostRequest(event: { origin: string; data: unknown }, ownOrigin: string): string | null {
  if (!ownOrigin || event.origin !== ownOrigin) return null;
  const data = event.data as { type?: unknown; address?: unknown } | null;
  if (!data || typeof data !== 'object' || data.type !== WORKBENCH_OPEN_HOST_TYPE) return null;
  return typeof data.address === 'string' && HOST_ADDRESS.test(data.address) ? data.address : null;
}

/** 2026-12-26: Servers in its own window has no frame to message, so it opens
 *  /remotedeck/?standalone=1&host=<address>. Same rule as the message. */
export function openHostFromSearch(search: string): string | null {
  const address = new URLSearchParams(search).get('host');
  return address && HOST_ADDRESS.test(address) ? address : null;
}

/** The saved SSH host at this address (a remote desktop there has no terminal); with several accounts there, the most recently used one, else the first. */
export function findHostByAddress<T extends { id: string; hostname: string; protocol: string }>(hosts: readonly T[], address: string, recentIds: readonly string[] = []): T | null {
  const matches = hosts.filter((host) => host.protocol === 'ssh' && host.hostname.toLowerCase() === address.toLowerCase());
  return recentIds.map((id) => matches.find((host) => host.id === id)).find(Boolean) ?? matches[0] ?? null;
}
