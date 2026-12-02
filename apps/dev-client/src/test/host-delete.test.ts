// Host-deletion UI helpers: confirmation copy and failure copy.

import { describe, it, expect } from 'vitest';
import { hostDeleteFailure, hostDeleteNote } from '../host-delete.js';
import { addWorkspaceTab, createWorkspaceTabsState, removeHostTabs } from '../workspace-tabs.js';

describe('hostDeleteNote', () => {
  it('names the tabs that will be closed', () => {
    expect(hostDeleteNote(3)).toContain('열린 탭 3개');
  });

  it('says the stored session history is removed and the credential is kept', () => {
    const note = hostDeleteNote(0);
    expect(note).toContain('세션 기록도 함께 삭제');
    expect(note).toContain('자격 증명은 삭제되지 않습니다');
  });
});

describe('hostDeleteFailure', () => {
  it('keeps the server status in the message', () => {
    expect(hostDeleteFailure(new Error('409 {"error":{"code":"conflict"}}'))).toContain('409');
    expect(hostDeleteFailure(new Error('409 x'))).toContain('호스트를 삭제하지 못했습니다');
  });
});

describe('removeHostTabs', () => {
  it('closes every tab of the deleted host and keeps other hosts', () => {
    let state = createWorkspaceTabsState();
    state = addWorkspaceTab(state, { id: 'workspace-1', hostId: 'h1', label: 'A · 1' });
    state = addWorkspaceTab(state, { id: 'workspace-2', hostId: 'h2', label: 'B · 1' });
    state = addWorkspaceTab(state, { id: 'workspace-3', hostId: 'h1', label: 'A · 2' });
    const next = removeHostTabs(state, 'h1');
    expect(next.tabs.map((tab) => tab.id)).toEqual(['workspace-2']);
    expect(next.activeTabId).toBe('workspace-2');
  });
});
