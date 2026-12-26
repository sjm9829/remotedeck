/** Client-side mirror of the server contract: every operation path is relative to the SFTP session root. */
export function normalizeSftpPath(path: string): string {
  if (path === '' || path === '.' || path === '/') return '';
  if (path.startsWith('/')) throw new Error('SFTP path must be relative to the session root');
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) throw new Error('SFTP path escapes the session root');
      parts.pop();
    } else {
      for (let index = 0; index < part.length; index += 1) {
        const code = part.charCodeAt(index);
        if (code === 0 || code < 32 || code === 127) throw new Error('SFTP path contains a control character');
      }
      parts.push(part);
    }
  }
  return parts.join('/');
}

export function joinSftpPath(base: string, name: string): string {
  const normalizedBase = normalizeSftpPath(base);
  return normalizeSftpPath(normalizedBase ? `${normalizedBase}/${name}` : name);
}

export interface SftpBreadcrumb { label: string; path: string }

/** One clickable segment of the current SFTP path; the root is always `{ label: '/', path: '' }`. */
export function sftpBreadcrumbs(path: string): SftpBreadcrumb[] {
  const parts = path.split('/').filter((part) => part !== '' && part !== '.');
  const crumbs: SftpBreadcrumb[] = [{ label: '/', path: '' }];
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    crumbs.push({ label: part, path: current });
  }
  return crumbs;
}

/** Absolute POSIX path for a relative SFTP path ('' is the root '/'), single-quoted for the shell. */
export function shellQuotePath(sftpPath: string): string {
  const parts = sftpPath.split('/').filter((part) => part !== '' && part !== '.');
  const absolute = `/${parts.join('/')}`;
  return `'${absolute.replaceAll(`'`, `'\\''`)}'`;
}

/** `cd '<quoted absolute path>'` — typed into the SSH terminal to follow the file pane. */
export function cdCommandForSftpPath(sftpPath: string): string {
  return `cd ${shellQuotePath(sftpPath)}`;
}

export function parentSftpPath(path: string): string {
  const parts = normalizeSftpPath(path).split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

/** SFTP-root-relative guesses of the user's home directory; Linux first, macOS second, root is special. */
export function homePathCandidates(username: string): string[] {
  const user = username.trim();
  if (user === '' || user.includes('/') || user.includes('..')) return [];
  if (user === 'root') return ['root'];
  return [`home/${user}`, `Users/${user}`];
}

/** Expands `~` and `~/sub` against the cached home path; anything else passes through unchanged. */
export function expandTildePath(input: string, homePath: string): string {
  const trimmed = input.trim();
  if (trimmed === '~') return homePath;
  if (trimmed.startsWith('~/')) return homePath === '' ? '' : `${homePath}/${trimmed.slice(2)}`;
  return trimmed;
}
