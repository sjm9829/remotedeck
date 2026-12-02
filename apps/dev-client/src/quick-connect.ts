// Quick Connect palette ranking + shortcut rules (DOM-free).

import type { Host } from '@remotedeck/types';
import { folderOf, visibleTags } from './host-folders.js';
import { sortHosts } from './host-order.js';
import type { RecentMap } from './host-recent.js';

/** Whether a host is archived (App's `archived` tag rule); injected to avoid a circular import. */
export type IsArchivedHost = (host: Pick<Host, 'tags'>) => boolean;

export interface QuickConnectOptions {
  limit?: number;
  isArchived?: IsArchivedHost;
}

const DEFAULT_LIMIT = 50;

/** Every field a query token may match: name, hostname, username, user@host:port, folder, visible tags. */
function searchable(host: Host): string[] {
  return [
    host.name,
    host.hostname,
    host.username,
    `${host.username}@${host.hostname}:${host.port}`,
    folderOf(host),
    ...visibleTags(host.tags),
  ];
}

/**
 * Rank hosts for the palette. With a query, every whitespace-separated token
 * must partially match some field (case-insensitive); hosts score name-prefix >
 * name-substring > other-field, then most recently used, then name order.
 * Archived hosts are excluded from the empty query and pushed to the back of a
 * ranked one. Empty query: most recently used first, then name order.
 */
export function rankQuickConnect(hosts: readonly Host[], query: string, recent: RecentMap, opts: QuickConnectOptions = {}): Host[] {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const isArchived = opts.isArchived ?? (() => false);
  const ordered = sortHosts(hosts);
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return ordered
      .filter((host) => !isArchived(host))
      .map((host, index) => ({ host, index }))
      .sort((a, b) => ((recent[b.host.id] ?? 0) - (recent[a.host.id] ?? 0)) || (a.index - b.index))
      .slice(0, limit)
      .map((item) => item.host);
  }
  const scored: { host: Host; index: number; archived: boolean; score: number }[] = [];
  for (const [index, host] of ordered.entries()) {
    const fields = searchable(host).map((value) => value.toLocaleLowerCase());
    if (!tokens.every((token) => fields.some((value) => value.includes(token)))) continue;
    const name = host.name.toLocaleLowerCase();
    let score = 2;
    for (const token of tokens) {
      if (name.startsWith(token)) score = Math.min(score, 0);
      else if (name.includes(token)) score = Math.min(score, 1);
    }
    scored.push({ host, index, archived: isArchived(host), score });
  }
  return scored
    .sort((a, b) => ((a.archived ? 1 : 0) - (b.archived ? 1 : 0)) || (a.score - b.score) || ((recent[b.host.id] ?? 0) - (recent[a.host.id] ?? 0)) || (a.index - b.index))
    .slice(0, limit)
    .map((item) => item.host);
}

/** Minimal shape of a keyboard event so tests need no DOM. */
export interface ShortcutKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Ctrl+K / ⌘K opens the palette — everywhere except inside an xterm terminal,
 * where the shell owns Ctrl+K as kill-line. Ctrl+Shift+K / ⌘+Shift+K opens
 * everywhere, including inside a terminal.
 */
export function isQuickConnectShortcut(event: ShortcutKey, targetInTerminal: boolean): boolean {
  if (event.altKey) return false;
  if (event.key.toLowerCase() !== 'k') return false;
  if (!event.ctrlKey && !event.metaKey) return false;
  if (event.shiftKey) return true;
  return !targetInTerminal;
}

/** Whether shortcut hints should show ⌘ (Apple platforms; navigator.platform misses iPad). */
export function prefersCommandKey(platform: string | undefined, userAgent: string | undefined): boolean {
  return /mac|iphone|ipad|ipod/i.test(`${platform ?? ''} ${userAgent ?? ''}`);
}

export function quickConnectKeyHint(commandKey: boolean): string {
  return commandKey ? '⌘K' : 'Ctrl K';
}
