import { describe, expect, it } from 'vitest';
import { MAX_INLINE_EDIT_BYTES, canOpenInEditor, isLikelyBinary } from '../sftp-editor.js';
import { contextMenuItems } from '../sftp-context-menu.js';

describe('isLikelyBinary', () => {
  const bytes = (values: number[]): Uint8Array => new Uint8Array(values);
  it('accepts UTF-8 text, including Korean', () => {
    expect(isLikelyBinary(bytes([0x68, 0x69]))).toBe(false);
    expect(isLikelyBinary(new TextEncoder().encode('안녕하세요\nworld'))).toBe(false);
  });
  it('rejects data containing a NUL byte in the first 8 KiB', () => {
    expect(isLikelyBinary(bytes([0x68, 0x00, 0x69]))).toBe(true);
    expect(isLikelyBinary(bytes([0x68, 0x69, 0x0a]))).toBe(false);
  });
  it('ignores NUL bytes after the first 8 KiB', () => {
    const far = new Uint8Array(8192 + 1);
    far.fill(0x41, 0, 8192);
    far[8192] = 0;
    expect(isLikelyBinary(far)).toBe(false);
  });
});

describe('canOpenInEditor', () => {
  it('rejects directories', () => {
    expect(canOpenInEditor({ name: 'd', type: 'directory' })).toEqual({ ok: false, reason: '폴더는 편집기로 열 수 없습니다.' });
  });
  it('rejects files larger than the inline edit limit', () => {
    expect(canOpenInEditor({ name: 'big', type: 'file', size: MAX_INLINE_EDIT_BYTES + 1 })).toEqual({ ok: false, reason: '512 KB 이하의 텍스트 파일만 바로 편집할 수 있습니다.' });
  });
  it('allows files up to the inline edit limit, and files without a size', () => {
    expect(canOpenInEditor({ name: 'ok', type: 'file', size: MAX_INLINE_EDIT_BYTES })).toEqual({ ok: true });
    expect(canOpenInEditor({ name: 'no-size', type: 'file' })).toEqual({ ok: true });
  });
});

describe('contextMenuItems edit action', () => {
  const ids = (state: Parameters<typeof contextMenuItems>[0]) => contextMenuItems(state).map((item) => item.id);
  it('offers edit for a single file, right after download', () => {
    const list = ids({ entry: { name: 'f', type: 'file' }, selectionCount: 1, dual: false });
    expect(list).toContain('edit');
    expect(list.indexOf('edit')).toBe(list.indexOf('download') + 1);
  });
  it('offers no edit for directories or multi-selections', () => {
    expect(ids({ entry: { name: 'd', type: 'directory' }, selectionCount: 1, dual: false })).not.toContain('edit');
    expect(ids({ entry: { name: 'f', type: 'file' }, selectionCount: 3, dual: false })).not.toContain('edit');
  });
  it('still ends with delete', () => {
    expect(ids({ entry: { name: 'f', type: 'file' }, selectionCount: 1, dual: true }).at(-1)).toBe('delete');
  });
});
