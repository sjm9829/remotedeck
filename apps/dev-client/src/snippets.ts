// Command snippet storage, filtering, and terminal input formatting (DOM-free apart from localStorage).

export interface CommandSnippet {
  id: string;
  name: string;
  command: string;
  tags: string[];
  autoRun: boolean;
  createdAt: number;
}

export const SNIPPETS_STORAGE_KEY = 'remotedeck:snippets:v1';

export const DEFAULT_SNIPPETS: readonly CommandSnippet[] = [
  { id: 'snippet-docker-ps', name: 'Docker 컨테이너 목록', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"', tags: ['docker'], autoRun: true, createdAt: 0 },
  { id: 'snippet-df-h', name: '디스크 사용량', command: 'df -h', tags: ['system'], autoRun: true, createdAt: 0 },
  { id: 'snippet-journalctl', name: '최근 시스템 로그', command: 'journalctl -n 50 --no-pager', tags: ['system', 'logs'], autoRun: true, createdAt: 0 },
  { id: 'snippet-ss-ports', name: '열린 포트 확인', command: 'ss -tulpn', tags: ['network'], autoRun: true, createdAt: 0 },
];

function defaultCopy(): CommandSnippet[] {
  return DEFAULT_SNIPPETS.map((snippet) => ({ ...snippet, tags: [...snippet.tags] }));
}

function isSnippet(entry: unknown): entry is CommandSnippet {
  if (!entry || typeof entry !== 'object') return false;
  const snippet = entry as Partial<CommandSnippet>;
  return typeof snippet.id === 'string' && snippet.id !== ''
    && typeof snippet.name === 'string' && snippet.name !== ''
    && typeof snippet.command === 'string' && snippet.command !== ''
    && Array.isArray(snippet.tags) && snippet.tags.every((tag) => typeof tag === 'string')
    && typeof snippet.autoRun === 'boolean'
    && typeof snippet.createdAt === 'number' && Number.isFinite(snippet.createdAt);
}

/**
 * Saved snippets, or the defaults when storage is empty, malformed, or unavailable.
 * An explicitly saved `[]` stays empty: a default that the user deleted must not come back.
 */
export function loadSnippets(): CommandSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (raw === null) return defaultCopy();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaultCopy();
    return parsed.filter(isSnippet);
  } catch {
    return defaultCopy();
  }
}

export function saveSnippets(items: readonly CommandSnippet[]): void {
  try { localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(items)); } catch { /* storage unavailable or full; preference only */ }
}

/** Substring match over name, command, and tags, case-insensitive; an empty query keeps the order. */
export function filterSnippets(items: readonly CommandSnippet[], query: string): CommandSnippet[] {
  const term = query.trim().toLocaleLowerCase();
  if (term === '') return [...items];
  return items.filter((snippet) => [snippet.name, snippet.command, ...snippet.tags].some((field) => field.toLocaleLowerCase().includes(term)));
}

/** Text typed into the terminal: with autoRun the command ends in exactly one Enter, without it the shell stays idle. */
export function formatSnippetInput(snippet: Pick<CommandSnippet, 'command' | 'autoRun'>): string {
  const command = snippet.command.replace(/(?:\r\n|\n)+$/, '');
  return snippet.autoRun ? `${command}\n` : command;
}

export interface SnippetDraft {
  name: string;
  command: string;
  tags: string;
  autoRun: boolean;
}

export type NormalizedSnippetDraft =
  | { ok: true; value: { name: string; command: string; tags: string[]; autoRun: boolean } }
  | { ok: false; reason: string };

/** Trim and validate a palette form draft; tags come in comma-separated and lose empties and duplicates. */
export function normalizeSnippetDraft(draft: SnippetDraft): NormalizedSnippetDraft {
  const name = draft.name.trim();
  if (name === '') return { ok: false, reason: '스니펫 이름을 입력해 주세요.' };
  const command = draft.command.trim();
  if (command === '') return { ok: false, reason: '명령어를 입력해 주세요.' };
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of draft.tags.split(',')) {
    const value = tag.trim();
    if (value === '' || seen.has(value)) continue;
    seen.add(value);
    tags.push(value);
  }
  return { ok: true, value: { name, command, tags, autoRun: draft.autoRun } };
}
