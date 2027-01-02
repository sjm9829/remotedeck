import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { Credential, Host, SshSession } from '@remotedeck/types';
import { resolveConfig } from './config.js';
import { activateMostRecentHostTab, activateWorkspaceTab, addWorkspaceTab, closeOtherWorkspaceTabs, closeWorkspaceTab, createWorkspaceTabsState, removeHostTabs, renameWorkspaceTab, setWorkspaceTabSession, tabIndexFromShortcut, type WorkspaceTabsState } from './workspace-tabs.js';
import { collapsedFolderNames, expandFolderCollapse, folderNames, folderOf, groupHosts, initialFolderCollapse, isFolderCollapsed, normalizeFolderName, renameFolderTag, setFolderTag, toggleFolderCollapse, visibleTags, type FolderCollapse } from './host-folders.js';
import { hasArchivedTag, hostLiveStates, needsCloseConfirm, setArchivedTag, sortHosts } from './host-order.js';
import { loadRecent, saveRecent, touchRecent, welcomeRecentHosts, type RecentMap } from './host-recent.js';
import { hostConnectionHistory, mergeRecentWithHistory, relativeTimeKo, resumableSessions, type ResumableSession } from './session-history.js';
import { clampSidebarWidth, defaultFontSize, loadCollapsedFolders, loadFontSize, loadSidebarHidden, loadSidebarWidth, resizeSidebarWithKey, saveCollapsedFolders, saveFontSize, saveSidebarHidden, saveSidebarWidth, SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, stepFontSize } from './terminal-prefs.js';
import { layoutForWidth, type RemoteDeckLayout } from './responsive-layout.js';
import { buildCredentialRequest, emptyCredentialDraft, type NewCredentialDraft } from './credential-draft.js';
import { describeError } from './error-text.js';
import { persistHost } from './host-save.js';
import { hostDeleteFailure, hostDeleteNote } from './host-delete.js';
import { HostProtocolIcon, IconBolt, IconChevronRight, IconClose, IconEdit, IconFolder, IconMenu, IconPlus, IconSearch, IconTerminal, IconWarning } from './icons.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { Select } from './vendor/jmlab-ui/react/Field.js';
import { hostLedLabel, hostLedStatus, needsHostKeyWarning } from './host-status.js';
import { isQuickConnectShortcut, prefersCommandKey, quickConnectKeyHint } from './quick-connect.js';
import { QuickConnect } from './QuickConnect.js';
import { ResumeSessions } from './ResumeSessions.js';
import { saveTabState, loadTabState, type PersistedTabState } from './session-persistence.js';
import { clearPaneState } from './pane-persistence.js';
import { attachInput, findAttachHost, findHostByAddress, openHostFromSearch, parseAttachRequest, parseOpenHostRequest, REMOTEDECK_READY_TYPE, type AttachRequest } from './workbench-attach.js';
import { Dialog, trapTabWithin, useDialogFocus } from './Dialog.js';
import { WorkspacePane } from './WorkspacePane.js';
import { DesktopPane } from './DesktopPane.js';
import { desktopOptions, hostDraft, portAfterProtocolSwitch, PROTOCOL_DEFAULT_PORTS, type HostDraft } from './host-draft.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

const DEV_DIRECT = import.meta.env.VITE_REMOTEDECK_MODE === 'direct';
export function isArchivedHost(host: Pick<Host, 'tags'>): boolean {
  return host.tags.some((tag) => tag.toLocaleLowerCase() === 'archived');
}

const DEFAULT_PORTS: Record<Host['protocol'], number> = { ssh: 22, rdp: 3389, vnc: 5900 };

/** Sidebar-grade host address: the well-known port is noise, so "user@host" —
 *  the port rides along only when it differs from the protocol's default. */
export function formatHostEndpoint(host: Pick<Host, 'username' | 'hostname' | 'port' | 'protocol'>): string {
  return host.port === DEFAULT_PORTS[host.protocol] ? `${host.username}@${host.hostname}` : `${host.username}@${host.hostname}:${host.port}`;
}

export function archiveToggleLabel(count: number, shown: boolean): string {
  return `보관됨 ${count}개 ${shown ? '숨기기' : '표시'}`;
}

/** Host-count line at the top of the host list. It follows the archived
 *  visibility toggle: while archived hosts are hidden the count covers only the
 *  hosts the list actually shows, and while they are shown it covers all of
 *  them. The archived share is named so the number is never read as the total. */
export function hostCountLabel(total: number, archived: number, showArchived: boolean): string {
  if (total === 0) return '저장된 호스트가 없습니다.';
  if (archived === 0) return `${total}개 호스트`;
  const shown = showArchived ? total : total - archived;
  return `${shown}개 호스트 · 보관됨 ${archived}개 ${showArchived ? '표시 중' : '숨김'}`;
}

export type CatalogState = 'loading' | 'ready' | 'error';

export type WelcomePanel = { title: string; body?: string; action?: string };

/** Workspace welcome copy. The `add first host` call to action belongs only to a
 *  genuinely empty catalog; a loaded catalog names the saved hosts it already
 *  offers so a returning user is never asked to add their first host again. */
export function welcomePanel(state: CatalogState, hostCount: number): WelcomePanel {
  if (state === 'loading') return { title: '호스트 목록을 불러오는 중입니다', body: '잠시만 기다려 주세요.' };
  if (state === 'error') return { title: '호스트 목록을 불러오지 못했습니다', body: '네트워크나 로그인 상태를 확인한 뒤 다시 시도해 주세요.' };
  if (hostCount === 0) return { title: '원격 서버를 한 화면에서 관리하세요', body: '호스트를 추가하면 SSH 터미널과 SFTP 파일 창을 한 번에 열 수 있습니다.', action: '첫 호스트 추가' };
  return { title: `${hostCount}개의 호스트가 준비되어 있습니다`, action: '호스트 추가' };
}

export function filterHosts(hosts: readonly Host[], query: string, includeArchived = false): Host[] {
  const needle = query.trim().toLocaleLowerCase();
  return hosts.filter((host) => (includeArchived || !isArchivedHost(host)) && (!needle || [host.name, host.hostname, host.username, host.tags.join(' ')].some((value) => value.toLocaleLowerCase().includes(needle))));
}

function errorInAdvancedFields(message: string): boolean {
  return /포트|폴더|태그|자격 증명|개인 키|비밀/.test(message);
}

