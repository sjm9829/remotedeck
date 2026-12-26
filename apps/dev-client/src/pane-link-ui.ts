// Pure helpers for the inter-pane agent link UI (DOM-free).

import type { PaneLinkEdge, PaneLinkPermission } from '@remotedeck/types';
import { PRIMARY_PANE_ID } from './pane-tree.js';

export interface PaneLinkSlot {
  paneId: string;
  sessionId: string;
  hostName: string;
  isPrimary: boolean;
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
