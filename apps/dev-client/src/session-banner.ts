// Session banner content (MobaXterm-style connection info shown above the
// terminal). Pure and DOM-free so the banner content is unit-testable; every
// value already exists on the client (host row + pane session state), so the
// banner needs no server round trip.

export interface SessionBannerHost {
  name: string;
  username: string;
  hostname: string;
  port: number;
  hostKeyTrusted: boolean;
}

export interface SessionBannerSession {
  /** Human-readable connection state (already localized by the pane). */
  status: string;
  sessionId: string | null;
  latencyMs: number | null;
}

export interface SessionBannerRow { label: string; value: string; }

/** Rows shown in the session banner, in display order. */
export function sessionBannerRows(host: SessionBannerHost, session: SessionBannerSession): SessionBannerRow[] {
  const rows: SessionBannerRow[] = [
    { label: '호스트', value: host.name },
    { label: '접속', value: `${host.username}@${host.hostname}:${host.port}` },
    { label: '상태', value: session.status },
    { label: '호스트 키', value: host.hostKeyTrusted ? '신뢰됨' : '미확인' },
  ];
  if (session.sessionId) rows.push({ label: '세션', value: session.sessionId.slice(0, 8) });
  if (session.latencyMs !== null) rows.push({ label: '지연', value: `${session.latencyMs}ms` });
  return rows;
}
