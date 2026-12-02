// DOM-free helpers behind the welcome screen's "resume sessions" section and the
// host connection history shown on the recent host cards.

import type { SshSession } from '@remotedeck/types';
import type { RecentMap } from './host-recent.js';

/** The session fields the resume/history features look at (from GET /api/sessions). */
export type SessionLike = Pick<SshSession, 'id' | 'hostId' | 'state' | 'writerId' | 'createdAt' | 'updatedAt'>;

export interface ResumableSession<H> { session: SessionLike; host: H }

/** Sessions a browser could still re-attach to: detached shells, plus active ones
 *  with a free writer lease. Only sessions with writerId === null are resumable —
 *  attaching as writer to a leased session fails with a conflict. */
export function resumableSessions<H extends { id: string }>(sessions: readonly SessionLike[], hosts: readonly H[], openSessionIds: ReadonlySet<string>, limit = 6): ResumableSession<H>[] {
  const byId = new Map(hosts.map((host) => [host.id, host] as const));
  return sessions
    .filter((session) => (session.state === 'detached' || (session.state === 'active' && session.writerId === null)) && !openSessionIds.has(session.id) && byId.has(session.hostId))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, limit)
    .map((session) => ({ session, host: byId.get(session.hostId)! }));
}

/** Per host: when it was last connected (newest createdAt) and whether that last
 *  connection failed. Rows without a parsable date are skipped. */
export function hostConnectionHistory(sessions: readonly SessionLike[]): Record<string, { lastAt: number; lastFailed: boolean }> {
  const out: Record<string, { lastAt: number; lastFailed: boolean }> = {};
  for (const session of sessions) {
    const at = Date.parse(session.createdAt);
    if (!Number.isFinite(at)) continue;
    const current = out[session.hostId];
    if (!current || at > current.lastAt) out[session.hostId] = { lastAt: at, lastFailed: session.state === 'failed' };
  }
  return out;
}

/** Combine the local "recently opened" map with the server-side history: per host
 *  the newer of the two timestamps wins, and hosts known only to one side stay. */
export function mergeRecentWithHistory(recent: RecentMap, history: Record<string, { lastAt: number }>): RecentMap {
  const merged: RecentMap = { ...recent };
  for (const [hostId, entry] of Object.entries(history)) merged[hostId] = Math.max(merged[hostId] ?? 0, entry.lastAt);
  return merged;
}

/** Short polite Korean age for a timestamp. Future timestamps read as "just now". */
export function relativeTimeKo(ms: number, now: number): string {
  if (!Number.isFinite(ms) || ms > now) return '방금 전';
  const diffSeconds = (now - ms) / 1000;
  if (diffSeconds < 60) return '방금 전';
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}일 전`;
  const date = new Date(ms);
  if (date.getFullYear() !== new Date(now).getFullYear()) return `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`;
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}