export function HostModal({ host, credentials, folders, busy, error, onCancel, onSave, onDelete }: { host: Host | null; credentials: readonly Credential[]; folders: readonly string[]; busy: boolean; error: string; onCancel: () => void; onSave: (draft: HostDraft, credential: NewCredentialDraft, clearSecret: () => void) => Promise<void>; onDelete: () => void }) {
  const [draft, setDraft] = useState(() => hostDraft(host));
  const [newCredential, setNewCredential] = useState(emptyCredentialDraft);
  const [advancedOpen, setAdvancedOpen] = useState(() => {
    const initial = hostDraft(host);
    if (errorInAdvancedFields(error)) return true;
    if (!host) return false;
    return initial.port !== String(PROTOCOL_DEFAULT_PORTS[initial.protocol]) || initial.folder.trim() !== '' || initial.tags.trim() !== '';
  });
  useEffect(() => { if (errorInAdvancedFields(error)) setAdvancedOpen(true); }, [error]);
  const titleId = useId();
  const dialogRef = useDialogFocus(onCancel);
  const field = (key: keyof HostDraft) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const changeProtocol = (protocol: HostDraft['protocol']) => {
    setDraft((current) => ({ ...current, protocol, port: portAfterProtocolSwitch(current.port, protocol) }));
    // Desktop logins are password-only in this client: pin the new credential type.
    if (protocol !== 'ssh') setNewCredential((current) => current.type === 'password' ? current : { ...current, type: 'password', secret: '' });
  };
  const credentialField = (key: keyof NewCredentialDraft) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setNewCredential((current) => ({ ...current, [key]: event.target.value }));
  const isDesktop = draft.protocol !== 'ssh';
  const submit = (event: FormEvent) => { event.preventDefault(); void onSave(draft, newCredential, () => setNewCredential((current) => ({ ...current, secret: '' }))); };
  return <div ref={dialogRef} className="rd-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
    <form className="rd-modal-box rd-host-form" data-advanced={advancedOpen ? 'true' : 'false'} onSubmit={submit}>
      <div className="rd-modal-title" id={titleId}>{host ? '호스트 편집' : '새 호스트'}</div>
      <div className="rd-form-grid">
        <label>연결 방식<Select aria-label="연결 방식" value={draft.protocol} onChange={(event) => changeProtocol(event.target.value as HostDraft['protocol'])}><option value="ssh">SSH</option><option value="rdp">RDP (Windows)</option><option value="vnc">VNC (Mac·Linux)</option></Select></label>
        <label>이름<input aria-label="호스트 이름" value={draft.name} onChange={field('name')} required /></label>
        <label>주소<input aria-label="호스트 주소" value={draft.hostname} onChange={field('hostname')} required autoCapitalize="none" /></label>
        <label className="rd-field-advanced">포트<input aria-label="SSH 포트" value={draft.port} onChange={field('port')} required inputMode="numeric" type="number" min="1" max="65535" /></label>
        <label>사용자 이름<input aria-label="사용자 이름" value={draft.username} onChange={field('username')} required autoCapitalize="none" /></label>
        <label className="span-2">자격 증명<Select aria-label="자격 증명" value={draft.credentialId} disabled={newCredential.enabled} onChange={field('credentialId')}><option value="">지정 안 함</option>{credentials.map((credential) => <option value={credential.id} key={credential.id}>{credential.name} · {credential.type}</option>)}</Select></label>
        <label className="span-2 rd-field-advanced">폴더<input aria-label="호스트 폴더" list="rd-folder-options" value={draft.folder} onChange={field('folder')} placeholder="없음 (새 이름을 입력하면 폴더가 만들어집니다)" maxLength={40} autoComplete="off" /><datalist id="rd-folder-options">{folders.map((name) => <option value={name} key={name} />)}</datalist></label>
        <label className="span-2 rd-field-advanced">태그<input aria-label="호스트 태그" value={draft.tags} onChange={field('tags')} placeholder="예: homelab, storage" /></label>
        {draft.protocol === 'rdp' && <label className="rd-field-advanced">도메인<input aria-label="도메인" value={draft.domain} onChange={field('domain')} autoCapitalize="none" /></label>}
        {draft.protocol === 'rdp' && <label className="rd-field-advanced">보안 방식<Select aria-label="보안 방식" value={draft.security} onChange={(event) => setDraft((current) => ({ ...current, security: event.target.value as HostDraft['security'] }))}><option value="any">자동</option><option value="nla">NLA</option><option value="tls">TLS</option><option value="rdp">RDP</option></Select></label>}
        {draft.protocol === 'rdp' && <label className="rd-archive-check span-2 rd-field-advanced"><input type="checkbox" checked={draft.ignoreCert} onChange={(event) => setDraft((current) => ({ ...current, ignoreCert: event.target.checked }))} />인증서 검증 안 함</label>}
        {draft.protocol === 'rdp' && draft.ignoreCert && <p className="rd-form-note span-2 rd-field-advanced">인증서 검증을 건너뜁니다. 사내망 전용으로만 쓰세요.</p>}
        {isDesktop && <label className="rd-archive-check span-2 rd-field-advanced"><input type="checkbox" checked={draft.clipboard} onChange={(event) => setDraft((current) => ({ ...current, clipboard: event.target.checked }))} />클립보드 허용</label>}
        {draft.protocol === 'rdp' && <p className="rd-form-note span-2 rd-field-advanced">Windows Pro 이상에서 원격 데스크톱을 켜야 합니다(Home 불가).</p>}
        {draft.protocol === 'vnc' && <p className="rd-form-note span-2 rd-field-advanced">Mac은 시스템 설정 &gt; 일반 &gt; 공유 &gt; 화면 공유를 켜고 Mac 로그인 계정으로 접속합니다.</p>}
        {host && <label className="rd-archive-check span-2 rd-field-advanced"><input type="checkbox" checked={hasArchivedTag(draft.tags)} onChange={(event) => setDraft((current) => ({ ...current, tags: setArchivedTag(current.tags, event.target.checked) }))} />보관 — 목록에서 숨깁니다 ("보관됨 표시"로 다시 볼 수 있음)</label>}
      </div>
      <Button variant="ghost" type="button" className="rd-host-advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}>추가 설정</Button>
      <label className="rd-new-credential-toggle rd-field-advanced"><input type="checkbox" checked={newCredential.enabled} onChange={(event) => setNewCredential((current) => ({ ...current, enabled: event.target.checked, secret: '' }))} />새 자격 증명을 만들어 이 호스트에 연결</label>
      {newCredential.enabled && <fieldset className="rd-credential-fields rd-field-advanced"><legend>새 자격 증명</legend>
        <label>이름<input aria-label="새 자격 증명 이름" value={newCredential.name} onChange={credentialField('name')} required /></label>
        <label>방식<Select aria-label="새 자격 증명 방식" value={isDesktop ? 'password' : newCredential.type} disabled={isDesktop} onChange={(event) => setNewCredential((current) => ({ ...current, type: event.target.value as NewCredentialDraft['type'], secret: '' }))}>{isDesktop ? <option value="password">Password</option> : <><option value="password">Password</option><option value="key">Private key</option><option value="agent">Agent</option></>}</Select></label>
        {newCredential.type === 'password' && <label className="span-2">비밀번호<input aria-label="새 자격 증명 비밀번호" type="password" value={newCredential.secret} onChange={credentialField('secret')} autoComplete="new-password" required /></label>}
        {newCredential.type === 'key' && <label className="span-2">개인 키<textarea aria-label="새 자격 증명 개인 키" value={newCredential.secret} onChange={(event) => setNewCredential((current) => ({ ...current, secret: event.target.value }))} autoComplete="off" required spellCheck={false} /></label>}
        {newCredential.type === 'agent' && <p className="rd-form-note span-2">Agent 자격정보는 저장할 수 있지만 현재 SSH 연결 transport에서는 사용할 수 없습니다.</p>}
      </fieldset>}
      <p className="rd-form-note rd-field-advanced">비밀 값은 전송 직후 입력 상태에서 지우며 목록·오류에 다시 표시하지 않습니다.</p>
      {error && <p className="rd-inline-error" role="alert">{error}</p>}
      <div className="rd-modal-actions">{host && <Button variant="danger" className="rd-modal-delete" type="button" onClick={onDelete} disabled={busy}>삭제</Button>}<Button variant="secondary" type="button" onClick={onCancel} disabled={busy}>취소</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</Button></div>
    </form>
  </div>;
}

