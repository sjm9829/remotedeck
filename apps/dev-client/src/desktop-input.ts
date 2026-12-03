// Pure helpers for the desktop (RDP/VNC) pane: keysym encoding for the mobile
// keyboard bridge, display fitting, guac error wording, and session sizing.

/** X11 keysyms the pane sends explicitly (mobile keyboard, Ctrl+Alt+Del). */
export const KEYSYM = { CTRL_L: 0xffe3, ALT_L: 0xffe9, DELETE: 0xffff, BACKSPACE: 0xff08, ENTER: 0xff0d } as const;

/**
 * Convert text to Guacamole keysyms: printable ASCII is its own code point,
 * '\n' is Enter, everything else uses the Unicode plane (0x01000000 + code).
 */
export function textToKeysyms(text: string): number[] {
  const out: number[] = [];
  for (const char of text) {
    if (char === '\n') { out.push(KEYSYM.ENTER); continue; }
    const code = char.codePointAt(0) ?? 0;
    out.push(code >= 0x20 && code <= 0x7e ? code : 0x01000000 + code);
  }
  return out;
}

/** Scale the remote display into the box without ever upscaling. */
export function fitScale(displayW: number, displayH: number, boxW: number, boxH: number): number {
  if (displayW <= 0 || displayH <= 0 || boxW <= 0 || boxH <= 0) return 1;
  return Math.min(1, boxW / displayW, boxH / displayH);
}

/** Human-readable Korean wording for a guac/desktop failure. */
export function desktopErrorText(code: number, message?: string): string {
  if (code === 0x0203 || code === 0x0301 || code === 0x0303 || code === 0x0305) return '아이디 또는 비밀번호가 맞지 않습니다';
  if (code === 0x0207 || code === 0x0208) return '원격 PC에 연결할 수 없습니다. 주소·포트와 원격 데스크톱/화면 공유 설정을 확인하세요';
  if (code === 0x0200) return message ?? 'guacd에 연결할 수 없습니다';
  if (code === 0x0202) return '원격 PC 연결이 시간 안에 끝나지 않았습니다';
  return message || `원격 화면 오류 (${code})`;
}

/** Session size request from the current pane box (200px floor, 48-384 dpi). */
export function desktopRequestSize(boxW: number, boxH: number, dpr: number): { width: number; height: number; dpi: number } {
  return {
    width: Math.max(200, Math.round(boxW)),
    height: Math.max(200, Math.round(boxH)),
    dpi: Math.min(384, Math.max(48, Math.round(96 * dpr))),
  };
}
