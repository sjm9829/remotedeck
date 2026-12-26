import { describe, expect, it } from 'vitest';
import {
  addWorkspaceTab,
  closeOtherWorkspaceTabs,
  createWorkspaceTabsState,
  renameWorkspaceTab,
  tabIndexFromShortcut,
  type WorkspaceTabsState,
} from '../workspace-tabs.js';

function twoTabState(): WorkspaceTabsState {
  const base = addWorkspaceTab(createWorkspaceTabsState(), { id: 'tab-a', hostId: 'h1', label: 'first' });
  return addWorkspaceTab(base, { id: 'tab-b', hostId: 'h2', label: 'second' });
}

describe('renameWorkspaceTab', () => {
  it('renames the label of one tab and keeps the rest', () => {
    const renamed = renameWorkspaceTab(twoTabState(), 'tab-a', 'prod shell');
    expect(renamed.tabs[0].label).toBe('prod shell');
    expect(renamed.tabs[1].label).toBe('second');
    expect(renamed.activeTabId).toBe('tab-b');
  });

  it('trims surrounding whitespace from the new label', () => {
    const renamed = renameWorkspaceTab(twoTabState(), 'tab-a', '  trimmed  ');
    expect(renamed.tabs[0].label).toBe('trimmed');
  });

  it('returns the same state for empty, unchanged, or unknown names', () => {
    const state = twoTabState();
    expect(renameWorkspaceTab(state, 'tab-a', '   ')).toBe(state);
    expect(renameWorkspaceTab(state, 'tab-a', 'first')).toBe(state);
    expect(renameWorkspaceTab(state, 'nope', 'other')).toBe(state);
  });
});

describe('closeOtherWorkspaceTabs', () => {
  it('keeps only the requested tab and makes it active', () => {
    const closed = closeOtherWorkspaceTabs(twoTabState(), 'tab-b');
    expect(closed.tabs).toHaveLength(1);
    expect(closed.tabs[0].id).toBe('tab-b');
    expect(closed.activeTabId).toBe('tab-b');
  });

  it('returns the same state when only one tab exists or the id is unknown', () => {
    const single = addWorkspaceTab(createWorkspaceTabsState(), { id: 'tab-a', hostId: 'h1', label: 'only' });
    expect(closeOtherWorkspaceTabs(single, 'tab-a')).toBe(single);
    const state = twoTabState();
    expect(closeOtherWorkspaceTabs(state, 'nope')).toBe(state);
  });
});

describe('tabIndexFromShortcut', () => {
  const key = (over: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; key: string }>) => ({
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: '', ...over,
  });

  it('maps Alt+1..8 to tab positions within range', () => {
    expect(tabIndexFromShortcut(key({ altKey: true, key: '1' }), 5)).toBe(0);
    expect(tabIndexFromShortcut(key({ altKey: true, key: '3' }), 5)).toBe(2);
    expect(tabIndexFromShortcut(key({ altKey: true, key: '8' }), 9)).toBe(7);
  });

  it('sends Alt+9 to the last tab and rejects out-of-range digits', () => {
    expect(tabIndexFromShortcut(key({ altKey: true, key: '9' }), 5)).toBe(4);
    expect(tabIndexFromShortcut(key({ altKey: true, key: '9' }), 9)).toBe(8);
    expect(tabIndexFromShortcut(key({ altKey: true, key: '4' }), 3)).toBeNull();
  });

  it('ignores extra modifiers and keys other than digits', () => {
    expect(tabIndexFromShortcut(key({ altKey: true, ctrlKey: true, key: '2' }), 5)).toBeNull();
    expect(tabIndexFromShortcut(key({ altKey: true, metaKey: true, key: '2' }), 5)).toBeNull();
    expect(tabIndexFromShortcut(key({ altKey: true, shiftKey: true, key: '2' }), 5)).toBeNull();
    expect(tabIndexFromShortcut(key({ key: '2' }), 5)).toBeNull();
    expect(tabIndexFromShortcut(key({ altKey: true, key: 'q' }), 5)).toBeNull();
  });

  it('returns null when there are no tabs', () => {
    expect(tabIndexFromShortcut(key({ altKey: true, key: '1' }), 0)).toBeNull();
  });
});
