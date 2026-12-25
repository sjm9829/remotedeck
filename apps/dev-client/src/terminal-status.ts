// Terminal status bar content (MobaXterm-style server info shown as a status
// bar at the BOTTOM of the SSH pane). Pure and DOM-free so the content is
// unit-testable; every value already exists on the client (host row + pane
// session state), so the bar needs no server round trip.
//
// The bar is narrow whenever the file pane is docked beside the terminal, so
// it only carries info NOT already shown in the workspace toolbar (host name,
// user@host:port live there). Each segment shows a short icon as its label;
// the full Korean label rides along for the tooltip.

export interface TerminalStatusHost {
  name: string;
  username: string;
  hostname: string;
  port: number;
  hostKeyTrusted: boolean;
}

export interface TerminalStatusSession {
  /** Human-readable connection state (already localized by the pane). */
  status: string;
  sessionId: string | null;
  latencyMs: number | null;
}

export interface TerminalStatusSegment {
  /** Full Korean label, used as the tooltip. */
  label: string;
  /** Compact icon/short form shown in place of the label. */
  short: string;
  value: string;
  /** Optional full-precision text shown in the tooltip instead of the label. */
  detail?: string;
  /** Optional severity the bar colors the segment with (usage thresholds, connection state). */
  tone?: 'ok' | 'warn' | 'danger';
}

/** Segments shown in the terminal status bar, in display order. */
export function terminalStatusSegments(host: TerminalStatusHost, session: TerminalStatusSession): TerminalStatusSegment[] {
  const segments: TerminalStatusSegment[] = [
    { label: '상태', short: '●', value: session.status },
  ];
  // An untrusted host key is actionable; a trusted one is noise.
  if (!host.hostKeyTrusted) segments.push({ label: '호스트 키', short: '키', value: '미확인' });
  if (session.sessionId) segments.push({ label: '세션', short: '#', value: session.sessionId.slice(0, 8) });
  if (session.latencyMs !== null) segments.push({ label: '지연', short: '⇄', value: `${session.latencyMs}ms` });
  return segments;
}
