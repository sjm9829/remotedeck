import { describe, expect, it } from 'vitest';
import { expandTildePath, homePathCandidates } from '../sftp-path.js';

describe('homePathCandidates', () => {
  it('returns the root-only guess for root', () => {
    expect(homePathCandidates('root')).toEqual(['root']);
  });

  it('guesses the Linux home first and the macOS home second', () => {
    expect(homePathCandidates('sjm9829')).toEqual(['home/sjm9829', 'Users/sjm9829']);
  });

  it('returns nothing for empty or dangerous usernames', () => {
    expect(homePathCandidates('')).toEqual([]);
    expect(homePathCandidates('   ')).toEqual([]);
    expect(homePathCandidates('../a')).toEqual([]);
    expect(homePathCandidates('a/b')).toEqual([]);
    expect(homePathCandidates('a..b')).toEqual([]);
  });
});

describe('expandTildePath', () => {
  it('expands ~ and ~/sub against the home path', () => {
    expect(expandTildePath('~', 'home/sjm9829')).toBe('home/sjm9829');
    expect(expandTildePath('~/workspace', 'home/sjm9829')).toBe('home/sjm9829/workspace');
  });

  it('stays at the root when there is no home path to expand against', () => {
    expect(expandTildePath('~', '')).toBe('');
  });

  it('leaves ordinary paths untouched', () => {
    expect(expandTildePath('/etc', 'home/sjm9829')).toBe('/etc');
  });
});
