export type HostStatus = 'pending_key' | 'trusted' | 'revoked';
// Lifecycle of an SSH session, mirroring the core store / protocol SessionState.
// A session is a single entity: it carries the connection lifecycle AND the
// active writer lease (writerId is null when no writer is attached).
export type SessionState =
  | 'creating'
  | 'awaiting-trust'
  | 'connecting'
  | 'active'
  | 'detached'
  | 'closing'
  | 'closed'
  | 'failed';
export type CredentialType = 'key' | 'agent' | 'password';
export type AttachmentDirection = 'upload' | 'download';
export type ViewerRole = 'writer' | 'viewer';

/** Connection protocol of a host: shell (ssh) or remote desktop (rdp/vnc via guacd). */
export type HostProtocol = 'ssh' | 'rdp' | 'vnc';

/**
 * Remote-desktop (RDP/VNC) host options. Only these keys are accepted by the
 * REST API; anything else is rejected with bad_request.
 */
export interface DesktopOptions {
  /** Windows/RDP domain (sent to guacd as `domain`). */
  domain?: string;
  /** RDP security mode negotiated with guacd (`any` | `nla` | `tls` | `rdp`). */
  security?: 'any' | 'nla' | 'tls' | 'rdp';
  /** RDP only: ignore the server TLS certificate (guacd `ignore-cert`). */
  ignoreCert?: boolean;
  /** Bidirectional text clipboard via guacd copy/paste (default true). */
  clipboard?: boolean;
}

export interface Host {
  id: string;
  name: string;
  hostname: string;
  port: number;
  /** Login name returned by the server's persisted host record. */
  username: string;
  /** Connection protocol; existing hosts default to 'ssh'. */
  protocol: HostProtocol;
  /** Desktop options (rdp/vnc only); parsed from the stored JSON, `{}` on invalid. */
  options: DesktopOptions;
  hostKeyFingerprint: string | null;
  hostKeyTrusted: boolean;
  credentialId: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Credential {
  id: string;
  name: string;
  type: CredentialType;
  keyPath: string | null;
  /** Whether an encrypted secret exists; the secret itself is never returned. */
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
  // secret_encrypted is never exposed in API responses
}

/**
 * An SSH session as returned by the REST API (GET/POST /api/sessions). This is the
 * single session entity from the core store (SessionRow): it has one lifecycle
 * `state`, a nullable `credentialId` (session-level override; null when the host
 * default is used), and a nullable `writerId` (the current writer lease; null when
 * detached or no writer).
 */
export interface SshSession {
  id: string;
  hostId: string;
  credentialId: string | null;
  state: SessionState;
  writerId: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}
// Back-compatible aliases: the core contract models one session, so both former
// names refer to the same shape.
export type SshConnection = SshSession;
export type ShellSession = SshSession;

export interface SessionViewer {
  id: string;
  sessionId: string;
  role: ViewerRole;
  joinedAt: string;
  leftAt: string | null;
}

export interface SessionAttachment {
  id: string;
  sessionId: string | null;
  filename: string;
  storedName: string;
  size: number;
  mimeType: string | null;
  direction: AttachmentDirection;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  sessionId: string | null;
  eventType: string;
  actorId: string | null;
  data: string | null;
  createdAt: string;
}

/** Usage of one mounted filesystem, in percent used. */
export interface HostDiskUsage {
  mount: string;
  percent: number;
}

/**
 * Server resource metrics collected over the session's SSH connection
 * (one-shot /proc + df read). All fields are best-effort: a server that
 * does not expose a data source leaves it null and the UI hides the segment.
 */
export interface HostMetrics {
  /** Whole-system CPU utilization in percent (0-100) from a 1s /proc/stat delta. */
  cpuPercent: number | null;
  memTotalBytes: number | null;
  memUsedBytes: number | null;
  /** Download rate over the sampled second, bytes/s summed over non-loopback interfaces. */
  netRxBytesPerSec: number | null;
  /** Upload rate over the sampled second, bytes/s summed over non-loopback interfaces. */
  netTxBytesPerSec: number | null;
  uptimeSeconds: number | null;
  disks: HostDiskUsage[];
  sampledAt: string;
}

// ── Inter-pane agent communication (Pane Link) ──────────────────────────────

/** Permission of one link edge between two panes in a group. */
export type PaneLinkPermission = 'read' | 'send' | 'bidirectional';

/** Liveness status an agent pane reports about itself. */
export type PaneAgentStatus = 'active' | 'idle' | 'waiting' | 'done';

/** One member (pane/session) of a link group. */
export interface PaneLinkMember {
  sessionId: string;
  alias: string;
  role: string;
  status: PaneAgentStatus;
  note: string;
  updatedAt: string;
}

/** One directed permission edge between two member sessions. */
export interface PaneLinkEdge {
  fromSessionId: string;
  toSessionId: string;
  permission: PaneLinkPermission;
}

/** One message delivered through the link mailbox. */
export interface PaneLinkMessage {
  id: string;
  groupId: string;
  fromSessionId: string;
  fromAlias: string;
  toSessionId: string;
  toAlias: string;
  body: string;
  kind: 'message' | 'task' | 'reply' | 'pty';
  createdAt: string;
}

/** Full server-side view of a link group (management API). */
export interface PaneLinkGroupSnapshot {
  groupId: string;
  paused: boolean;
  members: PaneLinkMember[];
  edges: PaneLinkEdge[];
  recentMessages: PaneLinkMessage[];
}

/** How one pane (the caller) sees a peer pane. */
export interface PaneLinkPeerView {
  sessionId: string;
  alias: string;
  role: string;
  status: PaneAgentStatus;
  note: string;
  canRead: boolean;
  canSend: boolean;
  updatedAt: string;
}
