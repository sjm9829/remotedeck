// Pure helpers for the inline SFTP text editor (DOM-free, unit-testable).

/** Largest file the editor opens at once; anything bigger must be downloaded. */
export const MAX_INLINE_EDIT_BYTES = 512 * 1024;

/** NUL bytes in the first 8 KiB are a strong sign the file is not text. */
export function isLikelyBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  for (let i = 0; i < head.length; i++) {
    if (head[i] === 0) return true;
  }
  return false;
}

/** Gate before opening the editor: size/type rules the caller can surface as a message. */
export function canOpenInEditor(entry: { name: string; type: string; size?: number }): { ok: true } | { ok: false; reason: string } {
  if (entry.type === 'directory') return { ok: false, reason: '폴더는 편집기로 열 수 없습니다.' };
  if (entry.size !== undefined && entry.size > MAX_INLINE_EDIT_BYTES) return { ok: false, reason: '512 KB 이하의 텍스트 파일만 바로 편집할 수 있습니다.' };
  return { ok: true };
}
