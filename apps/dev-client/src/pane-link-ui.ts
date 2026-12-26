// Pure helpers for the inter-pane agent link UI (DOM-free).

import type { PaneLinkEdge, PaneLinkPermission } from '@remotedeck/types';
import { PRIMARY_PANE_ID, computePaneRects, type PaneNode } from './pane-tree.js';

export interface PaneLinkSlot {
  paneId: string;
  sessionId: string;
  hostName: string;
  isPrimary: boolean;
  positionLabel?: string;
}

/** Default short alias assigned when auto-registering an open pane in a link group. */
export function defaultPaneAlias(paneId: string, index: number): string {
  return paneId === PRIMARY_PANE_ID ? 'lead' : `pane-${index + 1}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Single-line POSIX shell export for injecting scoped pane-link env vars into a terminal. */
export function buildLinkEnvCommand(opts: {
  baseUrl: string;
  token: string;
  alias: string;
  groupId: string;
}): string {
  return [
    'export',
    `REMOTEDECK_LINK_URL=${shellQuote(opts.baseUrl)}`,
    `REMOTEDECK_LINK_TOKEN=${shellQuote(opts.token)}`,
    `REMOTEDECK_PANE_ALIAS=${shellQuote(opts.alias)}`,
    `REMOTEDECK_LINK_GROUP=${shellQuote(opts.groupId)}`,
  ].join(' ');
}

/** Resolve an absolute base URL for remote shells from either a full URL or a same-origin prefix. */
export function resolveLinkApiBase(apiBase: string, origin = ''): string {
  const trimmed = apiBase.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  const cleanPrefix = trimmed.replace(/^\/+/, '');
  if (!cleanOrigin) return cleanPrefix ? `/${cleanPrefix}` : '';
  return cleanPrefix ? `${cleanOrigin}/${cleanPrefix}` : cleanOrigin;
}

/** Current explicit permission on edge (fromSessionId -> toSessionId), or '' if not linked. */
export function edgePermissionBetween(
  edges: readonly PaneLinkEdge[],
  fromSessionId: string,
  toSessionId: string,
): PaneLinkPermission | '' {
  return edges.find((e) => e.fromSessionId === fromSessionId && e.toSessionId === toSessionId)?.permission ?? '';
}

/** Human-readable screen position badge (좌/우/상/하/좌상/우상/좌하/우하) for each leaf in a BSP tree. */
export function describePanePositions(node: PaneNode): Map<string, string> {
  const rects = computePaneRects(node);
  const entries = [...rects.entries()];
  const out = new Map<string, string>();
  if (entries.length <= 1) {
    for (const [id] of entries) out.set(id, '전체');
    return out;
  }
  const allFullHeight = entries.every(([, r]) => r.h > 0.99);
  const allFullWidth = entries.every(([, r]) => r.w > 0.99);
  if (allFullHeight) {
    const sorted = [...entries].sort((a, b) => a[1].x - b[1].x);
    sorted.forEach(([id], idx) => {
      if (sorted.length === 2) out.set(id, idx === 0 ? '좌' : '우');
      else if (sorted.length === 3) out.set(id, idx === 0 ? '좌' : idx === 1 ? '중앙' : '우');
      else out.set(id, `${idx + 1}열`);
    });
    return out;
  }
  if (allFullWidth) {
    const sorted = [...entries].sort((a, b) => a[1].y - b[1].y);
    sorted.forEach(([id], idx) => {
      if (sorted.length === 2) out.set(id, idx === 0 ? '상' : '하');
      else if (sorted.length === 3) out.set(id, idx === 0 ? '상' : idx === 1 ? '중앙' : '하');
      else out.set(id, `${idx + 1}행`);
    });
    return out;
  }
  for (const [id, r] of entries) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const horiz = r.w > 0.9 ? '' : cx < 0.45 ? '좌' : cx > 0.55 ? '우' : '중';
    const vert = r.h > 0.9 ? '' : cy < 0.45 ? '상' : cy > 0.55 ? '하' : '중';
    const label = horiz && vert
      ? (horiz === '중' && vert === '중' ? '중앙' : `${horiz}${vert}`)
      : (horiz || vert || '중앙');
    out.set(id, label);
  }
  return out;
}

/** Plan bidirectional edges for one-click presets: hub (lead <-> all) or mesh (all <-> all). */
export function planQuickLinkEdges(
  sessionIds: readonly string[],
  mode: 'hub' | 'mesh',
): Array<{ fromSessionId: string; toSessionId: string; permission: 'bidirectional' }> {
  const unique = [...new Set(sessionIds.filter(Boolean))];
  if (unique.length < 2) return [];
  const edges: Array<{ fromSessionId: string; toSessionId: string; permission: 'bidirectional' }> = [];
  if (mode === 'hub') {
    const lead = unique[0];
    for (let i = 1; i < unique.length; i += 1) {
      edges.push({ fromSessionId: lead, toSessionId: unique[i], permission: 'bidirectional' });
    }
    return edges;
  }
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      edges.push({ fromSessionId: unique[i], toSessionId: unique[j], permission: 'bidirectional' });
    }
  }
  return edges;
}

/** Detect whether the current edges match 'hub', 'mesh', 'none', or a custom topology. */
export function detectQuickLinkMode(
  sessionIds: readonly string[],
  edges: readonly PaneLinkEdge[],
): 'hub' | 'mesh' | 'none' | 'custom' {
  if (edges.length === 0) return 'none';
  const pairKey = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);
  if (!edges.every((e) => e.permission === 'bidirectional')) return 'custom';
  const current = new Set(edges.map((e) => pairKey(e.fromSessionId, e.toSessionId)));
  if (current.size !== edges.length) return 'custom';
  const matches = (mode: 'hub' | 'mesh') => {
    const planned = planQuickLinkEdges(sessionIds, mode);
    return planned.length > 0 && planned.length === current.size && planned.every((e) => current.has(pairKey(e.fromSessionId, e.toSessionId)));
  };
  // For 2 panes hub and mesh are identical (1 edge); prefer 'mesh' only when >2 panes or both match.
  if (sessionIds.length > 2 && matches('mesh')) return 'mesh';
  if (matches('hub')) return 'hub';
  if (matches('mesh')) return 'mesh';
  return 'custom';
}

/** Ready-to-paste MCP server config snippet for coding agents (Claude Code, Codex, Gemini CLI). */
export function buildMcpConfigSnippet(opts: {
  baseUrl: string;
  token: string;
  alias: string;
  groupId: string;
}): string {
  return JSON.stringify(
    {
      mcpServers: {
        'rd-link': {
          command: 'rd-link-mcp',
          env: {
            REMOTEDECK_LINK_URL: opts.baseUrl,
            REMOTEDECK_LINK_TOKEN: opts.token,
            REMOTEDECK_PANE_ALIAS: opts.alias,
            REMOTEDECK_LINK_GROUP: opts.groupId,
          },
        },
      },
    },
    null,
    2,
  );
}