export type { SshUiState } from './terminal-overlay.js';
export { WorkspacePane, reconnectLabel } from './WorkspacePane.js';

/** Rebuild tab state from sessionStorage. Returns the restored layout and a
 *  counter offset so newly opened tabs get ids that do not collide with the
 *  restored ones (ids are `workspace-<n>`). */
export function restorePersistedTabs(): { state: WorkspaceTabsState; counter: number } {
  const saved = loadTabState();
  if (!saved || saved.tabs.length === 0) return { state: createWorkspaceTabsState(), counter: 0 };
  const tabs = saved.tabs.map((t) => ({ id: t.id, hostId: t.hostId, label: t.label, sessionId: t.sessionId ?? null, sftpSessionId: null }));
  let maxN = 0;
  for (const tab of saved.tabs) {
    const match = /^workspace-(\d+)$/.exec(tab.id);
    if (match) maxN = Math.max(maxN, Number(match[1]));
  }
  const activeTabId = saved.activeTabId && tabs.some((tab) => tab.id === saved.activeTabId) ? saved.activeTabId : (tabs[0]?.id ?? null);
  return { state: { tabs, activeTabId }, counter: maxN };
}

export function App() {
  const config = resolveConfig();
  const rootRef = useRef<HTMLDivElement | null>(null); const [layout, setLayout] = useState<RemoteDeckLayout>('desktop'); const [rootWidth, setRootWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 0));
  const [apiBase, setApiBase] = useState('http://localhost:4100'); const [token, setToken] = useState('');
  const client = useMemo(() => config.mode === 'same-origin' ? new RemoteDeckClient({ baseUrl: config.baseUrl, mode: 'same-origin' }) : token ? new RemoteDeckClient({ baseUrl: apiBase, token, mode: 'direct' }) : null, [apiBase, config.baseUrl, config.mode, token]);
  const [hosts, setHosts] = useState<Host[]>([]); const [credentials, setCredentials] = useState<Credential[]>([]); const [query, setQuery] = useState(''); const [showArchived, setShowArchived] = useState(false); const [catalogNotice, setCatalogNotice] = useState<string | null>(null); const [catalogState, setCatalogState] = useState<CatalogState>('loading');
  // Compute the initial tab layout once. When Workbench navigation reloads the
  // page, sessionStorage restores the same tabs so their panes re-mount and
  // auto-reconnect; fresh counters avoid id collisions with restored tabs.
  const initialTabs = useMemo(() => restorePersistedTabs(), []);
  const [tabs, setTabs] = useState(initialTabs.state);
  const tabCounter = useRef(initialTabs.counter); const hostOrdinals = useRef(new Map<string, number>()); const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [tabStatus, setTabStatus] = useState<Record<string, 'idle' | 'connecting' | 'connected' | 'error'>>({});
  const reportTabStatus = useCallback((tabId: string, status: 'idle' | 'connecting' | 'connected' | 'error') => {
    setTabStatus((current) => current[tabId] === status ? current : { ...current, [tabId]: status });
  }, []);
  const [fontSize, setFontSize] = useState(() => loadFontSize() ?? defaultFontSize(typeof window !== 'undefined' && window.innerWidth < 600 ? 'mobile' : 'desktop'));
  const stepFont = useCallback((delta: number) => { setFontSize((current) => { const next = stepFontSize(current, delta); saveFontSize(next); return next; }); }, []);
  const [recent, setRecent] = useState<RecentMap>(() => loadRecent());
  const [sidebarHidden, setSidebarHidden] = useState(() => loadSidebarHidden());
  const [sidebarWidth, setSidebarWidthState] = useState(() => loadSidebarWidth());
  const sidebarWidthRef = useRef(sidebarWidth);
  const applySidebarWidth = useCallback((next: number) => { sidebarWidthRef.current = next; setSidebarWidthState(next); }, []);
  const sidebarDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const [closeConfirm, setCloseConfirm] = useState<{ tabId: string; label: string } | null>(null);
  const [tabRename, setTabRename] = useState<{ tabId: string; value: string } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const [closeOthersConfirm, setCloseOthersConfirm] = useState<{ keepTabId: string; keepLabel: string; count: number } | null>(null);
  const [folderCollapse, setFolderCollapse] = useState<FolderCollapse>(() => initialFolderCollapse(loadCollapsedFolders()));
  const [dragHostId, setDragHostId] = useState<string | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [folderRename, setFolderRename] = useState<{ from: string; value: string } | null>(null);
  const reportSessionId = useCallback((tabId: string, sessionId: string | null) => { setTabs((current) => setWorkspaceTabSession(current, tabId, sessionId)); }, []);
  const [modalHost, setModalHost] = useState<Host | null | undefined>(undefined); const [modalBusy, setModalBusy] = useState(false); const [modalError, setModalError] = useState('');
  const [deleteHostTarget, setDeleteHostTarget] = useState<Host | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false); const drawerButtonRef = useRef<HTMLButtonElement | null>(null); const drawerRef = useRef<HTMLElement | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  // Server-side session list: powers the welcome "resume" section and the last-connection
  // line on the host cards. History is optional — on failure keep the previous snapshot.
  const [serverSessions, setServerSessions] = useState<SshSession[]>([]);
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);
  const [closeSessionTarget, setCloseSessionTarget] = useState<ResumableSession<Host> | null>(null);
  const refreshSessions = useCallback(async () => {
    if (!client) return;
    try { setServerSessions(await client.listSessions()); } catch { /* keep previous; history is optional */ }
  }, [client]);
  useEffect(() => { if (catalogState === 'ready') void refreshSessions(); }, [catalogState, refreshSessions]);
  useEffect(() => { if (tabs.tabs.length === 0) void refreshSessions(); }, [tabs.tabs.length, refreshSessions]);
  useEffect(() => { if (quickOpen) void refreshSessions(); }, [quickOpen, refreshSessions]);
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'visible') void refreshSessions(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refreshSessions]);
  const refreshCatalog = useCallback(async () => { if (!client) { setCatalogState('error'); setCatalogNotice('개발 연결 설정을 입력해 주세요.'); return; } setCatalogState('loading'); setCatalogNotice(null); try { const [nextHosts, nextCredentials] = await Promise.all([client.listHosts(), client.listCredentials()]); setHosts(nextHosts); setCredentials(nextCredentials); setCatalogState('ready'); } catch (error) { setCatalogState('error'); setCatalogNotice(`목록 오류 · ${describeError(error)}`); } }, [client]);
  useEffect(() => { void refreshCatalog(); }, [refreshCatalog]);
  // Host reachability (liveness): poll the KEX-only probe every 30s so the host
  // list shows whether each server is up even with no open session. Sequential
  // requests + server-side TTL cache keep the probe load tiny.
  const [hostReach, setHostReach] = useState<Record<string, { alive: boolean; code: string }>>({});
  useEffect(() => {
    if (!client || catalogState !== 'ready') return;
    let cancelled = false;
    const poll = async () => {
      for (const host of hosts) {
        if (cancelled) return;
        if (isArchivedHost(host)) continue;
        try {
          const result = await client.hostLiveness(host.id);
          if (!cancelled) setHostReach((current) => ({ ...current, [host.id]: { alive: result.alive, code: result.code } }));
        } catch {
          if (!cancelled) setHostReach((current) => ({ ...current, [host.id]: { alive: false, code: 'error' } }));
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [client, catalogState, hosts]);
  // Persist tab layout to sessionStorage so tab navigation in Workbench does not lose sessions.
  useEffect(() => {
    saveTabState({ tabs: tabs.tabs.map((t) => ({ id: t.id, hostId: t.hostId, label: t.label, ...(t.sessionId ? { sessionId: t.sessionId } : {}) })), activeTabId: tabs.activeTabId });
  }, [tabs]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => { setLayout(layoutForWidth(entry.contentRect.width)); setRootWidth(Math.round(entry.contentRect.width)); });
    observer.observe(root); return () => observer.disconnect();
  }, []);
  useEffect(() => { if (layout === 'desktop') setDrawerOpen(false); }, [layout]);
  // 2026-12-05: with the drawer covering the screen inside the Workbench, the
  // shell's page-switcher button would float over it — tell the shell to step
  // aside until the drawer closes (the contract FrameLab's queue dialog uses).
  // 2026-12-05 (2nd): the Quick Connect palette covers the screen the same way
  // (and its own ✕ sits in that corner), so it joins the signal.
  useEffect(() => {
    if (window.parent === window) return;
    window.parent.postMessage({ type: 'workbench:app-overlay', open: (drawerOpen && layout !== 'desktop') || quickOpen }, window.location.origin);
  }, [drawerOpen, layout, quickOpen]);
  useEffect(() => { if (drawerOpen) drawerRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true }); }, [drawerOpen]);
  // Ctrl+K / Cmd+K opens the Quick Connect palette. Inside an xterm the shell owns
  // Ctrl+K (kill-line), so there only Ctrl+Shift+K / Cmd+Shift+K works; when any
  // other dialog is open the palette stays shut.
  const quickHint = quickConnectKeyHint(prefersCommandKey(typeof navigator !== 'undefined' ? navigator.platform : undefined, typeof navigator !== 'undefined' ? navigator.userAgent : undefined));
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const inTerminal = event.target instanceof Element && event.target.closest('.xterm') !== null;
      if (!isQuickConnectShortcut(event, inTerminal)) return;
      if (document.querySelector('.rd-root [role="dialog"]')) return;
      // Capture phase + stopPropagation: xterm's own keydown handler must not also send the key to the shell.
      event.preventDefault();
      event.stopPropagation();
      setQuickOpen(true);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  // Tab opening core: one place for the ordinal/counter/recent bookkeeping so both
  // plain opens and session-resume opens behave identically.
  const openHostTab = (host: Host, opts?: { initialInput?: string; sessionId?: string }) => {
    setRecent((current) => { const next = touchRecent(current, host.id, Date.now()); saveRecent(next); return next; });
    setSelectedHostId(host.id);
    const ordinal = (hostOrdinals.current.get(host.id) ?? 0) + 1;
    hostOrdinals.current.set(host.id, ordinal);
    tabCounter.current += 1;
    setTabs((current) => addWorkspaceTab(current, { id: `workspace-${tabCounter.current}`, hostId: host.id, label: `${host.name} · ${ordinal}`, ...(opts?.initialInput ? { initialInput: opts.initialInput } : {}), ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}) }));
    setDrawerOpen(false);
    drawerButtonRef.current?.focus();
  };
  const openHost = (host: Host, initialInput?: string) => openHostTab(host, { initialInput });
  // Resume a detached/writer-free server session: the tab re-attaches and replays scrollback.
  const resumeSession = (item: ResumableSession<Host>) => openHostTab(item.host, { sessionId: item.session.id });
  // 2026-11-23: Workbench "터미널에서 이어가기" — the embedding Workbench (same origin)
  // asks for a tab on a saved host that attaches to its tmux session. Tell it we listen.
  const [pendingAttach, setPendingAttach] = useState<AttachRequest | null>(null);
  const [pendingAddress, setPendingAddress] = useState<string | null>(() => typeof window === 'undefined' ? null : openHostFromSearch(window.location?.search ?? ''));
  useEffect(() => { // one request: a reload must not open the tab again
    const url = new URL(window.location.href);
    if (!url.searchParams.has('host')) return;
    url.searchParams.delete('host');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => { const request = parseAttachRequest(event, window.location.origin); if (request) setPendingAttach(request); const address = parseOpenHostRequest(event, window.location.origin); if (address) setPendingAddress(address); };
    window.addEventListener('message', onMessage);
    if (window.parent !== window) window.parent.postMessage({ type: REMOTEDECK_READY_TYPE }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => {
    if (!pendingAttach || catalogState === 'loading') return;
    setPendingAttach(null);
    const host = catalogState === 'ready' ? findAttachHost(hosts, pendingAttach) : null;
    if (!host) { window.alert(`${pendingAttach.user}@${pendingAttach.hostname} 호스트가 RemoteDeck에 없어 tmux 세션 ${pendingAttach.session}에 붙지 못했습니다.`); return; }
    openHost(host, attachInput(pendingAttach));
    // openHost only reads refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAttach, catalogState, hosts]);
  // One tap opens the host: an existing tab is re-activated, otherwise a new one opens.
  // The + button opens an additional tab for the same host.
  const selectHost = (host: Host) => {
    if (tabs.tabs.some((tab) => tab.hostId === host.id)) {
      setSelectedHostId(host.id);
      setTabs((current) => activateMostRecentHostTab(current, host.id));
      setDrawerOpen(false); drawerButtonRef.current?.focus();
    } else openHost(host);
  };
  // 2026-12-25: Workbench Servers page "터미널" — same as picking the host from the list.
  useEffect(() => {
    if (!pendingAddress || catalogState === 'loading') return;
    setPendingAddress(null);
    if (catalogState !== 'ready') {
      const message = `호스트 목록을 불러오지 못해 ${pendingAddress} 터미널을 열지 못했습니다. 목록을 새로고침한 뒤 다시 시도하세요.`;
      setCatalogNotice(message); window.alert(message); return;
    }
    const recentIds = Object.keys(recent).sort((a, b) => recent[b] - recent[a]);
    const host = findHostByAddress(hosts, pendingAddress, recentIds);
    if (!host) {
      const message = `${pendingAddress} 호스트가 RemoteDeck에 없습니다. 호스트를 추가한 뒤 다시 여세요.`;
      setCatalogNotice(message); window.alert(message); return;
    }
    selectHost(host);
    // selectHost only reads the current tabs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAddress, catalogState, hosts]);
  const saveHost = async (draft: HostDraft, newCredential: NewCredentialDraft, clearSecret: () => void) => {
    if (!client) return;
    const port = Number(draft.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) { setModalError('포트는 1~65535 사이의 정수여야 합니다.'); return; }
    let credentialRequest;
    try { credentialRequest = buildCredentialRequest(newCredential); } catch (error) { setModalError((error as Error).message); return; }
    setModalBusy(true); setModalError('');
    const body = { name: draft.name.trim(), hostname: draft.hostname.trim(), port, user: draft.username.trim(), credentialId: draft.credentialId || null, tags: setFolderTag(draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean), draft.folder), protocol: draft.protocol, options: desktopOptions(draft) };
    try {
      if (credentialRequest) clearSecret();
      await persistHost(client, modalHost?.id ?? null, body, credentialRequest);
      setModalHost(undefined); await refreshCatalog();
    } catch {
      clearSecret();
      setModalError(credentialRequest ? '저장하지 못했습니다. 비밀 값은 지워졌습니다. 다시 입력해 주세요.' : '호스트를 저장하지 못했습니다. 입력 내용을 확인해 주세요.');
    } finally { clearSecret(); setModalBusy(false); }
  };
  // Delete a saved host: the server closes any live SSH/SFTP session first, then
  // removes the host and its session history. The local tabs for that host are
  // dropped afterwards, so no pane keeps pointing at a deleted host.
  const confirmDeleteHost = async () => {
    const target = deleteHostTarget;
    if (!target || !client) return;
    setDeleteHostTarget(null); setModalBusy(true); setModalError('');
    const hostTabs = tabs.tabs.filter((tab) => tab.hostId === target.id);
    try {
      await client.deleteHost(target.id, { closeSessions: true });
      setTabs((current) => removeHostTabs(current, target.id));
      for (const tab of hostTabs) clearPaneState(tab.id);
      setTabStatus((current) => { const next = { ...current }; for (const tab of hostTabs) delete next[tab.id]; return next; });
      setSelectedHostId((current) => current === target.id ? null : current);
      setHostReach((current) => { const next = { ...current }; delete next[target.id]; return next; });
      await refreshCatalog();
      setCatalogNotice(`"${target.name}" 호스트를 삭제했습니다`);
    } catch (error) {
      // Keep the form open with the failure so the operator can retry or cancel.
      setModalHost(target); setModalError(hostDeleteFailure(error));
    } finally { setModalBusy(false); }
  };
  // Close a resumable server session from the welcome screen (after the confirm dialog).
  const confirmCloseServerSession = async () => {
    const target = closeSessionTarget;
    if (!target || !client) { setCloseSessionTarget(null); return; }
    setCloseSessionTarget(null);
    setResumeBusyId(target.session.id);
    try {
      await client.closeSession(target.session.id);
      await refreshSessions();
    } catch (error) {
      setCatalogNotice(`세션 종료 실패 · ${describeError(error)}`);
    } finally {
      setResumeBusyId(null);
    }
  };
  const activateTab = (tabId: string) => setTabs((current) => activateWorkspaceTab(current, tabId));
  const tabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || tabs.tabs.length === 0) return;
    event.preventDefault();
    const targetIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.tabs.length) % tabs.tabs.length;
    const target = tabs.tabs[targetIndex]; activateTab(target.id);
    document.getElementById(`${target.id}-tab`)?.focus();
  };
  const closeTab = (tabId: string, index: number) => {
    const fallback = tabs.tabs[index + 1] ?? tabs.tabs[index - 1];
    setTabs((current) => closeWorkspaceTab(current, tabId));
    clearPaneState(tabId);
    setTabStatus((current) => { if (!(tabId in current)) return current; const next = { ...current }; delete next[tabId]; return next; });
    if (fallback) requestAnimationFrame(() => document.getElementById(`${fallback.id}-tab`)?.focus());
  };
  const requestCloseTab = (tabId: string) => {
    const tab = tabs.tabs.find((item) => item.id === tabId);
    if (!tab) return;
    if (needsCloseConfirm(tabStatus[tabId])) setCloseConfirm({ tabId, label: tab.label });
    else closeTab(tabId, tabs.tabs.indexOf(tab));
  };
  // Alt+1..8 jumps to a tab by position; Alt+9 always lands on the last one.
  // Capture phase keeps the digits out of xterm shells; dialogs suppress it.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (document.querySelector('.rd-root [role="dialog"]')) return;
      const index = tabIndexFromShortcut(event, tabs.tabs.length);
      if (index === null) return;
      event.preventDefault();
      event.stopPropagation();
      activateTab(tabs.tabs[index].id);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [tabs.tabs, activateTab]);
  // The tab context menu closes on any click, another right-click, or Escape.
  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onEscape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setTabMenu(null); };
    document.addEventListener('click', close);
    document.addEventListener('contextmenu', close);
    document.addEventListener('keydown', onEscape);
    return () => { document.removeEventListener('click', close); document.removeEventListener('contextmenu', close); document.removeEventListener('keydown', onEscape); };
  }, [tabMenu]);
  /** Close every tab except keepId: drop each pane's persisted state and status. */
  const closeOtherTabs = (keepId: string) => {
    const others = tabs.tabs.filter((tab) => tab.id !== keepId);
    for (const tab of others) clearPaneState(tab.id);
    setTabStatus((current) => { const next = { ...current }; for (const tab of others) delete next[tab.id]; return next; });
    setTabs((current) => closeOtherWorkspaceTabs(current, keepId));
  };
  const toggleSidebar = () => {
    if (layout === 'desktop') { const next = !sidebarHidden; setSidebarHidden(next); saveSidebarHidden(next); }
    else setDrawerOpen((value) => !value);
  };
  const startSidebarDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    sidebarDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: sidebarWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const dragSidebar = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sidebarDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applySidebarWidth(clampSidebarWidth(drag.startWidth + event.clientX - drag.startX));
  };
  const stopSidebarDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (sidebarDragRef.current?.pointerId !== event.pointerId) return;
    sidebarDragRef.current = null;
    saveSidebarWidth(sidebarWidthRef.current);
  };
  const resizeSidebarByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = resizeSidebarWithKey(sidebarWidth, event.key);
    if (next === sidebarWidth) return;
    event.preventDefault();
    applySidebarWidth(next);
    saveSidebarWidth(next);
  };
  const resetSidebarWidth = () => { applySidebarWidth(SIDEBAR_WIDTH_DEFAULT); saveSidebarWidth(SIDEBAR_WIDTH_DEFAULT); };
  /** The app name returns to the host list: the drawer on a phone, the sidebar
   *  on a desktop. Open terminal tabs stay connected. */
  const showHosts = () => {
    if (layout === 'desktop') { setSidebarHidden(false); saveSidebarHidden(false); }
    else setDrawerOpen(true);
  };
  const hostKeyNav = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.rd-host-open')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) return;
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  const toggleFolder = (name: string) => setFolderCollapse((current) => { const next = toggleFolderCollapse(current, name, allFolders); saveCollapsedFolders(collapsedFolderNames(next)); return next; });
  // Folders are `folder:<name>` tags, so moving a host is a partial update of its tags.
  const moveHostToFolder = async (hostId: string, folder: string) => {
    const host = hosts.find((item) => item.id === hostId);
    setDragHostId(null); setDropFolder(null);
    if (!host || !client || folderOf(host) === folder) return;
    try {
      await client.updateHost(host.id, { tags: setFolderTag(host.tags, folder) });
      if (folder) setFolderCollapse((current) => { const next = expandFolderCollapse(current, folder, [...new Set([...allFolders, folder])]); if (!next.all) saveCollapsedFolders(collapsedFolderNames(next)); return next; });
      await refreshCatalog();
      setCatalogNotice(folder ? `${host.name} → ${folder}` : `${host.name} 폴더에서 꺼냄`);
    } catch (error) { setCatalogNotice(`이동 실패 · ${describeError(error)}`); }
  };
  const submitFolderRename = async () => {
    if (!folderRename || !client) return;
    const from = folderRename.from; const to = normalizeFolderName(folderRename.value);
    setFolderRename(null);
    if (!to || to === from) return;
    try {
      await Promise.all(hosts.filter((host) => folderOf(host) === from).map((host) => client.updateHost(host.id, { tags: renameFolderTag(host.tags, from, to) })));
      setFolderCollapse((current) => { if (current.all || !current.names.has(from)) return current; const names = new Set(current.names); names.delete(from); names.add(to); saveCollapsedFolders([...names]); return { all: false, names }; });
      await refreshCatalog();
      setCatalogNotice(`폴더 이름을 "${to}"(으)로 바꿨습니다`);
    } catch (error) { setCatalogNotice(`이름 변경 실패 · ${describeError(error)}`); }
  };
  const archivedCount = hosts.filter(isArchivedHost).length;
  const welcome = welcomePanel(catalogState, hosts.length - archivedCount);
  const liveByHost = hostLiveStates(tabs.tabs, tabStatus);
  const visibleHosts = sortHosts(filterHosts(hosts, query, showArchived));
  const openSessionIds = useMemo(() => new Set(tabs.tabs.map((tab) => tab.sessionId).filter((id): id is string => id !== null)), [tabs]);
  const resumables = useMemo(() => resumableSessions(serverSessions, hosts, openSessionIds), [serverSessions, hosts, openSessionIds]);
  const history = useMemo(() => hostConnectionHistory(serverSessions), [serverSessions]);
  const mergedRecent = useMemo(() => mergeRecentWithHistory(recent, history), [recent, history]);
  const now = Date.now();
  const phone = rootWidth > 0 && rootWidth <= 767;
  const welcomeHosts = welcomeRecentHosts(filterHosts(hosts, '', false), mergedRecent, layout === 'mobile' ? 3 : undefined);
  const allFolders = folderNames(hosts);
  const searching = query.trim() !== '';
  const groups = groupHosts(visibleHosts);
  const renderHostRow = (host: Host, inFolder: boolean) => {
    const live = liveByHost.get(host.id); const liveStatus = live?.status ?? 'idle';
    // With no open tab the LED falls back to the KEX-only reachability probe
    // (dim green = reachable, dim red = unreachable) instead of a blind gray.
    // Same rule and wording as the welcome cards and the Quick Connect palette.
    const reach = hostReach[host.id];
    const ledStatus = hostLedStatus(live?.status, reach);
    const liveLabel = hostLedLabel(ledStatus, reach);
    const tagText = visibleTags(host.tags).join(', ');
    return <li key={host.id} className={inFolder ? 'rd-host-child' : undefined} data-archived={isArchivedHost(host)} data-selected={selectedHostId === host.id} data-dragging={dragHostId === host.id || undefined} draggable onDragStart={(event) => { event.dataTransfer.setData('text/x-remotedeck-host', host.id); event.dataTransfer.effectAllowed = 'copyMove'; setDragHostId(host.id); }} onDragEnd={() => { setDragHostId(null); setDropFolder(null); }}>
      <button className="rd-host-open" aria-pressed={selectedHostId === host.id} title={tagText ? `눌러서 열기 · 태그: ${tagText}` : '눌러서 열기'} onClick={() => selectHost(host)}><span className={`rd-host-led rd-host-led--${ledStatus}`} role="img" aria-label={`${liveLabel}${live ? ` · 탭 ${live.count}개` : ''}`} title={liveLabel} /><span className="rd-host-copy"><strong><HostProtocolIcon protocol={host.protocol} /><span className="rd-host-name">{host.name}</span>{live && live.count > 1 && <em className="rd-host-badge" aria-hidden="true">{live.count}</em>}{needsHostKeyWarning(host) && <span className="rd-host-warn" role="img" aria-label="처음 연결할 때 호스트 키 확인이 필요합니다" title="처음 연결할 때 호스트 키 확인이 필요합니다"><IconWarning size={12} /></span>}</strong><small>{formatHostEndpoint(host)}</small></span></button>
      <Button iconOnly variant="ghost" size="sm" className="rd-host-new-tab" aria-label={`${host.name} 새 탭 열기`} title="같은 호스트로 새 탭 열기" onClick={() => openHost(host)}><IconPlus size={14} /></Button>
      <Button iconOnly variant="ghost" size="sm" className="rd-host-edit" aria-label={`${host.name} 편집`} onClick={() => { setModalError(''); setModalHost(host); }}><IconEdit size={14} /></Button>
    </li>;
  };
  const ledStatusOf = useCallback((host: Host) => hostLedStatus(liveByHost.get(host.id)?.status, hostReach[host.id]), [liveByHost, hostReach]);
  return <div ref={rootRef} className="rd-root" data-layout={layout} onKeyDown={(event) => { if (event.key === 'Escape' && drawerOpen) { setDrawerOpen(false); drawerButtonRef.current?.focus(); } }}>
    {DEV_DIRECT && <details className="rd-dev"><summary>개발 연결 설정</summary><div className="rd-dev-body"><label>API base<input aria-label="API base" value={apiBase} onChange={(event) => setApiBase(event.target.value)} /></label><label>API token<input aria-label="API token" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" /></label></div></details>}
    <main className="rd-main" data-sidebar={layout === 'desktop' && sidebarHidden ? 'hidden' : 'shown'} style={layout === 'desktop' && !sidebarHidden ? { gridTemplateColumns: `${sidebarWidth}px minmax(0, 1fr)` } : undefined}><button className="rd-drawer-scrim" data-open={drawerOpen} aria-label="호스트 목록 닫기" tabIndex={drawerOpen && layout !== 'desktop' ? 0 : -1} onClick={() => { setDrawerOpen(false); drawerButtonRef.current?.focus(); }} /><aside ref={drawerRef} id="rd-host-drawer" className="rd-hosts" data-open={drawerOpen} aria-label="저장된 호스트" onKeyDown={(event) => { if (drawerOpen && layout !== 'desktop') trapTabWithin(event); }}><div className="rd-hosts-head"><button type="button" className="rd-brand-home" aria-label="RemoteDeck 초기화면으로 이동" title="초기화면으로" onClick={showHosts}>RemoteDeck</button><span className="rd-hosts-head-actions"><Button variant="secondary" size="sm" onClick={() => { setModalError(''); setModalHost(null); }}>+ 호스트</Button></span></div><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input type="search" aria-label="호스트 검색" placeholder="호스트 검색" value={query} onChange={(event) => setQuery(event.target.value)} /></label><div className="rd-host-status" role="status" aria-live="polite">{catalogState === 'loading' ? '호스트 불러오는 중…' : catalogNotice ?? (catalogState === 'error' ? '목록을 불러오지 못했습니다.' : hostCountLabel(hosts.length, archivedCount, showArchived))}<Button title="호스트 새로고침" iconOnly variant="ghost" size="sm" aria-label="호스트 새로고침" onClick={() => void refreshCatalog()}><Icon name="refresh" /></Button></div><ul className="rd-host-list" data-dragging={dragHostId ? 'true' : undefined} onKeyDown={hostKeyNav} onDragOver={(event) => { if (dragHostId) event.preventDefault(); }} onDrop={(event) => { if (!dragHostId) return; event.preventDefault(); void moveHostToFolder(dragHostId, ''); }}>
        {groups.folders.map((group) => { const isCollapsed = !searching && isFolderCollapsed(folderCollapse, group.name); const connected = group.hosts.filter((host) => liveByHost.get(host.id)?.status === 'connected').length; return <Fragment key={`folder:${group.name}`}>
          <li className="rd-folder" data-drop={dropFolder === group.name || undefined}>
            <button className="rd-folder-head" aria-expanded={!isCollapsed} title={isCollapsed ? '폴더 펼치기' : '폴더 접기'} onClick={() => toggleFolder(group.name)} onDragOver={(event) => { if (!dragHostId) return; event.preventDefault(); event.stopPropagation(); setDropFolder(group.name); }} onDragLeave={() => setDropFolder((current) => current === group.name ? null : current)} onDrop={(event) => { if (!dragHostId) return; event.preventDefault(); event.stopPropagation(); void moveHostToFolder(dragHostId, group.name); }}>
              <span className="rd-folder-chevron" data-open={!isCollapsed} aria-hidden="true"><IconChevronRight size={10} /></span><IconFolder size={15} /><strong>{group.name}</strong><span className="rd-folder-count">{group.hosts.length}</span>{connected > 0 && <span className="rd-host-led rd-host-led--connected" role="img" aria-label={`연결됨 ${connected}개`} />}
            </button>
            <Button iconOnly variant="ghost" size="sm" className="rd-folder-edit" aria-label={`${group.name} 폴더 이름 변경`} title="폴더 이름 변경" onClick={() => setFolderRename({ from: group.name, value: group.name })}><IconEdit size={14} /></Button>
          </li>
          {!isCollapsed && group.hosts.map((host) => renderHostRow(host, true))}
        </Fragment>; })}
        {groups.loose.map((host) => renderHostRow(host, false))}
        {dragHostId && (() => { const dragged = hosts.find((host) => host.id === dragHostId); return dragged && folderOf(dragged) ? <li className="rd-drop-hint">여기에 놓으면 폴더에서 꺼냅니다</li> : null; })()}
        {visibleHosts.length === 0 && catalogState === 'ready' && <li className="rd-host-empty">{searching ? '검색 결과가 없습니다.' : '표시할 호스트가 없습니다.'}</li>}</ul>{archivedCount > 0 && <Button className="rd-archive-toggle" size="sm" active={showArchived} aria-pressed={showArchived} onClick={() => setShowArchived((value) => !value)}>{archiveToggleLabel(archivedCount, showArchived)}</Button>}</aside>{layout === 'desktop' && !sidebarHidden && <div className="rd-sidebar-resizer" style={{ left: sidebarWidth - 3 }} role="separator" aria-orientation="vertical" aria-label="호스트 목록 너비 조절" aria-valuemin={SIDEBAR_WIDTH_MIN} aria-valuemax={SIDEBAR_WIDTH_MAX} aria-valuenow={sidebarWidth} tabIndex={0} title="드래그하여 너비 조절 · 더블클릭으로 초기화" onPointerDown={startSidebarDrag} onPointerMove={dragSidebar} onPointerUp={stopSidebarDrag} onPointerCancel={stopSidebarDrag} onDoubleClick={resetSidebarWidth} onKeyDown={resizeSidebarByKey} />}
      <section className="rd-stage" aria-label="원격 작업 공간" aria-hidden={drawerOpen && layout !== 'desktop' || undefined}><div className="rd-session-tabs host-overlay-bar" role="tablist" aria-label="서버 세션"><Button ref={drawerButtonRef} iconOnly variant="ghost" className="rd-drawer-toggle" aria-label={(layout === 'desktop' ? !sidebarHidden : drawerOpen) ? '호스트 목록 닫기' : '호스트 목록 열기'} aria-controls="rd-host-drawer" aria-expanded={layout === 'desktop' ? !sidebarHidden : drawerOpen} onClick={toggleSidebar}><IconMenu size={16} /></Button>{tabs.tabs.length === 0 && <button type="button" className="rd-tabs-title rd-brand-home" aria-label="RemoteDeck 초기화면으로 이동" title="초기화면으로" onClick={showHosts}>RemoteDeck</button>}{tabs.tabs.map((tab, index) => <div className="rd-session-tab" key={tab.id} data-active={tabs.activeTabId === tab.id} data-status={tabStatus[tab.id] ?? 'idle'} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); requestCloseTab(tab.id); } }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setTabMenu({ tabId: tab.id, x: event.clientX, y: event.clientY }); }}><button id={`${tab.id}-tab`} role="tab" aria-controls={`${tab.id}-panel`} aria-selected={tabs.activeTabId === tab.id} tabIndex={tabs.activeTabId === tab.id ? 0 : -1} title="더블클릭으로 이름 변경 · 우클릭으로 메뉴" onKeyDown={(event) => tabKeyDown(event, index)} onDoubleClick={() => setTabRename({ tabId: tab.id, value: tab.label })} onClick={() => activateTab(tab.id)}><span className={`rd-tab-led rd-tab-led--${tabStatus[tab.id] ?? 'idle'}`} aria-hidden="true" />{tab.label}</button><button className="close" aria-label={`${tab.label} 닫기`} onClick={() => requestCloseTab(tab.id)}><IconClose size={14} /></button></div>)}<Button variant="ghost" size="sm" className="rd-tabs-quick" aria-label="빠른 연결" title={`빠른 연결 (${quickHint})`} onClick={() => setQuickOpen(true)}><IconBolt size={14} /><kbd className="rd-quick-kbd">{quickHint}</kbd></Button></div>
        <div className="rd-workspace-stack">{tabs.tabs.length === 0 && <div className="rd-welcome"><div className="rd-welcome-icon"><IconTerminal size={26} /></div><h1>{welcome.title}</h1>{welcome.body && <p>{welcome.body}</p>}{catalogState === 'ready' && <ResumeSessions items={resumables} now={now} busyId={resumeBusyId} onResume={resumeSession} onClose={setCloseSessionTarget} />}{catalogState === 'ready' && welcomeHosts.length > 0 && <ul className="rd-welcome-hosts" aria-label="최근 사용한 호스트">{welcomeHosts.map((host) => { const led = hostLedStatus(liveByHost.get(host.id)?.status, hostReach[host.id]); const folder = folderOf(host); const seen = history[host.id]; return <li key={host.id}><button className="rd-host-card" onClick={() => openHost(host)}><span className={`rd-host-led rd-host-led--${led}`} role="img" aria-label={hostLedLabel(led, hostReach[host.id])} /><span className="rd-host-card-copy"><strong><HostProtocolIcon protocol={host.protocol} /><span className="rd-host-name">{host.name}</span></strong><small>{formatHostEndpoint(host)}</small>{seen && <small className="rd-host-card-meta" data-tone={seen.lastFailed ? 'error' : undefined}>{seen.lastFailed ? `최근 연결 실패 · ${relativeTimeKo(seen.lastAt, now)}` : `마지막 연결 ${relativeTimeKo(seen.lastAt, now)}`}</small>}</span>{folder && <span className="rd-chip">{folder}</span>}</button></li>; })}</ul>}<div className="rd-welcome-actions">{welcome.action && <Button variant={phone || welcomeHosts.length === 0 ? 'primary' : undefined} onClick={() => setModalHost(null)}>{welcome.action}</Button>}{catalogState === 'ready' && hosts.length > 0 && <Button variant={phone ? 'ghost' : undefined} onClick={() => setQuickOpen(true)}><IconBolt size={14} /> 모든 호스트 검색 <kbd className="rd-quick-kbd">{quickHint}</kbd></Button>}{catalogState === 'error' && <Button aria-label="다시 시도" title="다시 시도" iconOnly variant="primary" onClick={() => void refreshCatalog()}><Icon name="refresh" /></Button>}</div></div>}{client && tabs.tabs.map((tab) => { const host = hosts.find((item) => item.id === tab.hostId); return host ? (host.protocol === 'ssh'
          ? <WorkspacePane key={tab.id} tab={tab} host={host} hosts={hosts} client={client} active={tabs.activeTabId === tab.id} onStatus={reportTabStatus} onSessionId={reportSessionId} fontSize={fontSize} onFontStep={stepFont} containerWidth={layout === 'desktop' ? Math.max(0, rootWidth - (sidebarHidden ? 0 : sidebarWidth)) : rootWidth} isMobile={layout === 'mobile'} phone={phone} />
          : <DesktopPane key={tab.id} tab={tab} host={host} client={client} active={tabs.activeTabId === tab.id} onStatus={reportTabStatus} onSessionId={reportSessionId} containerWidth={layout === 'desktop' ? Math.max(0, rootWidth - (sidebarHidden ? 0 : sidebarWidth)) : rootWidth} isMobile={layout === 'mobile'} />) : null; })}</div>
      </section></main>
    {folderRename && <Dialog small label="폴더 이름 변경" onCancel={() => setFolderRename(null)}><form onSubmit={(event) => { event.preventDefault(); void submitFolderRename(); }}><label>폴더 이름<input aria-label="폴더 이름" value={folderRename.value} maxLength={40} onChange={(event) => setFolderRename((current) => current ? { ...current, value: event.target.value } : current)} /></label><p className="rd-form-note">같은 이름의 폴더가 이미 있으면 하나로 합쳐집니다.</p><div className="rd-modal-actions"><Button  type="button" onClick={() => setFolderRename(null)}>취소</Button><Button variant="primary" type="submit" disabled={!normalizeFolderName(folderRename.value)}>변경</Button></div></form></Dialog>}
    {closeConfirm && <Dialog small label="세션 종료 확인" onCancel={() => setCloseConfirm(null)}><p><strong>{closeConfirm.label}</strong> 탭을 닫으면 연결된 SSH 세션이 종료되고, 실행 중인 작업도 함께 끝납니다.</p><div className="rd-modal-actions"><Button  onClick={() => setCloseConfirm(null)}>취소</Button><Button variant="danger" onClick={() => { const index = tabs.tabs.findIndex((item) => item.id === closeConfirm.tabId); setCloseConfirm(null); if (index >= 0) closeTab(closeConfirm.tabId, index); }}>세션 종료</Button></div></Dialog>}
    {tabRename && <Dialog small label="탭 이름 변경" onCancel={() => setTabRename(null)}><form onSubmit={(event) => { event.preventDefault(); if (!tabRename.value.trim()) return; setTabs((current) => renameWorkspaceTab(current, tabRename.tabId, tabRename.value)); setTabRename(null); }}><label>탭 이름<input aria-label="탭 이름" value={tabRename.value} maxLength={40} onChange={(event) => setTabRename((current) => current ? { ...current, value: event.target.value } : current)} /></label><div className="rd-modal-actions"><Button  type="button" onClick={() => setTabRename(null)}>취소</Button><Button variant="primary" type="submit" disabled={!tabRename.value.trim()}>변경</Button></div></form></Dialog>}
    {closeOthersConfirm && <Dialog small label="다른 탭 모두 닫기 확인" onCancel={() => setCloseOthersConfirm(null)}><p><strong>{closeOthersConfirm.keepLabel}</strong> 외 {closeOthersConfirm.count}개 탭을 닫으면 연결된 세션도 함께 종료됩니다.</p><div className="rd-modal-actions"><Button  onClick={() => setCloseOthersConfirm(null)}>취소</Button><Button variant="danger" onClick={() => { const keepTabId = closeOthersConfirm.keepTabId; setCloseOthersConfirm(null); closeOtherTabs(keepTabId); }}>모두 닫기</Button></div></Dialog>}
    {tabMenu && (() => { const tab = tabs.tabs.find((item) => item.id === tabMenu.tabId); if (!tab) return null; const menu = [{ id: 'rename', label: '이름 변경' }, { id: 'new', label: '같은 호스트로 새 탭' }, ...(tabs.tabs.length > 1 ? [{ id: 'close-others', label: '다른 탭 모두 닫기' }] : []), { id: 'close', label: '닫기', danger: true }] as const; return <div className="rd-context-menu" role="menu" style={{ left: Math.max(8, Math.min(tabMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 184)), top: Math.max(8, Math.min(tabMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 8 - menu.length * 32)) }}>{menu.map((item) => <button role="menuitem" key={item.id} className={'danger' in item && item.danger ? 'danger' : ''} onClick={() => { setTabMenu(null); if (item.id === 'rename') setTabRename({ tabId: tab.id, value: tab.label }); else if (item.id === 'new') { const host = hosts.find((entry) => entry.id === tab.hostId); if (host) openHost(host); } else if (item.id === 'close-others') { const others = tabs.tabs.filter((other) => other.id !== tab.id); if (others.some((other) => needsCloseConfirm(tabStatus[other.id]))) setCloseOthersConfirm({ keepTabId: tab.id, keepLabel: tab.label, count: others.length }); else closeOtherTabs(tab.id); } else requestCloseTab(tab.id); }}>{item.label}</button>)}</div>; })()}
    {deleteHostTarget && <Dialog small label="호스트 삭제 확인" onCancel={() => setDeleteHostTarget(null)}><p><strong>{deleteHostTarget.name}</strong> ({deleteHostTarget.username}@{deleteHostTarget.hostname}:{deleteHostTarget.port}) 호스트를 삭제할까요?</p><p className="rd-form-note">{hostDeleteNote(tabs.tabs.filter((tab) => tab.hostId === deleteHostTarget.id).length)}</p><div className="rd-modal-actions"><Button  onClick={() => setDeleteHostTarget(null)}>취소</Button><Button variant="danger" onClick={() => void confirmDeleteHost()}>삭제</Button></div></Dialog>}
    {closeSessionTarget && <Dialog small label="세션 종료 확인" onCancel={() => setCloseSessionTarget(null)}><p><strong>{closeSessionTarget.host.name}</strong> 세션을 종료하면 서버에서 실행 중인 작업도 함께 끝납니다.</p><div className="rd-modal-actions"><Button  onClick={() => setCloseSessionTarget(null)}>취소</Button><Button variant="danger" onClick={() => void confirmCloseServerSession()}>종료</Button></div></Dialog>}
    {modalHost !== undefined && <HostModal key={modalHost?.id ?? 'new'} host={modalHost} credentials={credentials} folders={allFolders} busy={modalBusy} error={modalError} onCancel={() => setModalHost(undefined)} onSave={saveHost} onDelete={() => { if (!modalHost) return; setDeleteHostTarget(modalHost); setModalHost(undefined); }} />}
    {quickOpen && <QuickConnect hosts={hosts} recent={mergedRecent} statusOf={ledStatusOf} isArchived={isArchivedHost} onClose={() => setQuickOpen(false)} onSelect={selectHost} onOpenNew={openHost} onAddHost={() => { setQuickOpen(false); setModalError(''); setModalHost(null); }} />}
  </div>;
}
