import { describe, expect, it } from 'vitest';
import { resolveTheme, terminalTheme } from '../theme.js';

describe('theme', () => {
  it('follows the Workbench choice, and the device for system', () => {
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
  });
  it('keeps the terminal black regardless of the app theme', () => {
    expect(terminalTheme().background).toBe('#111113');
    expect(terminalTheme().foreground).toBe('#ececee');
  });
});
