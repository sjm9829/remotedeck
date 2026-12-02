// Unit tests for the session-history helpers (pure, no DOM).

import { describe, it, expect } from 'vitest';
import { hostConnectionHistory, mergeRecentWithHistory, relativeTimeKo, resumableSessions, type SessionLike } from '../session-history.js';

function session(overrides: Partial<SessionLike> & Pick<SessionLike, 'id' | 'hostId'>): SessionLike {
  return { state: 'closed', writerId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...overrides };
}

const hosts = [{ id: 'h1', name: 'K6' }, { id: 'h2', name: 'NAS' }];

describe('resumableSessions', () => {
  it('keeps detached and writer-free active sessions only', () => {
    const sessions = [
      session({ id: 's-detached', hostId: 'h1', state: 'detached' }),
      session({ id: 's-active-free', hostId: 'h1', state: 'active', writerId: null }),
      session({ id: 's-active-writer', hostId: 'h1', state: 'active', writerId: 'w1' }),
      session({ id: 's-closed', hostId: 'h1', state: 'closed' }),
      session({ id: 's-failed', hostId: 'h1', state: 'failed' }),
      session({ id: 's-connecting', hostId: 'h1', state: 'connecting' }),
      session({ id: 's-creating', hostId: 'h1', state: 'creating' }),
      session({ id: 's-awaiting', hostId: 'h1', state: 'awaiting-trust' }),
      session({ id: 's-closing', hostId: 'h1', state: 'closing' }),
    ];
    expect(resumableSessions(sessions, hosts, new Set()).map((item) => item.session.id)).toEqual(['s-detached', 's-active-free']);
  });

  it('excludes sessions that already have an open tab', () => {
    const sessions = [session({ id: 's1', hostId: 'h1', state: 'detached' })];
    expect(resumableSessions(sessions, hosts, new Set(['s1']))).toEqual([]);
  });

  it('excludes sessions whose host is unknown', () => {
    const sessions = [session({ id: 's1', hostId: 'hX', state: 'detached' })];
    expect(resumableSessions(sessions, hosts, new Set())).toEqual([]);
  });

  it('sorts newest updatedAt first and respects the limit', () => {
    const sessions = Array.from({ length: 8 }, (_, i) => session({ id: `s${i}`, hostId: 'h1', state: 'detached', updatedAt: `2026-01-0${i + 1}T00:00:00.000Z` }));
    const result = resumableSessions(sessions, hosts, new Set());
    expect(result.map((item) => item.session.id)).toEqual(['s7', 's6', 's5', 's4', 's3', 's2']);
    expect(resumableSessions(sessions, hosts, new Set(), 2).map((item) => item.session.id)).toEqual(['s7', 's6']);
  });

  it('pairs each session with its host', () => {
    const result = resumableSessions([session({ id: 's1', hostId: 'h2', state: 'detached' })], hosts, new Set());
    expect(result).toHaveLength(1);
    expect(result[0].host).toBe(hosts[1]);
  });
});

describe('hostConnectionHistory', () => {
  it('reports the newest createdAt per host and whether it failed', () => {
    const history = hostConnectionHistory([
      session({ id: 'a', hostId: 'h1', state: 'failed', createdAt: '2026-03-02T00:00:00.000Z' }),
      session({ id: 'b', hostId: 'h1', state: 'closed', createdAt: '2026-03-05T00:00:00.000Z' }),
      session({ id: 'c', hostId: 'h1', state: 'active', createdAt: '2026-03-01T00:00:00.000Z' }),
      session({ id: 'd', hostId: 'h2', state: 'failed', createdAt: '2026-03-03T00:00:00.000Z' }),
    ]);
    expect(history.h1).toEqual({ lastAt: Date.parse('2026-03-05T00:00:00.000Z'), lastFailed: false });
    expect(history.h2).toEqual({ lastAt: Date.parse('2026-03-03T00:00:00.000Z'), lastFailed: true });
  });

  it('skips rows with unparsable dates', () => {
    const history = hostConnectionHistory([
      session({ id: 'a', hostId: 'h1', createdAt: 'not-a-date' }),
      session({ id: 'b', hostId: 'h2', createdAt: '2026-03-01T00:00:00.000Z' }),
    ]);
    expect(history.h1).toBeUndefined();
    expect(history.h2).toBeDefined();
  });
});

describe('mergeRecentWithHistory', () => {
  it('takes the max per host and keeps hosts from both sides', () => {
    const merged = mergeRecentWithHistory({ h1: 100, h3: 300 }, { h1: { lastAt: 50 }, h2: { lastAt: 200 } });
    expect(merged).toEqual({ h1: 100, h2: 200, h3: 300 });
  });
});

describe('relativeTimeKo', () => {
  // Local time so date labels are timezone-independent.
  const now = new Date(2026, 5, 15, 12, 0, 0).getTime();
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;

  it('formats seconds and minutes', () => {
    expect(relativeTimeKo(now - 59_000, now)).toBe('방금 전');
    expect(relativeTimeKo(now - min, now)).toBe('1분 전');
    expect(relativeTimeKo(now - 59 * min, now)).toBe('59분 전');
  });

  it('formats hours and days', () => {
    expect(relativeTimeKo(now - 60 * min, now)).toBe('1시간 전');
    expect(relativeTimeKo(now - 23 * hour, now)).toBe('23시간 전');
    expect(relativeTimeKo(now - day, now)).toBe('1일 전');
    expect(relativeTimeKo(now - 6 * day, now)).toBe('6일 전');
  });

  it('switches to a date after a week, with the year when it differs', () => {
    expect(relativeTimeKo(now - 7 * day, now)).toBe('6월 8일');
    expect(relativeTimeKo(new Date(2025, 0, 2).getTime(), now)).toBe('2025. 1. 2.');
  });

  it('treats future timestamps as just now', () => {
    expect(relativeTimeKo(now + 5_000, now)).toBe('방금 전');
  });
});
