import { describe, it, expect } from 'vitest';
import { KEYSYM, desktopErrorText, desktopRequestSize, fitScale, textToKeysyms } from '../desktop-input.js';

describe('textToKeysyms', () => {
  it('maps printable ASCII to its own code point', () => {
    expect(textToKeysyms('Aa 9~')).toEqual([65, 97, 0x20, 57, 126]);
  });

  it('maps Hangul to the Unicode plane', () => {
    expect(textToKeysyms('가')).toEqual([0x01000000 + 0xac00]);
  });

  it('maps an emoji (surrogate pair) to one keysym', () => {
    expect(textToKeysyms('😀')).toEqual([0x01000000 + 0x1f600]);
  });

  it('maps newline to Enter', () => {
    expect(textToKeysyms('a\nb')).toEqual([97, KEYSYM.ENTER, 98]);
  });

  it('returns an empty array for empty text', () => {
    expect(textToKeysyms('')).toEqual([]);
  });
});

describe('fitScale', () => {
  it('fits a large display into a smaller box', () => {
    expect(fitScale(1920, 1080, 960, 1080)).toBe(0.5);
  });

  it('never upscales', () => {
    expect(fitScale(100, 100, 500, 500)).toBe(1);
  });

  it('uses the tighter axis', () => {
    expect(fitScale(1000, 1000, 500, 800)).toBe(0.5);
  });

  it('returns 1 for zero sizes', () => {
    expect(fitScale(0, 100, 100, 100)).toBe(1);
    expect(fitScale(100, 100, 0, 100)).toBe(1);
  });
});

describe('desktopErrorText', () => {
  it('maps auth failures (0x0203, 0x0301, 0x0303, 0x0305)', () => {
    for (const code of [0x0203, 0x0301, 0x0303, 0x0305]) {
      expect(desktopErrorText(code, '원문')).toBe('아이디 또는 비밀번호가 맞지 않습니다');
    }
  });

  it('maps unreachable remote (0x0207, 0x0208)', () => {
    for (const code of [0x0207, 0x0208]) {
      expect(desktopErrorText(code)).toBe('원격 PC에 연결할 수 없습니다. 주소·포트와 원격 데스크톱/화면 공유 설정을 확인하세요');
    }
  });

  it('maps guacd unreachable (0x0200) with optional detail', () => {
    expect(desktopErrorText(0x0200)).toBe('guacd에 연결할 수 없습니다');
    expect(desktopErrorText(0x0200, '포트 점검 필요')).toBe('포트 점검 필요');
  });

  it('maps upstream timeout (0x0202)', () => {
    expect(desktopErrorText(0x0202)).toBe('원격 PC 연결이 시간 안에 끝나지 않았습니다');
  });

  it('falls back to the message or a generic line', () => {
    expect(desktopErrorText(999, '기타')).toBe('기타');
    expect(desktopErrorText(999)).toBe('원격 화면 오류 (999)');
  });
});

describe('desktopRequestSize', () => {
  it('rounds the pane box and scales dpi by devicePixelRatio', () => {
    expect(desktopRequestSize(1023.6, 767.4, 2)).toEqual({ width: 1024, height: 767, dpi: 192 });
  });

  it('floors the pane at 200px', () => {
    expect(desktopRequestSize(0, 0, 1)).toEqual({ width: 200, height: 200, dpi: 96 });
  });

  it('clamps dpi to 48-384', () => {
    expect(desktopRequestSize(800, 600, 5).dpi).toBe(384);
    expect(desktopRequestSize(800, 600, 0.2).dpi).toBe(48);
  });
});
