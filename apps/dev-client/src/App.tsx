import { terminalTheme } from './theme.js';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { Credential, Host, HostMetrics } from '@remotedeck/types';
import { resolveConfig } from './config.js';
import { createResizeController, type ResizeController } from './terminal-controller.js';
import { adoptSocket, closeSocketRef } from './socket-slot.js';
import { createExclusiveRunner } from './async-guard.js';
import { createUploadFlow } from './upload-flow.js';
import { trustPendingSession, type PendingSshTrust } from './ssh-trust-flow.js';
import { activateMostRecentHostTab, activateWorkspaceTab, addWorkspaceTab, closeWorkspaceTab, createWorkspaceTabsState, removeHostTabs, setWorkspaceTabSession, type WorkspaceTab, type WorkspaceTabsState } from './workspace-tabs.js';
import { MAX_AUTO_ATTEMPTS, backoffMs, classifyClose, isSessionGoneError, isTerminalSessionState } from './reconnect-policy.js';
import { createHeartbeat } from './heartbeat.js';
import { collapsedFolderNames, expandFolderCollapse, folderNames, folderOf, groupHosts, initialFolderCollapse, isFolderCollapsed, normalizeFolderName, renameFolderTag, setFolderTag, toggleFolderCollapse, visibleTags, type FolderCollapse } from './host-folders.js';
import { hasArchivedTag, hostLiveStates, needsCloseConfirm, setArchivedTag, sortHosts } from './host-order.js';
import { loadRecent, saveRecent, touchRecent, welcomeRecentHosts, type RecentMap } from './host-recent.js';
import { FONT_MAX, FONT_MIN, TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK, defaultFontSize, loadCollapsedFolders, loadDock, loadFontSize, loadSidebarHidden, saveCollapsedFolders, saveDock, saveFontSize, saveSidebarHidden, stepFontSize, type SftpDock } from './terminal-prefs.js';
import { terminalStatusSegments } from './terminal-status.js';
import { metricsSegments } from './metrics-format.js';
import { SearchAddon } from '@xterm/addon-search';
import { DEFAULT_SFTP_HEIGHT, MAX_SFTP_HEIGHT, MIN_SFTP_HEIGHT, clampSftpHeight, resizeSftpWithKey } from './split-layout.js';
import { buildCredentialRequest, emptyCredentialDraft, type NewCredentialDraft } from './credential-draft.js';
import { persistHost } from './host-save.js';
import { hostDeleteFailure, hostDeleteNote } from './host-delete.js';
import { layoutForWidth, type RemoteDeckLayout } from './responsive-layout.js';
import { MOBILE_KEY_ROWS, NO_MODIFIERS, buttonPress, resolveKeyboardKey, toggleModifier, type ModifierState, type MobileKey } from './mobile-keys.js';
import { joinSftpPath, normalizeSftpPath, parentSftpPath } from './sftp-path.js';
import { formatMtime, formatSize, listingSummary, sortEntries, summarizeSelection, type SortKey, type SortDir } from './sftp-list.js';
import { DEFAULT_SFTP_WIDTH, MIN_SFTP_WIDTH, canDockRight, clampSftpWidth, effectiveDock, initialDock, resizeSftpWidthWithKey } from './dock-layout.js';
import { IconBolt, IconChevronDown, IconChevronRight, IconClose, IconColumns, IconDockBottom, IconDockRight, IconEdit, IconFile, IconFolder, IconFolderPlus, IconMenu, IconMore, IconPlus, IconRefresh, IconSearch, IconTerminal, IconUp, IconUpload, IconWarning } from './icons.js';
import { hostLedLabel, hostLedStatus } from './host-status.js';
import { isQuickConnectShortcut, prefersCommandKey, quickConnectKeyHint } from './quick-connect.js';
import { RECONNECT_LABELS, terminalOverlay, type SshUiState } from './terminal-overlay.js';
import { QuickConnect } from './QuickConnect.js';
import { DEFAULT_SPLIT, clampSplit, otherSide, planBulkMove, planMove, resizeSplitWithKey, type PaneSide } from './dual-pane.js';
import { createSftpUnmountCleanup } from './sftp-cleanup.js';
import { shouldStreamDownload, summarizeBulkDelete } from './sftp-download.js';
import { contextMenuItems, type ContextActionId } from './sftp-context-menu.js';
import { createBatchUploadFlow } from './sftp-batch-upload.js';
import { clearSelection, emptySelection, moveCursor, pruneSelection, selectAll, selectEntry, selectedInOrder, type Selection } from './sftp-selection.js';
import { createSshUnmountCleanup } from './ssh-cleanup.js';
import { scheduleWorkspaceAutoStart, startWorkspaceConnections } from './deferred-auto-start.js';
import { EXPANDED_PANES, togglePaneCollapse } from './pane-collapse.js';
import { closeRemoteSessionOnce } from './session-cleanup.js';
import { terminalIdentity } from './terminal-identity.js';
import { saveTabState, loadTabState, type PersistedTabState } from './session-persistence.js';
import { clearPaneState, loadPaneState, savePaneState, type PersistedPane } from './pane-persistence.js';
import { attachHangulComposer, isIosDevice } from './ios-hangul-input.js';
import { attachInput, findAttachHost, parseAttachRequest, REMOTEDECK_READY_TYPE, type AttachRequest } from './workbench-attach.js';
import { PASTE_IMAGE_DIR, PASTE_IMAGE_MAX_BYTES, bufferText, copyText, imageFilesFrom, isPasteShortcut, parseOsc52, pasteCarriesImage, pasteImageName, readClipboard } from './terminal-clipboard.js';

const DEV_DIRECT = import.meta.env.VITE_REMOTEDECK_MODE === 'direct';
/** Width of the always-visible host list in the desktop layout (matches `.rd-main` grid and the app-frame sidebar). */
const HOST_LIST_WIDTH = 240;
type FileEntry = { name: string; type: string; size?: number };
type SftpTrust = { id: string; fingerprint: string };
type ConfirmState = { kind: 'file' | 'dir'; name: string; side: PaneSide } | null;
type PromptState = { mode: 'mkdir'; side: PaneSide } | { mode: 'rename'; from: string; side: PaneSide } | null;
type ContextMenuState = { side: PaneSide; name: string; x: number; y: number } | null;
type BulkDeleteState = { side: PaneSide; items: { name: string; kind: 'file' | 'dir' }[] } | null;

export function isArchivedHost(host: Pick<Host, 'tags'>): boolean {
  return host.tags.some((tag) => tag.toLocaleLowerCase() === 'archived');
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

export type WelcomePanel = { title: string; body: string; action?: string };

/** Workspace welcome copy. The `add first host` call to action belongs only to a
 *  genuinely empty catalog; a loaded catalog names the saved hosts it already
 *  offers so a returning user is never asked to add their first host again. */
export function welcomePanel(state: CatalogState, hostCount: number): WelcomePanel {
  if (state === 'loading') return { title: '호스트 목록을 불러오는 중입니다', body: '잠시만 기다려 주세요.' };
  if (state === 'error') return { title: '호스트 목록을 불러오지 못했습니다', body: '네트워크나 로그인 상태를 확인한 뒤 다시 시도해 주세요.' };
  if (hostCount === 0) return { title: '원격 서버를 한 화면에서 관리하세요', body: '호스트를 추가하면 SSH 터미널과 SFTP 파일 창을 한 번에 열 수 있습니다.', action: '첫 호스트 추가' };
  return { title: `${hostCount}개의 호스트가 준비되어 있습니다`, body: '목록에서 호스트를 누르면 SSH · SFTP 탭이 열립니다. +로 같은 호스트의 탭을 더 열 수 있습니다.', action: '호스트 추가' };
}

export function filterHosts(hosts: readonly Host[], query: string, includeArchived = false): Host[] {
  const needle = query.trim().toLocaleLowerCase();
  return hosts.filter((host) => (includeArchived || !isArchivedHost(host)) && (!needle || [host.name, host.hostname, host.username, host.tags.join(' ')].some((value) => value.toLocaleLowerCase().includes(needle))));
}

type HostDraft = { name: string; hostname: string; port: string; username: string; credentialId: string; tags: string; folder: string };
function hostDraft(host: Host | null): HostDraft {
  return host ? { name: host.name, hostname: host.hostname, port: String(host.port), username: host.username, credentialId: host.credentialId ?? '', tags: visibleTags(host.tags).join(', '), folder: folderOf(host) }
    : { name: '', hostname: '', port: '22', username: '', credentialId: '', tags: '', folder: '' };
}

function useDialogFocus(onCancel: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')];
    focusable()[0]?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); cancelRef.current(); return; }
      if (event.key !== 'Tab') return;
      const items = focusable(); const first = items[0]; const last = items.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    dialog.addEventListener('keydown', onKey);
    return () => { dialog.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);
  return ref;
}

function trapTabWithin(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]')].filter((item) => item.offsetParent !== null);
  const first = items[0]; const last = items[items.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

function Dialog({ label, onCancel, children, small = false, light = false }: { label: string; onCancel: () => void; children: ReactNode; small?: boolean; light?: boolean }) {
  const ref = useDialogFocus(onCancel);
  return <div ref={ref} className="rd-modal" role="dialog" aria-modal="true" aria-label={label}><div className={`rd-modal-box ${small ? 'small' : ''}${light ? ' light' : ''}`}>{children}</div></div>;
}

export function HostModal({ host, credentials, folders, busy, error, onCancel, onSave, onDelete }: { host: Host | null; credentials: readonly Credential[]; folders: readonly string[]; busy: boolean; error: string; onCancel: () => void; onSave: (draft: HostDraft, credential: NewCredentialDraft, clearSecret: () => void) => Promise<void>; onDelete: () => void }) {
  const [draft, setDraft] = useState(() => hostDraft(host));
  const [newCredential, setNewCredential] = useState(emptyCredentialDraft);
  const titleId = useId();
  const dialogRef = useDialogFocus(onCancel);
  const field = (key: keyof HostDraft) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const credentialField = (key: keyof NewCredentialDraft) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setNewCredential((current) => ({ ...current, [key]: event.target.value }));
  const submit = (event: FormEvent) => { event.preventDefault(); void onSave(draft, newCredential, () => setNewCredential((current) => ({ ...current, secret: '' }))); };
  return <div ref={dialogRef} className="rd-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
    <form className="rd-modal-box rd-host-form" onSubmit={submit}>
      <div className="rd-modal-title" id={titleId}>{host ? '호스트 편집' : '새 호스트'}</div>
      <div className="rd-form-grid">
        <label>이름<input aria-label="호스트 이름" value={draft.name} onChange={field('name')} required /></label>
        <label>주소<input aria-label="호스트 주소" value={draft.hostname} onChange={field('hostname')} required autoCapitalize="none" /></label>
        <label>포트<input aria-label="SSH 포트" value={draft.port} onChange={field('port')} required inputMode="numeric" type="number" min="1" max="65535" /></label>
        <label>사용자 이름<input aria-label="사용자 이름" value={draft.username} onChange={field('username')} required autoCapitalize="none" /></label>
        <label className="span-2">자격 증명<select aria-label="자격 증명" value={draft.credentialId} disabled={newCredential.enabled} onChange={field('credentialId')}><option value="">지정 안 함</option>{credentials.map((credential) => <option value={credential.id} key={credential.id}>{credential.name} · {credential.type}</option>)}</select></label>
        <label className="span-2">폴더<input aria-label="호스트 폴더" list="rd-folder-options" value={draft.folder} onChange={field('folder')} placeholder="없음 (새 이름을 입력하면 폴더가 만들어집니다)" maxLength={40} autoComplete="off" /><datalist id="rd-folder-options">{folders.map((name) => <option value={name} key={name} />)}</datalist></label>
        <label className="span-2">태그<input aria-label="호스트 태그" value={draft.tags} onChange={field('tags')} placeholder="예: homelab, storage" /></label>
        {host && <label className="rd-archive-check span-2"><input type="checkbox" checked={hasArchivedTag(draft.tags)} onChange={(event) => setDraft((current) => ({ ...current, tags: setArchivedTag(current.tags, event.target.checked) }))} />보관 — 목록에서 숨깁니다 ("보관됨 표시"로 다시 볼 수 있음)</label>}
      </div>
      <label className="rd-new-credential-toggle"><input type="checkbox" checked={newCredential.enabled} onChange={(event) => setNewCredential((current) => ({ ...current, enabled: event.target.checked, secret: '' }))} />새 자격 증명을 만들어 이 호스트에 연결</label>
      {newCredential.enabled && <fieldset className="rd-credential-fields"><legend>새 자격 증명</legend>
        <label>이름<input aria-label="새 자격 증명 이름" value={newCredential.name} onChange={credentialField('name')} required /></label>
        <label>방식<select aria-label="새 자격 증명 방식" value={newCredential.type} onChange={(event) => setNewCredential((current) => ({ ...current, type: event.target.value as NewCredentialDraft['type'], secret: '' }))}><option value="password">Password</option><option value="key">Private key</option><option value="agent">Agent</option></select></label>
        {newCredential.type === 'password' && <label className="span-2">비밀번호<input aria-label="새 자격 증명 비밀번호" type="password" value={newCredential.secret} onChange={credentialField('secret')} autoComplete="new-password" required /></label>}
        {newCredential.type === 'key' && <label className="span-2">개인 키<textarea aria-label="새 자격 증명 개인 키" value={newCredential.secret} onChange={(event) => setNewCredential((current) => ({ ...current, secret: event.target.value }))} autoComplete="off" required spellCheck={false} /></label>}
        {newCredential.type === 'agent' && <p className="rd-form-note span-2">Agent 자격정보는 저장할 수 있지만 현재 SSH 연결 transport에서는 사용할 수 없습니다.</p>}
      </fieldset>}
      <p className="rd-form-note">비밀 값은 전송 직후 입력 상태에서 지우며 목록·오류에 다시 표시하지 않습니다.</p>
      {error && <p className="rd-inline-error" role="alert">{error}</p>}
      <div className="rd-modal-actions">{host && <button type="button" className="danger rd-modal-delete" onClick={onDelete} disabled={busy}>삭제</button>}<button type="button" onClick={onCancel} disabled={busy}>취소</button><button className="primary" type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</button></div>
    </form>
  </div>;
}

export type { SshUiState } from './terminal-overlay.js';

/** Label of the manual (re)connect button for a terminal state, or null when none applies. */
export function reconnectLabel(state: SshUiState): string | null {
  if (state === 'reconnecting') return RECONNECT_LABELS.reconnecting;
  if (state === 'disconnected') return RECONNECT_LABELS.disconnected;
  if (state === 'ended') return RECONNECT_LABELS.ended;
  if (state === 'error') return RECONNECT_LABELS.error;
  return null;
}

export function WorkspacePane({ tab, host, client, active, onStatus, onSessionId, fontSize = 14, onFontStep, containerWidth = 0, isMobile = false }: { tab: WorkspaceTab; host: Host; client: RemoteDeckClient; active: boolean; fontSize?: number; onFontStep?: (delta: number) => void; containerWidth?: number; isMobile?: boolean; onStatus?: (tabId: string, status: 'idle' | 'connecting' | 'connected' | 'error') => void; onSessionId?: (tabId: string, sessionId: string | null) => void }) {
  // Pane layout survives a re-mount (Workbench page switch, reload): read once per tab.
  const savedPaneRef = useRef<PersistedPane | null>(null);
  if (savedPaneRef.current === null) savedPaneRef.current = loadPaneState(tab.id);
  const savedPane = savedPaneRef.current;
  const [sshState, setSshState] = useState<SshUiState>('idle');
  const [sshStatus, setSshStatus] = useState('연결 전');
  // Scrollback search (SearchAddon): toolbar button or Ctrl/Cmd+F opens the row.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const openSearchRef = useRef<() => void>(() => undefined);
  openSearchRef.current = () => setSearchOpen(true);
  useEffect(() => { if (searchOpen) requestAnimationFrame(() => searchInputRef.current?.focus()); }, [searchOpen]);
  const findInTerminal = (dir: 'next' | 'previous'): void => {
    const addon = searchAddonRef.current; const term = searchQuery.trim();
    if (!addon || term === '') return;
    if (dir === 'next') addon.findNext(term); else addon.findPrevious(term);
  };
  const closeSearch = (): void => {
    setSearchOpen(false);
    try { searchAddonRef.current?.clearDecorations(); } catch { /* addon without decorations */ }
  };
  const [sessionId, setSessionId] = useState(tab.sessionId ?? '');
  const [pendingTrust, setPendingTrust] = useState<PendingSshTrust | null>(null);
  const sshRunner = useMemo(() => createExclusiveRunner(), []);
  const termEl = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const hostNameRef = useRef(host.name);
  // 2026-11-23: Workbench attach — typed once, on the first connect only.
  const initialInputRef = useRef(tab.initialInput ?? '');
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef(tab.sessionId ?? '');
  const closedSshSessionIdsRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  // Short non-blocking confirmations (upload done, copied, reconnected …).
  const [toast, setToast] = useState('');
  /** Scrollback chunks still being parsed; OSC 52 inside them is ignored. */
  const replayingRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const notifyRef = useRef<(message: string) => void>(() => undefined);
  notifyRef.current = (message: string) => { if (!mountedRef.current) return; setToast(message); if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current); toastTimerRef.current = window.setTimeout(() => { toastTimerRef.current = null; setToast(''); }, 2600); };
  useEffect(() => () => { if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current); }, []);
  // Reconnect machinery: a restored tab re-attaches to the id saved before reload;
  // a dropped socket is retried with backoff against the same server session.
  const restoreIdRef = useRef(tab.sessionId ?? '');
  const autoRecreateRef = useRef(false);
  const attemptRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const sshStateRef = useRef<SshUiState>('idle');
  const socketLostRef = useRef<(code: number, reason: string) => void>(() => undefined);
  const retryAttachRef = useRef<() => Promise<void>>(async () => undefined);
  const heartbeat = useMemo(() => createHeartbeat({
    send: () => { const socket = wsRef.current; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping', data: {} })); },
    onDead: () => { closeSocketRef(wsRef); socketLostRef.current(1006, 'heartbeat'); },
  }), []);
  const ctrlRef = useRef<ResizeController | null>(null);
  useEffect(() => {
    if (sshState !== 'attached') { setLatencyMs(null); return; }
    const measure = () => { const socket = wsRef.current; if (socket?.readyState !== WebSocket.OPEN || document.hidden) return; pingSentAtRef.current = performance.now(); socket.send(JSON.stringify({ type: 'ping', data: {} })); };
    const first = window.setTimeout(measure, 800); const repeat = window.setInterval(measure, 10_000);
    return () => { window.clearTimeout(first); window.clearInterval(repeat); pingSentAtRef.current = 0; };
  }, [sshState]);
  // Terminal clipboard: copy (selection or the text view) and image paste (upload + path).
  const [textView, setTextView] = useState<string | null>(null);
  const textViewRef = useRef<HTMLTextAreaElement | null>(null);
  const pasteImagesRef = useRef<(files: File[]) => Promise<void>>(async () => undefined);
  const copyTerminalRef = useRef<() => boolean>(() => false);
  // Round trip to the server (browser -> proxies -> core and back), shown in the toolbar so
  // a slow network path is visible instead of looking like a slow terminal.
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const pingSentAtRef = useRef(0);
  // Server usage metrics (MobaXterm-style status bar): polled every 5s while this
  // tab is attached AND the active tab (hidden tabs keep their last values). The
  // server dedupes and caches per session, so several tabs of one host are cheap.
  const [metrics, setMetrics] = useState<HostMetrics | null>(null);
  useEffect(() => {
    if (sshState !== 'attached' || !active) return;
    let cancelled = false;
    const poll = async () => {
      const id = sessionIdRef.current;
      if (!id) return;
      try { const data = await client.sessionMetrics(id); if (!cancelled) setMetrics(data); }
      catch { if (!cancelled) setMetrics(null); }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [client, sshState, active, sessionId]);
  const [collapsedPanes, setCollapsedPanes] = useState(() => ({ ssh: savedPane.sshCollapsed ?? false, sftp: savedPane.sftpCollapsed ?? false }));
  const { ssh: sshCollapsed, sftp: sftpCollapsed } = collapsedPanes;
  const [mobileView, setMobileView] = useState<'terminal' | 'files'>(savedPane.mobileView ?? 'terminal');
  const modifierRef = useRef<ModifierState>(NO_MODIFIERS);
  const [modsActive, setModsActive] = useState<ModifierState>(NO_MODIFIERS);
  const applyModifiers = useCallback((next: ModifierState) => { modifierRef.current = next; setModsActive(next); }, []);
  const [sftpHeight, setSftpHeight] = useState(savedPane.sftpHeight ?? DEFAULT_SFTP_HEIGHT);
  const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  // File pane placement: docked right of the terminal in wide windows, otherwise below it.
  const [dockPref, setDockPref] = useState<SftpDock>(() => initialDock(loadDock(), containerWidth));
  const dockMode = effectiveDock(dockPref, containerWidth, isMobile);
  const dockAvailable = canDockRight(containerWidth, isMobile);
  const [sftpWidth, setSftpWidth] = useState(() => savedPane.sftpWidth === undefined ? DEFAULT_SFTP_WIDTH : containerWidth > 0 ? clampSftpWidth(savedPane.sftpWidth, containerWidth) : savedPane.sftpWidth);
  const dragWRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const toggleDock = () => { const next: SftpDock = dockMode === 'right' ? 'bottom' : 'right'; setDockPref(next); saveDock(next); };
  const [dropSide, setDropSide] = useState<PaneSide | null>(null);
  const [sftpId, setSftpId] = useState('');
  const [sftpPath, setSftpPath] = useState('');
  const [sftpFiles, setSftpFiles] = useState<FileEntry[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  // Typed path edits per pane side; null means "not editing, show the live path".
  const [pathDrafts, setPathDrafts] = useState<{ a: string | null; b: string | null }>({ a: null, b: null });
  const toggleSort = (key: SortKey) => { if (key === sortKey) setSortDir((current) => current === 'asc' ? 'desc' : 'asc'); else { setSortKey(key); setSortDir('asc'); } };
  const sortedFiles = useMemo(() => sortEntries(sftpFiles, sortKey, sortDir), [sftpFiles, sortKey, sortDir]);
  const [sftpBusy, setSftpBusy] = useState(false);
  // Byte-level progress of the current upload (XHR onprogress), shown in the pane title.
  const [uploadProgress, setUploadProgress] = useState<{ name: string; percent: number } | null>(null);
  const [sftpStatus, setSftpStatus] = useState('연결 전');
  const [sftpError, setSftpError] = useState('');
  const [sftpTrust, setSftpTrust] = useState<SftpTrust | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [promptValue, setPromptValue] = useState('');
  const [overwriteName, setOverwriteName] = useState<string | null>(null);
  // Dual-pane (split window) state: the left pane reuses sftpPath/sftpFiles (side 'a');
  // the right pane keeps its own path/list (side 'b'). Both share one SFTP session.
  const [dual, setDual] = useState(savedPane.dual ?? false);
  const [split, setSplit] = useState(savedPane.split ?? DEFAULT_SPLIT);
  const [bPath, setBPath] = useState('');
  const [bFiles, setBFiles] = useState<FileEntry[]>([]);
  const bPathRef = useRef('');
  const bFilesRef = useRef<FileEntry[]>([]);
  const duoRef = useRef<HTMLDivElement | null>(null);
  const dragSplitRef = useRef<{ pointerId: number; startX: number; rectWidth: number; startSplit: number } | null>(null);
  const uploadTarget = useRef<{ side: PaneSide; dir: string }>({ side: 'a', dir: '' });
  const sortedB = useMemo(() => sortEntries(bFiles, sortKey, sortDir), [bFiles, sortKey, sortDir]);
  const pathRefOf = (side: PaneSide) => side === 'a' ? sftpPathRef : bPathRef;
  const filesRefOf = (side: PaneSide) => side === 'a' ? sftpFilesRef : bFilesRef;
  useEffect(() => { bPathRef.current = bPath; }, [bPath]);
  useEffect(() => { bFilesRef.current = bFiles; }, [bFiles]);
  // Multi-selection + power-user browse state (per pane). Selection is a set of
  // entry names per side; it drives bulk delete/download/move and the context menu.
  const [selA, setSelA] = useState<Selection>(emptySelection);
  const [selB, setSelB] = useState<Selection>(emptySelection);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [bulkDelete, setBulkDelete] = useState<BulkDeleteState>(null);
  const [batchConflicts, setBatchConflicts] = useState<string[] | null>(null);
  const selOf = (side: PaneSide): Selection => side === 'a' ? selA : selB;
  const setSelOf = (side: PaneSide) => (side === 'a' ? setSelA : setSelB);
  const namesOf = (side: PaneSide) => (side === 'a' ? sortedFiles : sortedB).map((entry) => entry.name);
  const entryOf = (side: PaneSide, name: string) => (side === 'a' ? sortedFiles : sortedB).find((entry) => entry.name === name);
  // Keep selections valid across refreshes/navigation: drop entries that vanished.
  useEffect(() => { setSelA((current) => pruneSelection(current, sftpFiles.map((entry) => entry.name))); }, [sftpFiles]);
  useEffect(() => { setSelB((current) => pruneSelection(current, bFiles.map((entry) => entry.name))); }, [bFiles]);
  const sftpIdRef = useRef('');
  const closedSftpSessionIdsRef = useRef(new Set<string>());
  const sftpPathRef = useRef('');
  const sftpFilesRef = useRef<FileEntry[]>([]);
  const workspaceStartedRef = useRef(false);
  const workspaceStartRef = useRef<() => Promise<void>>(async () => undefined);
  const terminalKey = terminalIdentity(host);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;

  useEffect(() => { sftpIdRef.current = sftpId; }, [sftpId]);
  // Only set once the SFTP session is usable (host key trusted), unlike sftpIdRef.
  const sftpReadyIdRef = useRef('');
  useEffect(() => { sftpReadyIdRef.current = sftpId; }, [sftpId]);
  useEffect(() => { hostNameRef.current = host.name; }, [host.name]);
  useEffect(() => { sftpPathRef.current = sftpPath; }, [sftpPath]);
  useEffect(() => {
    // Folders are saved only once listed, so a pane that is still connecting
    // does not overwrite the folder it is about to restore.
    savePaneState(tab.id, { sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dual, split, mobileView, ...(sftpPath ? { path: sftpPath } : {}), ...(bPath ? { bPath } : {}) });
  }, [tab.id, sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dual, split, mobileView, sftpPath, bPath]);
  useEffect(() => { sftpFilesRef.current = sftpFiles; }, [sftpFiles]);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => { sshStateRef.current = sshState; }, [sshState]);
  useEffect(() => {
    const mapped = sshState === 'attached' || sshState === 'ready' ? 'connected' : sshState === 'connecting' || sshState === 'trust' || sshState === 'reconnecting' ? 'connecting' : sshState === 'error' || sshState === 'disconnected' ? 'error' : 'idle';
    onStatus?.(tab.id, mapped);
  }, [sshState, onStatus, tab.id]);
  useEffect(() => createSshUnmountCleanup(client, () => sessionIdRef.current, () => closeSocketRef(wsRef), closedSshSessionIdsRef.current), [client]);
  useEffect(() => () => { heartbeat.stop(); if (retryTimerRef.current !== null) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; } }, [heartbeat]);
  useEffect(() => createSftpUnmountCleanup(client, () => sftpIdRef.current, closedSftpSessionIdsRef.current), [client]);
  const loadSide = useCallback(async (side: PaneSide, id: string, path: string) => { const result = await client.sftpList(id, path); if (!mountedRef.current) return; if (side === 'a') { setSftpFiles(result.files); setSftpPath(result.path); setSftpStatus(result.path || '/'); } else { setBFiles(result.files); setBPath(result.path); } }, [client]);
  /** First listing of a new SFTP session: back to the saved folders, home if they are gone. */
  const loadInitialFiles = useCallback(async (id: string) => {
    const saved = savedPaneRef.current ?? {};
    await (saved.path ? loadSide('a', id, saved.path).catch(() => loadSide('a', id, '')) : loadSide('a', id, ''));
    if (saved.dual && mountedRef.current) {
      const fallback = sftpPathRef.current;
      await (saved.bPath ? loadSide('b', id, saved.bPath).catch(() => loadSide('b', id, fallback)) : loadSide('b', id, fallback));
    }
  }, [loadSide]);
  const uploadFlow = useMemo(() => createUploadFlow(async (file, overwrite) => {
    const id = sftpIdRef.current; if (!id) return;
    const { side, dir } = uploadTarget.current;
    setSftpBusy(true); setSftpError(''); setSftpStatus(`업로드 중 · ${file.name}`); setUploadProgress({ name: file.name, percent: 0 });
    try { await client.sftpUpload(id, joinSftpPath(dir, file.name), file, overwrite, (percent) => setUploadProgress({ name: file.name, percent })); await loadSide(side, id, dir); notifyRef.current(`업로드 완료 · ${file.name}`); }
    catch (error) { setSftpError((error as Error).message); } finally { setSftpBusy(false); setUploadProgress(null); }
  }), [client, loadSide]);
  const batchUpload = useMemo(() => createBatchUploadFlow<File>(
    (file) => file.name,
    async (file, overwrite) => {
      const id = sftpIdRef.current; if (!id) return;
      const { side, dir } = uploadTarget.current;
      setSftpBusy(true); setSftpError(''); setSftpStatus(`업로드 중 · ${file.name}`); setUploadProgress({ name: file.name, percent: 0 });
      try { await client.sftpUpload(id, joinSftpPath(dir, file.name), file, overwrite, (percent) => setUploadProgress({ name: file.name, percent })); await loadSide(side, id, dir); notifyRef.current(`업로드 완료 · ${file.name}`); }
      catch (error) { setSftpError((error as Error).message); } finally { setSftpBusy(false); setUploadProgress(null); }
    },
  ), [client, loadSide]);

  useEffect(() => {
    if (!termEl.current) return;
    // No convertEol: the SSH PTY already sends CRLF, and readline/TUIs use a bare LF to move the cursor down one row in the same column. Converting it to CRLF misplaced redrawn long command lines.
    const terminal = new Terminal({ cols: 80, rows: 24, fontSize: fontSizeRef.current, fontFamily: TERMINAL_FONT_FAMILY, scrollback: TERMINAL_SCROLLBACK, macOptionIsMeta: true, allowProposedApi: true, theme: terminalTheme() });
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.loadAddon(new WebLinksAddon());
    // Scrollback search: the addon highlights matches; the toolbar row drives it.
    let search: SearchAddon | null = null;
    try { search = new SearchAddon(); terminal.loadAddon(search); } catch { /* search unavailable */ }
    // Unicode 11 widths keep Korean/emoji cells aligned in TUIs (Codex, htop, tmux).
    try { terminal.loadAddon(new Unicode11Addon()); terminal.unicode.activeVersion = '11'; } catch { /* keep default widths */ }
    terminal.open(termEl.current); terminal.writeln(`${hostNameRef.current} — 연결 대기`);
    // GPU renderer: the default DOM renderer rebuilds a row of <span>s per line and is
    // several times slower on busy output. If WebGL is missing, or the browser drops the
    // context (too many tabs), the terminal falls back to the DOM renderer by itself.
    try { const webgl = new WebglAddon(); webgl.onContextLoss(() => { try { webgl.dispose(); } catch { /* already disposed */ } }); terminal.loadAddon(webgl); } catch { /* keep the DOM renderer */ }
    const cleanups: Array<() => void> = [];
    // iOS/iPadOS Korean keyboards do not use composition events; see ios-hangul-input.ts.
    if (isIosDevice() && terminal.element && terminal.textarea) cleanups.push(attachHangulComposer(terminal.element, terminal.textarea, { send: (data) => terminal.input(data, true), modifiersArmed: () => modifierRef.current.ctrl || modifierRef.current.alt }));
    {
      // An image pasted or dropped on the terminal is uploaded and its remote path typed in.
      const mount = termEl.current;
      const onPaste = (event: ClipboardEvent) => { if (!pasteCarriesImage(event.clipboardData)) return; event.preventDefault(); event.stopPropagation(); void pasteImagesRef.current(imageFilesFrom(event.clipboardData)); };
      const onDragOver = (event: DragEvent) => { if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault(); };
      const onDrop = (event: DragEvent) => { const images = imageFilesFrom(event.dataTransfer); if (!images.length) return; event.preventDefault(); event.stopPropagation(); void pasteImagesRef.current(images); };
      mount.addEventListener('paste', onPaste, true); mount.addEventListener('dragover', onDragOver); mount.addEventListener('drop', onDrop);
      cleanups.push(() => { mount.removeEventListener('paste', onPaste, true); mount.removeEventListener('dragover', onDragOver); mount.removeEventListener('drop', onDrop); });
    }
    copyTerminalRef.current = () => { if (!terminal.hasSelection()) return false; const text = terminal.getSelection(); void copyText(text).then((ok) => notifyRef.current(ok ? '복사했습니다' : '복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요')); return true; };
    // Programs that own the mouse (Claude Code, tmux, vim) copy with OSC 52.
    try {
      const osc = terminal.parser.registerOscHandler(52, (data) => {
        if (replayingRef.current > 0) return true; // history replayed on re-attach: do not copy (or pop up) again
        const text = parseOsc52(data);
        if (text) void copyText(text).then((ok) => { if (ok) notifyRef.current('복사했습니다'); else if (mountedRef.current) setTextView(text); });
        return true;
      });
      cleanups.push(() => osc.dispose());
    } catch { /* parser hooks unavailable */ }
    {
      // Right-click on a selection copies it (Windows Terminal / PuTTY habit); with nothing
      // selected the browser menu opens as usual, and its Paste works.
      const mount = termEl.current;
      const onContextMenu = (event: MouseEvent) => { if (!terminal.hasSelection()) return; event.preventDefault(); event.stopPropagation(); if (copyTerminalRef.current()) terminal.clearSelection(); };
      mount.addEventListener('contextmenu', onContextMenu, true);
      cleanups.push(() => mount.removeEventListener('contextmenu', onContextMenu, true));
    }
    terminal.onData((data) => { const socket = wsRef.current; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: { data } })); });
    terminal.attachCustomKeyEventHandler((event) => {
      // Ctrl/Cmd+F opens the scrollback search row instead of the browser find,
      // which cannot see inside the canvas terminal.
      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        openSearchRef.current();
        return false;
      }
      // Ctrl/Cmd+C with a selection copies it (like Windows Terminal) instead of sending ^C.
      // Ctrl+V: xterm.js would send ^V to the shell and cancel the browser's paste. Leaving the
      // key alone lets the browser fire a real paste event (text, or an image handled above).
      if (isPasteShortcut(event)) return false;
      // Ctrl+Shift+C copies too (Linux terminal habit); without a selection it does nothing.
      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'c' && (terminal.hasSelection() || event.shiftKey)) {
        event.preventDefault(); // the plain-http copy fallback moves focus; keep the key from doing anything else
        if (copyTerminalRef.current()) terminal.clearSelection();
        return false;
      }
      const mods = modifierRef.current;
      if (event.type !== 'keydown' || (!mods.ctrl && !mods.alt)) return true;
      if (event.ctrlKey || event.altKey || event.metaKey) { modifierRef.current = NO_MODIFIERS; setModsActive(NO_MODIFIERS); return true; }
      const res = resolveKeyboardKey(event.key, mods);
      modifierRef.current = NO_MODIFIERS; setModsActive(NO_MODIFIERS);
      const socket = wsRef.current;
      if (res.data !== null && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: { data: res.data } }));
      return res.data !== null;
    });
    const controller = createResizeController({ fit, getSize: () => ({ rows: terminal.rows, cols: terminal.cols }), send: (size) => { const socket = wsRef.current; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', data: size })); }, target: termEl.current });
    controller.start(); termRef.current = terminal; ctrlRef.current = controller; searchAddonRef.current = search;
    return () => { for (const cleanup of cleanups) cleanup(); copyTerminalRef.current = () => false; controller.dispose(); closeSocketRef(wsRef); terminal.dispose(); termRef.current = null; ctrlRef.current = null; searchAddonRef.current = null; modifierRef.current = NO_MODIFIERS; };
  }, [terminalKey]);
  useEffect(() => { if (active) requestAnimationFrame(() => ctrlRef.current?.fitNow()); }, [active, sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dockMode]);
  useEffect(() => { const terminal = termRef.current; if (!terminal || terminal.options.fontSize === fontSize) return; terminal.options.fontSize = fontSize; requestAnimationFrame(() => ctrlRef.current?.fitNow()); }, [fontSize]);

  // A bar button sends its own bytes without stealing focus from the terminal,
  // so the on-screen keyboard stays open. Modifiers only prefix software-keyboard
  // keystrokes (handled by the terminal's custom key handler above).
  const pressMobileKey = useCallback((key: MobileKey) => {
    termRef.current?.focus();
    const res = buttonPress(key, modifierRef.current);
    if (res.consumed) applyModifiers(NO_MODIFIERS);
    const socket = wsRef.current;
    if (res.data && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: { data: res.data } }));
  }, [applyModifiers]);
  // Upload pasted images to the remote host and type their paths into the terminal.
  // Reuses the tab's SFTP session when the file pane is connected; otherwise opens a
  // short-lived one just for the upload.
  const pasteImages = useCallback(async (files: File[]) => {
    const images = files.filter((file) => file.size > 0);
    if (!images.length) return;
    const tooBig = images.find((file) => file.size > PASTE_IMAGE_MAX_BYTES);
    if (tooBig) { notifyRef.current(`이미지가 너무 큽니다 (최대 ${Math.round(PASTE_IMAGE_MAX_BYTES / 1024 / 1024)}MB)`); return; }
    notifyRef.current(images.length > 1 ? `이미지 ${images.length}개 업로드 중…` : '이미지 업로드 중…');
    let id = sftpReadyIdRef.current; let temporary = '';
    try {
      if (!id) {
        const created = await client.createSftpSession({ hostId: host.id, rootPath: '/' });
        temporary = created.session.id;
        if (created.requiresTrust) { notifyRef.current('이미지를 올리려면 먼저 파일 패널에서 SFTP 호스트 키를 신뢰해 주세요'); return; }
        id = temporary;
      }
      const now = new Date(); const paths: string[] = [];
      for (const [index, file] of images.entries()) {
        const name = pasteImageName(file.type, now, index);
        await client.sftpUpload(id, joinSftpPath(PASTE_IMAGE_DIR, name), file, false, (percent) => setUploadProgress({ name, percent }));
        paths.push(`/${PASTE_IMAGE_DIR}/${name}`);
      }
      if (mountedRef.current) setUploadProgress(null);
      if (!mountedRef.current) return;
      termRef.current?.paste(`${paths.join(' ')} `);
      termRef.current?.focus();
      notifyRef.current(`이미지 업로드 완료 · ${paths[0]}${paths.length > 1 ? ` 외 ${paths.length - 1}개` : ''}`);
    } catch (error) {
      notifyRef.current(`이미지를 올리지 못했습니다 · ${(error as Error).message}`);
    } finally {
      if (temporary) void client.closeSftpSession(temporary).catch(() => undefined);
    }
  }, [client, host.id]);
  pasteImagesRef.current = pasteImages;
  const pasteClipboard = useCallback(async () => {
    const content = await readClipboard();
    if (content.images.length) await pasteImages(content.images);
    else if (content.text) termRef.current?.paste(content.text);
    else if (content.unavailable) notifyRef.current('브라우저가 클립보드 읽기를 막았습니다. Ctrl+V(또는 Cmd+V)로 붙여넣어 주세요');
    termRef.current?.focus();
  }, [pasteImages]);
  // Copy button: the mouse selection if there is one; otherwise open the terminal text in a
  // plain text box, where touch devices can select with the native handles.
  const copyFromTerminal = useCallback(() => {
    if (copyTerminalRef.current()) { termRef.current?.focus(); return; }
    const terminal = termRef.current; if (!terminal) return;
    setTextView(bufferText(terminal.buffer.active));
  }, []);
  const closeTextView = useCallback(() => { setTextView(null); requestAnimationFrame(() => termRef.current?.focus()); }, []);
  const copyTextView = useCallback(() => {
    const area = textViewRef.current; const whole = textView ?? '';
    const picked = area && area.selectionEnd > area.selectionStart ? area.value.slice(area.selectionStart, area.selectionEnd) : whole;
    void copyText(picked).then((ok) => { notifyRef.current(ok ? (picked === whole ? '전체를 복사했습니다' : '선택한 부분을 복사했습니다') : '복사하지 못했습니다. 직접 선택해 복사해 주세요'); if (ok) closeTextView(); });
  }, [closeTextView, textView]);
  useEffect(() => { const area = textViewRef.current; if (textView !== null && area) area.scrollTop = area.scrollHeight; }, [textView]);
  const toggleMobileModifier = useCallback((name: 'ctrl' | 'alt') => {
    applyModifiers(toggleModifier(modifierRef.current, name));
    termRef.current?.focus();
  }, [applyModifiers]);

  const clearRetry = useCallback(() => { if (retryTimerRef.current !== null) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; } }, []);
  // The server session is gone for good (shell exited, session closed, restart could not recover it).
  const endSession = useCallback((message: string) => {
    clearRetry(); heartbeat.stop(); closeSocketRef(wsRef); autoRecreateRef.current = false;
    onSessionId?.(tab.id, null);
    if (!mountedRef.current) return;
    setSshState('ended'); setSshStatus(message);
  }, [clearRetry, heartbeat, onSessionId, tab.id]);
  const attachSession = useCallback(async (id: string) => {
    if (!mountedRef.current) return;
    const ticket = await client.wsTicket(id, 'writer');
    if (!mountedRef.current) return;
    const socket = client.connectSession(id, ticket.ticket);
    if (!mountedRef.current) { try { socket.close(); } catch { /* already closed */ } return; }
    adoptSocket(wsRef, socket);
    socket.onopen = () => { const wasReconnect = attemptRef.current > 0; if (wasReconnect) notifyRef.current('다시 연결되었습니다'); attemptRef.current = 0; autoRecreateRef.current = false; heartbeat.start(); setSshState('attached'); setSshStatus('SSH 연결됨'); termRef.current?.reset(); termRef.current?.writeln(`[${hostNameRef.current} 연결됨]`); ctrlRef.current?.fitNow();
      const initialInput = initialInputRef.current; initialInputRef.current = '';
      if (initialInput) socket.send(JSON.stringify({ type: 'input', data: { data: initialInput } })); };
    socket.onmessage = (event) => {
      heartbeat.touch();
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'output') termRef.current?.write(message.data.data);
        else if (message.type === 'scrollback' && termRef.current) {
          // Replayed history: copy requests in it (OSC 52) were already handled when they first ran.
          replayingRef.current += 1;
          termRef.current.write(message.data.data, () => { replayingRef.current = Math.max(0, replayingRef.current - 1); });
        }
        if (message.type === 'pong' && pingSentAtRef.current) { setLatencyMs(Math.round(performance.now() - pingSentAtRef.current)); pingSentAtRef.current = 0; }
        if (message.type === 'status') {
          if (isTerminalSessionState(message.data.status)) { endSession('SSH 세션이 종료되었습니다'); return; }
          setSshStatus(message.data.status === 'active' ? 'SSH 연결됨' : `SSH · ${message.data.status}`);
        }
      } catch { /* ignore */ }
    };
    socket.onclose = (event) => { if (wsRef.current === socket) wsRef.current = null; heartbeat.stop(); socketLostRef.current(event.code, event.reason); };
  }, [client, endSession, heartbeat]);
  const scheduleRetry = useCallback(() => {
    clearRetry();
    if (!mountedRef.current) return;
    const attempt = attemptRef.current;
    if (attempt >= MAX_AUTO_ATTEMPTS) { setSshState('disconnected'); setSshStatus('SSH 연결이 끊어졌습니다'); return; }
    attemptRef.current = attempt + 1;
    setSshState('reconnecting'); setSshStatus(`재연결 중… (${attempt + 1}/${MAX_AUTO_ATTEMPTS})`);
    retryTimerRef.current = window.setTimeout(() => { retryTimerRef.current = null; void retryAttachRef.current(); }, backoffMs(attempt));
  }, [clearRetry]);
  const connectSsh = useCallback(async () => {
    await sshRunner.run(async () => { setSshState('connecting'); setSshStatus('SSH 연결 중…');
      try {
        // A tab restored after a reload re-attaches to its still-running server session.
        const restoreId = restoreIdRef.current; restoreIdRef.current = '';
        if (restoreId) {
          sessionIdRef.current = restoreId; setSessionId(restoreId); autoRecreateRef.current = true; setSshStatus('기존 세션에 다시 연결 중…');
          try { await attachSession(restoreId); return; }
          catch (error) {
            if (!isSessionGoneError((error as Error).message)) { scheduleRetry(); return; }
            autoRecreateRef.current = false; sessionIdRef.current = ''; setSessionId('');
          }
        }
        const created = await client.createSession({ hostId: host.id }); sessionIdRef.current = created.id;
        if (!mountedRef.current) { closeRemoteSessionOnce(created.id, closedSshSessionIdsRef.current, (id) => client.closeSession(id)); return; }
        setSessionId(created.id); onSessionId?.(tab.id, created.id);
        if (created.requiresTrust) { setPendingTrust({ hostId: host.id, sessionId: created.id, fingerprint: created.fingerprint }); setSshState('trust'); setSshStatus('호스트 키 확인 필요'); return; }
        setSshState('ready'); await attachSession(created.id);
      } catch (error) { if (mountedRef.current) { setSshState('error'); setSshStatus(`SSH 오류 · ${(error as Error).message}`); } }
    });
  }, [attachSession, client, host.id, onSessionId, scheduleRetry, sshRunner, tab.id]);
  retryAttachRef.current = async () => {
    const id = sessionIdRef.current;
    if (!id || !mountedRef.current) return;
    try { await attachSession(id); }
    catch (error) { if (isSessionGoneError((error as Error).message)) endSession('SSH 세션이 종료되었습니다'); else scheduleRetry(); }
  };
  socketLostRef.current = (code, reason) => {
    if (!mountedRef.current) return;
    if (classifyClose(code, reason) === 'session-gone') {
      // A restored session that no longer exists is replaced silently; a live one that ended is reported.
      if (autoRecreateRef.current) { autoRecreateRef.current = false; sessionIdRef.current = ''; setSessionId(''); onSessionId?.(tab.id, null); void connectSsh(); return; }
      endSession('SSH 세션이 종료되었습니다'); return;
    }
    scheduleRetry();
  };
  const manualReconnect = () => {
    attemptRef.current = 0; clearRetry();
    if ((sshState === 'reconnecting' || sshState === 'disconnected') && sessionIdRef.current) { setSshState('reconnecting'); setSshStatus('재연결 중…'); void retryAttachRef.current(); }
    else void connectSsh();
  };
  // Returning to the page (tab switch, phone unlock, network back) is the moment a
  // silently dead socket is noticed: probe a live socket, retry a waiting one at once.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'hidden' || !mountedRef.current) return;
      const state = sshStateRef.current;
      if (state === 'attached') heartbeat.probe();
      else if ((state === 'reconnecting' || state === 'disconnected') && sessionIdRef.current) { attemptRef.current = 0; clearRetry(); setSshState('reconnecting'); setSshStatus('재연결 중…'); void retryAttachRef.current(); }
    };
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake); window.addEventListener('pageshow', wake);
    return () => { document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); window.removeEventListener('pageshow', wake); };
  }, [clearRetry, heartbeat]);
  const approveTrust = async () => { if (!pendingTrust) return; await sshRunner.run(async () => { try { const originalId = await trustPendingSession(client, pendingTrust); sessionIdRef.current = originalId; if (!mountedRef.current) { closeRemoteSessionOnce(originalId, closedSshSessionIdsRef.current, (id) => client.closeSession(id)); return; } setSessionId(originalId); setPendingTrust(null); setSshState('ready'); await attachSession(originalId); } catch (error) { if (mountedRef.current) { setSshState('error'); setSshStatus(`SSH 오류 · ${(error as Error).message}`); } } }); };

  const connectSftp = useCallback(async () => {
    if (sftpBusy || sftpIdRef.current) return; setSftpBusy(true); setSftpError(''); setSftpStatus('SFTP 연결 중…');
    try { const result = await client.createSftpSession({ hostId: host.id, rootPath: '/' }); sftpIdRef.current = result.session.id;
      if (!mountedRef.current) { closeRemoteSessionOnce(result.session.id, closedSftpSessionIdsRef.current, (id) => client.closeSftpSession(id)); return; }
      if (result.requiresTrust) { setSftpTrust({ id: result.session.id, fingerprint: result.fingerprint ?? '' }); setSftpStatus('SFTP 호스트 키 확인 필요'); }
      else { setSftpId(result.session.id); await loadInitialFiles(result.session.id); }
    } catch (error) { if (mountedRef.current) { setSftpError((error as Error).message); setSftpStatus('SFTP를 사용할 수 없음'); } } finally { if (mountedRef.current) setSftpBusy(false); }
  }, [client, host.id, loadInitialFiles, sftpBusy]);
  const connectWorkspace = async () => {
    await startWorkspaceConnections(
      () => sshState === 'ready' && sessionId ? attachSession(sessionId) : (sshState === 'idle' || sshState === 'error') ? connectSsh() : Promise.resolve(),
      () => (!sftpId && !sftpTrust) ? connectSftp() : Promise.resolve(),
    );
  };
  workspaceStartRef.current = connectWorkspace;
  useEffect(() => scheduleWorkspaceAutoStart(() => workspaceStartRef.current(), workspaceStartedRef), []);
  const toggleSshCollapsed = () => setCollapsedPanes((current) => togglePaneCollapse(current, 'ssh'));
  const toggleSftpCollapsed = () => setCollapsedPanes((current) => togglePaneCollapse(current, 'sftp'));
  const approveSftpTrust = async () => { if (!sftpTrust) return; setSftpBusy(true); setSftpError(''); try { await client.trustSftpSession(sftpTrust.id); sftpIdRef.current = sftpTrust.id; if (!mountedRef.current) { closeRemoteSessionOnce(sftpTrust.id, closedSftpSessionIdsRef.current, (id) => client.closeSftpSession(id)); return; } setSftpId(sftpTrust.id); setSftpTrust(null); await loadInitialFiles(sftpTrust.id); } catch (error) { if (mountedRef.current) setSftpError((error as Error).message); } finally { if (mountedRef.current) setSftpBusy(false); } };
  const runSftp = async (action: () => Promise<void>) => { setSftpBusy(true); setSftpError(''); try { await action(); } catch (error) { setSftpError((error as Error).message); } finally { setSftpBusy(false); } };
  const navigate = (side: PaneSide, path: string) => { if (sftpId) void runSftp(() => loadSide(side, sftpId, path)); };
  const runPrompt = async () => { if (!prompt || !sftpId || !promptValue.trim()) return; const value = promptValue.trim(); const side = prompt.side; const dir = pathRefOf(side).current; await runSftp(async () => { if (prompt.mode === 'mkdir') await client.sftpMkdir(sftpId, joinSftpPath(dir, value)); else await client.sftpRename(sftpId, joinSftpPath(dir, prompt.from), joinSftpPath(dir, value)); await loadSide(side, sftpId, dir); notifyRef.current(prompt.mode === 'mkdir' ? '폴더를 만들었습니다' : '이름을 변경했습니다'); }); setPrompt(null); };
  const confirmDelete = async () => { if (!confirm || !sftpId) return; const side = confirm.side; const dir = pathRefOf(side).current; await runSftp(async () => { const path = joinSftpPath(dir, confirm.name); if (confirm.kind === 'dir') await client.sftpDeleteDir(sftpId, path); else await client.sftpDeleteFile(sftpId, path); await loadSide(side, sftpId, dir); notifyRef.current('삭제했습니다'); }); setConfirm(null); };
  const selectUpload = async (event: ChangeEvent<HTMLInputElement>, side: PaneSide) => { const file = event.target.files?.[0]; event.target.value = ''; if (!file || !sftpId) return; const dir = pathRefOf(side).current; uploadTarget.current = { side, dir }; const result = await uploadFlow.select(filesRefOf(side).current.map((entry) => entry.name), file); if (result.overwrite) setOverwriteName(file.name); };
  const download = async (name: string, side: PaneSide) => {
    if (!sftpId) return; const dir = pathRefOf(side).current;
    // Big files go through the browser's own download manager (streamed, native progress).
    const size = filesRefOf(side).current.find((entry) => entry.name === name)?.size;
    if (shouldStreamDownload(size, resolveConfig().mode)) { const anchor = document.createElement('a'); anchor.href = client.sftpDownloadUrl(sftpId, joinSftpPath(dir, name)); anchor.download = name; anchor.click(); return; }
    await runSftp(async () => { const blob = await client.sftpDownload(sftpId, joinSftpPath(dir, name)); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }); };
  const toggleDual = () => {
    const next = !dual;
    setDual(next);
    if (next && sftpId && bFilesRef.current.length === 0) void runSftp(() => loadSide('b', sftpId, sftpPathRef.current));
  };
  const moveEntry = async (side: PaneSide, entry: FileEntry) => {
    if (!sftpId) return;
    const dest = otherSide(side);
    const plan = planMove(pathRefOf(side).current, pathRefOf(dest).current, { name: entry.name, type: entry.type }, filesRefOf(dest).current.map((e) => e.name));
    if (!plan.ok) { setSftpError(plan.reason === 'same-dir' ? '두 창의 경로가 같아 이동할 수 없습니다.' : '디렉터리를 자기 자신 하위로 이동할 수 없습니다.'); return; }
    await runSftp(async () => {
      await client.sftpRename(sftpId, plan.from, plan.to);
      await Promise.all([loadSide(side, sftpId, pathRefOf(side).current), loadSide(dest, sftpId, pathRefOf(dest).current)]);
    });
  };
  // --- SFTP power-user browsing: selection, bulk operations, context menu, drag-drop ---
  const selectRow = (event: ReactMouseEvent, side: PaneSide, name: string) => {
    setContextMenu(null);
    setSelOf(side)(selectEntry(namesOf(side), name, { additive: event.ctrlKey || event.metaKey, range: event.shiftKey }, selOf(side)));
  };
  const openEntry = (side: PaneSide, entry: FileEntry) => { if (entry.type === 'directory') navigate(side, joinSftpPath(pathRefOf(side).current, entry.name)); else void download(entry.name, side); };
  const openContextMenu = (event: ReactMouseEvent, side: PaneSide, entry: FileEntry) => {
    event.preventDefault();
    event.stopPropagation();
    const sel = selOf(side);
    if (!sel.selected.has(entry.name)) setSelOf(side)(selectEntry(namesOf(side), entry.name, {}, sel));
    setContextMenu({ side, name: entry.name, x: event.clientX, y: event.clientY });
  };
  const runContextAction = (action: ContextActionId) => {
    const menu = contextMenu; if (!menu) return;
    const { side, name } = menu;
    const sel = selOf(side);
    const target = entryOf(side, name);
    setContextMenu(null);
    if (action === 'open') { if (target) void openEntry(side, target); }
    else if (action === 'download') { for (const n of selectedInOrder(sel, namesOf(side))) { const e = entryOf(side, n); if (e && e.type === 'file') void download(n, side); } }
    else if (action === 'rename') { if (target) { setPromptValue(name); setPrompt({ mode: 'rename', from: name, side }); } }
    else if (action === 'move') { for (const n of selectedInOrder(sel, namesOf(side))) { const e = entryOf(side, n); if (e) void moveEntry(side, e); } }
    else if (action === 'delete') {
      const names = sel.selected.has(name) ? selectedInOrder(sel, namesOf(side)) : [name];
      const items = names.map((n) => { const e = entryOf(side, n); return { name: n, kind: (e && e.type === 'directory' ? 'dir' : 'file') as 'file' | 'dir' }; });
      setBulkDelete({ side, items });
    }
  };
  const downloadSelection = (side: PaneSide) => { const sel = selOf(side); for (const n of selectedInOrder(sel, namesOf(side))) { const e = entryOf(side, n); if (e && e.type === 'file') void download(n, side); } };
  const deleteSelection = (side: PaneSide) => { const sel = selOf(side); const items = selectedInOrder(sel, namesOf(side)).map((n) => { const e = entryOf(side, n); return { name: n, kind: (e && e.type === 'directory' ? 'dir' : 'file') as 'file' | 'dir' }; }); if (items.length) setBulkDelete({ side, items }); };
  const confirmBulkDelete = async () => {
    if (!bulkDelete || !sftpId) return; const { side, items } = bulkDelete; const dir = pathRefOf(side).current;
    // Keep going after a failure and report exactly what was and was not deleted.
    const outcome: { deleted: string[]; failed: { name: string; message: string }[] } = { deleted: [], failed: [] };
    await runSftp(async () => {
      for (const item of items) {
        const path = joinSftpPath(dir, item.name);
        try { if (item.kind === 'dir') await client.sftpDeleteDir(sftpId, path); else await client.sftpDeleteFile(sftpId, path); outcome.deleted.push(item.name); }
        catch (error) { outcome.failed.push({ name: item.name, message: (error as Error).message }); }
      }
      await loadSide(side, sftpId, dir);
    });
    const summary = summarizeBulkDelete(outcome); if (summary) setSftpError(summary); else if (outcome.deleted.length) notifyRef.current(`${outcome.deleted.length}개 삭제했습니다`);
    setSelOf(side)(clearSelection());
    setBulkDelete(null);
  };
  const moveSelection = async (side: PaneSide) => {
    if (!sftpId) return;
    const sel = selOf(side);
    const entries = (side === 'a' ? sftpFiles : bFiles).filter((entry) => sel.selected.has(entry.name)).map((entry) => ({ name: entry.name, type: entry.type }));
    if (!entries.length) return;
    const dest = otherSide(side);
    const plan = planBulkMove(pathRefOf(side).current, pathRefOf(dest).current, entries, filesRefOf(dest).current.map((entry) => entry.name));
    if (plan.skipped.length) setSftpError(plan.skipped[0].reason === 'same-dir' ? '두 창의 경로가 같아 이동할 수 없습니다.' : '디렉터리를 자기 자신 하위로 이동할 수 없습니다.');
    await runSftp(async () => {
      for (const step of plan.moves) await client.sftpRename(sftpId, step.from, step.to);
      await Promise.all([loadSide(side, sftpId, pathRefOf(side).current), loadSide(dest, sftpId, pathRefOf(dest).current)]);
    });
    setSelOf(side)(clearSelection());
  };
  const dropUpload = (event: ReactDragEvent, side: PaneSide) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    if (!files.length || !sftpId) return;
    const dir = pathRefOf(side).current;
    uploadTarget.current = { side, dir };
    const { conflicts } = batchUpload.add(filesRefOf(side).current.map((entry) => entry.name), files);
    if (conflicts.length) setBatchConflicts(conflicts);
  };
  const rowKeyDown = (event: KeyboardEvent<HTMLLIElement>, side: PaneSide, entry: FileEntry) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setSelOf(side)(moveCursor(namesOf(side), selOf(side), event.key === 'ArrowDown' ? 1 : -1)); }
    else if (event.key === 'Enter') { event.preventDefault(); openEntry(side, entry); }
    else if (event.key === 'a' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setSelOf(side)(selectAll(namesOf(side))); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(side); }
    else if (event.key === 'Escape') { setSelOf(side)(clearSelection()); }
  };
  const closeContextMenu = () => setContextMenu(null);
  useEffect(() => {
    if (!contextMenu) return;
    const onDoc = () => setContextMenu(null);
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setContextMenu(null); };
    document.addEventListener('click', onDoc);
    document.addEventListener('contextmenu', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('click', onDoc); document.removeEventListener('contextmenu', onDoc); document.removeEventListener('keydown', onKey); };
  }, [contextMenu]);
  const startSplitDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = duoRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    dragSplitRef.current = { pointerId: event.pointerId, startX: event.clientX, rectWidth: rect.width, startSplit: split };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveSplitDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragSplitRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setSplit(clampSplit(drag.startSplit + (event.clientX - drag.startX) / drag.rectWidth));
  };
  const endSplitDrag = (event: React.PointerEvent<HTMLDivElement>) => { if (dragSplitRef.current?.pointerId === event.pointerId) dragSplitRef.current = null; };
  const splitKey = (event: React.KeyboardEvent<HTMLDivElement>) => { const next = resizeSplitWithKey(split, event.key); if (next !== split) { event.preventDefault(); setSplit(next); } };
  const isCoarsePointer = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const openRowMenu = (event: ReactMouseEvent, side: PaneSide, entry: FileEntry) => {
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const sel = selOf(side);
    if (!sel.selected.has(entry.name)) setSelOf(side)(selectEntry(namesOf(side), entry.name, {}, sel));
    setContextMenu({ side, name: entry.name, x: Math.max(8, rect.right - 176), y: rect.bottom + 2 });
  };
  const renderBrowser = (side: PaneSide, withGlobalControls: boolean) => {
    const path = side === 'a' ? sftpPath : bPath;
    const files = side === 'a' ? sftpFiles : bFiles;
    const sorted = side === 'a' ? sortedFiles : sortedB;
    const sel = selOf(side);
    const selCount = sel.selected.size;
    const goto = (p: string) => navigate(side, p);
    const pathDraft = pathDrafts[side];
    const displayPath = path === '' ? '/' : `/${path}`;
    // Enter commits a typed path ("/etc", "etc", "/etc/" all work); Escape reverts.
    const commitPath = () => {
      const raw = pathDrafts[side];
      if (raw === null) return;
      setPathDrafts((current) => ({ ...current, [side]: null }));
      const trimmed = raw.trim();
      if (!sftpId || trimmed === '' || trimmed === displayPath) return;
      let target: string;
      try { target = normalizeSftpPath(trimmed.replace(/^\/+/, '')); }
      catch (error) { setSftpError((error as Error).message); return; }
      if (target !== path) navigate(side, target);
    };
    const summary = summarizeSelection(files, sel.selected);
    const sortMark = (key: SortKey) => sortKey === key ? (sortDir === 'asc' ? '▲' : '▼') : '';
    const ariaSort = (key: SortKey) => sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
    const allSelected = files.length > 0 && selCount === files.length;
    return <>
      <div className="rd-path-row">
        <button className="icon rd-tool" disabled={!path || sftpBusy} onClick={() => goto(parentSftpPath(path))} aria-label="상위 폴더" title="상위 폴더"><IconUp /></button>
        <input className="rd-path-input" type="text" aria-label="SFTP 경로" spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={sftpBusy || !sftpId} value={pathDraft ?? displayPath}
          onChange={(event) => setPathDrafts((current) => ({ ...current, [side]: event.target.value }))}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitPath(); } else if (event.key === 'Escape') { event.preventDefault(); setPathDrafts((current) => ({ ...current, [side]: null })); } }}
          onBlur={commitPath} />
      </div>
      <div className="rd-file-tools">
        <button className="icon rd-tool" disabled={sftpBusy} onClick={() => goto(path)} aria-label="파일 새로고침" title="새로고침"><IconRefresh /></button>
        <button className="icon rd-tool" disabled={sftpBusy} onClick={() => { setPromptValue(''); setPrompt({ mode: 'mkdir', side }); }} aria-label="새 폴더" title="새 폴더"><IconFolderPlus /></button>
        <label className="icon rd-tool rd-upload" title="업로드" aria-label="업로드"><IconUpload /><input type="file" aria-label="업로드할 파일 선택" disabled={sftpBusy} onChange={(event) => void selectUpload(event, side)} /></label>
        {withGlobalControls && <span className="rd-tool-group rd-desk-only"><span className="rd-tool-sep" aria-hidden="true" />
          <button className="icon rd-tool" aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={toggleDual}><IconColumns /></button>
          {dockAvailable && <button className="icon rd-tool" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 오른쪽으로'} title={dockMode === 'right' ? '파일 창을 터미널 아래로 이동' : '파일 창을 터미널 오른쪽으로 이동'} onClick={toggleDock}>{dockMode === 'right' ? <IconDockBottom /> : <IconDockRight />}</button>}
          <button className="icon rd-tool" aria-label="SFTP 접기" aria-expanded={!sftpCollapsed} title="파일 창 접기" onClick={toggleSftpCollapsed}><IconChevronDown /></button>
        </span>}
      </div>
      <div className="rd-file-head" role="row">
        <span className="rd-check"><input type="checkbox" aria-label="전체 선택" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selCount > 0 && !allSelected; }} disabled={files.length === 0} onChange={() => setSelOf(side)(allSelected ? clearSelection() : selectAll(sorted.map((entry) => entry.name)))} /></span>
        <button className={`rd-file-th ${sortKey === 'name' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('name')} onClick={() => toggleSort('name')}>이름 {sortMark('name')}</button>
        <button className={`rd-file-th rd-col-mtime ${sortKey === 'mtime' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('mtime')} onClick={() => toggleSort('mtime')}>수정일 {sortMark('mtime')}</button>
        <button className={`rd-file-th rd-col-size ${sortKey === 'size' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('size')} onClick={() => toggleSort('size')}>크기 {sortMark('size')}</button>
        <span className="rd-file-th" />
      </div>
      <ul className={`rd-filelist${dropSide === side ? ' is-drop' : ''}`} role="listbox" aria-multiselectable="true"
        onDragOver={(event) => event.preventDefault()}
        onDragEnter={(event) => { if (event.dataTransfer?.types?.includes('Files')) setDropSide(side); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropSide(null); }}
        onDrop={(event) => { setDropSide(null); dropUpload(event, side); }}>
        {sorted.map((entry) => {
          const selected = sel.selected.has(entry.name);
          const isDir = entry.type === 'directory';
          const mtime = formatMtime(entry.mtime);
          const size = isDir ? '' : formatSize(entry.size);
          return <li className="rd-file-row" key={`${side}/${entry.name}`} role="option" aria-selected={selected} tabIndex={0}
            onClick={(event) => { if (isCoarsePointer() && isDir && !event.ctrlKey && !event.metaKey && !event.shiftKey) { setContextMenu(null); openEntry(side, entry); return; } selectRow(event, side, entry.name); }}
            onDoubleClick={() => openEntry(side, entry)} onContextMenu={(event) => openContextMenu(event, side, entry)} onKeyDown={(event) => rowKeyDown(event, side, entry)}>
            <span className="rd-check" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`${entry.name} 선택`} checked={selected} onChange={() => setSelOf(side)(selectEntry(namesOf(side), entry.name, { additive: true }, selOf(side)))} /></span>
            <span className="rd-file-name">{isDir ? <IconFolder /> : <IconFile />}<span className="rd-file-text"><span className="rd-file-label">{entry.name}</span><span className="rd-file-sub">{[mtime, isDir ? '폴더' : size].filter(Boolean).join(' · ')}</span></span></span>
            <span className="meta rd-col-mtime">{mtime}</span>
            <span className="meta rd-col-size">{size}</span>
            <button className="icon rd-row-more" aria-label={`${entry.name} 메뉴`} aria-haspopup="menu" onClick={(event) => openRowMenu(event, side, entry)}><IconMore /></button>
          </li>;
        })}
        {files.length === 0 && <li className="rd-empty-state">빈 폴더입니다. 파일을 끌어다 놓으면 업로드됩니다.</li>}
      </ul>
      <div className="rd-file-status" role="status">{selCount > 0
        ? <><span className="rd-status-text">{selCount}개 선택{summary.files > 0 ? ` · ${formatSize(summary.bytes)}` : ''}</span><span className="rd-status-actions"><button className="compact" disabled={sftpBusy || summary.files === 0} onClick={() => downloadSelection(side)}>다운로드</button>{dual && <button className="compact" disabled={sftpBusy} onClick={() => void moveSelection(side)}>다른 창으로</button>}<button className="compact danger" disabled={sftpBusy} onClick={() => deleteSelection(side)}>삭제</button><button className="compact" onClick={() => setSelOf(side)(clearSelection())}>해제</button></span></>
        : <><span className="rd-status-text">{listingSummary(files)}</span><span className={`rd-status-busy${sftpBusy ? ' is-busy' : ''}`}>{sftpBusy ? sftpStatus.startsWith('업로드') ? sftpStatus : '작업 중…' : ''}</span></>}</div>
    </>;
  };
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => { dragRef.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: sftpHeight }; event.currentTarget.setPointerCapture(event.pointerId); };
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => { const current = dragRef.current; if (current?.pointerId === event.pointerId) setSftpHeight(clampSftpHeight(current.startHeight + current.startY - event.clientY)); };
  const stopDrag = (event: ReactPointerEvent<HTMLDivElement>) => { if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null; };
  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => { const height = resizeSftpWithKey(sftpHeight, event.key); if (height !== sftpHeight) { event.preventDefault(); setSftpHeight(height); } };
  const startDragW = (event: ReactPointerEvent<HTMLDivElement>) => { dragWRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: sftpWidth }; event.currentTarget.setPointerCapture(event.pointerId); };
  const dragW = (event: ReactPointerEvent<HTMLDivElement>) => { const current = dragWRef.current; if (current?.pointerId === event.pointerId) setSftpWidth(clampSftpWidth(current.startWidth + event.clientX - current.startX, containerWidth)); };
  const stopDragW = (event: ReactPointerEvent<HTMLDivElement>) => { if (dragWRef.current?.pointerId === event.pointerId) dragWRef.current = null; };
  const resizeWidthWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => { const width = resizeSftpWidthWithKey(sftpWidth, event.key, containerWidth); if (width !== sftpWidth) { event.preventDefault(); setSftpWidth(width); } };
  const segmentKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const view = event.key === 'ArrowLeft' || event.key === 'Home' ? 'terminal' : 'files';
    if (view === 'files') setCollapsedPanes(EXPANDED_PANES);
    setMobileView(view);
    requestAnimationFrame(() => document.getElementById(`${tab.id}-${view}-tab`)?.focus());
  };

  const terminalPanelId = `${tab.id}-terminal`; const filesPanelId = `${tab.id}-files`;
  const overlay = terminalOverlay(sshState, sshStatus);
  return <section id={`${tab.id}-panel`} role="tabpanel" className="rd-workspace" aria-label={`${tab.label} 작업 공간`} hidden={!active} data-workspace-id={tab.id}>
    <div className="rd-workspace-toolbar"><div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div><span className={`rd-state rd-state--${sshState}`}>{sshStatus}</span>{latencyMs !== null && <span className="rd-latency" data-level={latencyMs >= 150 ? 'slow' : latencyMs >= 60 ? 'fair' : 'good'} title="브라우저에서 서버까지 왕복 시간입니다. 키를 누른 뒤 글자가 보이기까지 최소 이만큼 걸립니다.">지연 {latencyMs}ms</span>}{reconnectLabel(sshState) && <button className="compact rd-reconnect" onClick={manualReconnect}>{reconnectLabel(sshState)}</button>}<button className="rd-font-btn" title="터미널 내용 검색 (Ctrl+F)" onClick={() => setSearchOpen(true)}>검색</button><span className="rd-clip-controls" role="group" aria-label="터미널 클립보드"><button className="rd-font-btn" title="선택한 내용 복사 · 선택이 없으면 터미널 내용을 글자로 열어 고를 수 있습니다" onClick={copyFromTerminal}>복사</button><button className="rd-font-btn" title="클립보드 붙여넣기 · 이미지는 서버에 올린 뒤 경로를 입력합니다" onClick={() => void pasteClipboard()}>붙여넣기</button></span><span className="rd-font-controls" role="group" aria-label="터미널 글자 크기"><button className="rd-font-btn" aria-label="글자 작게" disabled={fontSize <= FONT_MIN} onClick={() => onFontStep?.(-1)}>A−</button><span className="rd-font-size" aria-live="polite">{fontSize}</span><button className="rd-font-btn" aria-label="글자 크게" disabled={fontSize >= FONT_MAX} onClick={() => onFontStep?.(1)}>A+</button></span></div>
    {pendingTrust && <div className="rd-trust" role="alert"><strong>SSH 호스트 키를 확인해 주세요.</strong><code>{pendingTrust.fingerprint}</code><button className="primary compact" onClick={() => void approveTrust()}>신뢰하고 기존 세션 연결</button></div>}
    {searchOpen && <div className="rd-term-search" role="search"><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input ref={searchInputRef} type="search" aria-label="터미널 내용 검색" placeholder="터미널 내용 검색" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); findInTerminal(event.shiftKey ? 'previous' : 'next'); } else if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } }} /></label><button className="rd-font-btn" aria-label="이전 일치" onClick={() => findInTerminal('previous')}>이전</button><button className="rd-font-btn" aria-label="다음 일치" onClick={() => findInTerminal('next')}>다음</button><button className="rd-font-btn" aria-label="검색 닫기" onClick={closeSearch}>닫기</button></div>}
    <div className="rd-mobile-segments" role="tablist" aria-label={`${host.name} 작업 보기`} onKeyDown={segmentKeyDown}><button id={`${tab.id}-terminal-tab`} role="tab" aria-selected={mobileView === 'terminal'} aria-controls={terminalPanelId} tabIndex={mobileView === 'terminal' ? 0 : -1} onClick={() => { setCollapsedPanes(EXPANDED_PANES); setMobileView('terminal'); }}>Terminal</button><button id={`${tab.id}-files-tab`} role="tab" aria-selected={mobileView === 'files'} aria-controls={filesPanelId} tabIndex={mobileView === 'files' ? 0 : -1} onClick={() => { setCollapsedPanes(EXPANDED_PANES); setMobileView('files'); }}>Files</button></div>
    <div className="rd-mobile-keys" role="toolbar" aria-label={`${host.name} 특수 키`} data-active={mobileView}>
      <div className="rd-mobile-keys-row">
        <button type="button" aria-pressed={modsActive.ctrl} className={`rd-mkey rd-mkey--mod${modsActive.ctrl ? ' is-active' : ''}`} title="Ctrl (다음 키에 적용)" onPointerDown={(event) => { event.preventDefault(); toggleMobileModifier('ctrl'); }}>Ctrl</button>
        <button type="button" aria-pressed={modsActive.alt} className={`rd-mkey rd-mkey--mod${modsActive.alt ? ' is-active' : ''}`} title="Alt (다음 키에 적용)" onPointerDown={(event) => { event.preventDefault(); toggleMobileModifier('alt'); }}>Alt</button>
        {MOBILE_KEY_ROWS[0].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className="rd-mkey" onPointerDown={(event) => { event.preventDefault(); pressMobileKey(key); }}>{key.label}</button>)}
        <button type="button" title="터미널 내용 복사" aria-label="터미널 내용 복사" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={copyFromTerminal}>복사</button>
        <button type="button" title="클립보드 붙여넣기 (이미지 포함)" aria-label="클립보드 붙여넣기" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={() => void pasteClipboard()}>붙임</button>
      </div>
      <div className="rd-mobile-keys-row">
        {MOBILE_KEY_ROWS[1].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className="rd-mkey" onPointerDown={(event) => { event.preventDefault(); pressMobileKey(key); }}>{key.label}</button>)}
      </div>
    </div>
    <div className="rd-split" data-mobile-view={mobileView} data-ssh-collapsed={sshCollapsed} data-sftp-collapsed={sftpCollapsed} data-dock={dockMode}>
      <div id={terminalPanelId} role="tabpanel" className="rd-terminal-pane" aria-label={`${host.name} 터미널`} data-collapsed={sshCollapsed}><div className="rd-terminal-title"><span>SSH 터미널</span><span className="rd-pane-title-actions"><span className="rd-session-id">{sessionId ? `세션 ${sessionId.slice(0, 8)}` : '대기'}</span>{sftpCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SFTP 창 펼치기" title="파일 창 펼치기" onClick={toggleSftpCollapsed}>SFTP 펼치기</button>}<button className="rd-pane-collapse" aria-label={`SSH ${sshCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sshCollapsed} onClick={toggleSshCollapsed}>{sshCollapsed ? '펼치기' : '접기'}</button></span></div><div className="rd-terminal-stage"><div className="rd-terminal-wrap" ref={termEl} />{overlay && <div className="rd-term-overlay" data-tone={overlay.tone}><div className="rd-term-overlay-card" role="status" aria-live="polite">{overlay.tone === 'progress' && <span className="rd-term-overlay-spinner" aria-hidden="true" />}<strong>{overlay.title}</strong>{overlay.detail && <span className="rd-term-overlay-detail">{overlay.detail}</span>}{overlay.action && <button className="compact" onClick={manualReconnect}>{overlay.action}</button>}</div></div>}</div><dl className="rd-term-status" aria-label="서버 정보">{[...terminalStatusSegments(host, { status: sshStatus, sessionId: sessionId || null, latencyMs }), ...(metrics ? metricsSegments(metrics) : [])].map((segment) => <div className="rd-term-status-item" key={segment.label} title={segment.detail ?? segment.label}><dt aria-label={segment.label}>{segment.short}</dt><dd>{segment.value}</dd></div>)}</dl></div>
      {!sftpCollapsed && !sshCollapsed && (dockMode === 'right'
        ? <div className="rd-divider rd-divider--v" role="separator" aria-label="터미널과 SFTP 패널 너비" aria-orientation="vertical" aria-valuemin={MIN_SFTP_WIDTH} aria-valuemax={Math.max(MIN_SFTP_WIDTH, containerWidth)} aria-valuenow={sftpWidth} tabIndex={0} onPointerDown={startDragW} onPointerMove={dragW} onPointerUp={stopDragW} onPointerCancel={stopDragW} onKeyDown={resizeWidthWithKeyboard} />
        : <div className="rd-divider" role="separator" aria-label="SSH와 SFTP 패널 높이" aria-orientation="horizontal" aria-valuemin={MIN_SFTP_HEIGHT} aria-valuemax={MAX_SFTP_HEIGHT} aria-valuenow={sftpHeight} tabIndex={0} onPointerDown={startDrag} onPointerMove={drag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onKeyDown={resizeWithKeyboard} />)}
      <aside id={filesPanelId} role="tabpanel" className="rd-sftp-pane" aria-label={`${host.name} SFTP 파일`} data-collapsed={sftpCollapsed} data-slim={Boolean(sftpId) && !sftpCollapsed && !dual && !(sshCollapsed && dockMode === 'right')} style={!sftpCollapsed && !sshCollapsed ? (dockMode === 'right' ? { width: sftpWidth } : { height: sftpHeight }) : undefined}><div className="rd-pane-title"><span>SFTP</span><span className="rd-pane-title-actions"><span className={sftpError ? 'error' : ''}>{sftpBusy ? (uploadProgress ? `업로드 ${uploadProgress.percent}% · ${uploadProgress.name}` : '작업 중…') : sftpStatus}</span><button className="rd-pane-collapse" aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={toggleDual}>분할</button>{dockAvailable && <button className="rd-pane-collapse" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 오른쪽으로'} onClick={toggleDock}>{dockMode === 'right' ? '아래로' : '오른쪽으로'}</button>}{sshCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SSH 창 펼치기" title="터미널 창 펼치기" onClick={toggleSshCollapsed}>SSH 펼치기</button>}<button className="rd-pane-collapse" aria-label={`SFTP ${sftpCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sftpCollapsed} onClick={toggleSftpCollapsed}>{sftpCollapsed ? '펼치기' : '접기'}</button></span></div><div className="rd-sftp-body">
        {sftpTrust && <div className="rd-trust compact-trust" role="alert"><span>SFTP 키 확인</span><code>{sftpTrust.fingerprint}</code><button className="primary compact" onClick={() => void approveSftpTrust()}>신뢰</button></div>}
        {sftpError && !sftpId && <div className="rd-sftp-unavailable" role="status">파일 패널만 사용할 수 없습니다.<br />{sftpError}<button className="compact" onClick={() => void connectSftp()}>다시 시도</button></div>}
        {sftpError && sftpId && <div className="rd-sftp-error" role="alert"><span>{sftpError}</span><button className="icon" aria-label="오류 닫기" onClick={() => setSftpError('')}><IconClose size={14} /></button></div>}
        {!sftpId && !sftpTrust && !sftpError && <div className="rd-empty-state">연결하면 이 서버의 파일을 함께 볼 수 있습니다.</div>}
        {sftpId && (dual ? <div className="rd-sftp-duo" ref={duoRef}><div className="rd-sftp-col" style={{ flexGrow: split, flexBasis: 0 }}>{renderBrowser('a', false)}</div><div className="rd-sftp-vdivider" role="separator" aria-orientation="vertical" aria-label="두 파일 창 너비 조절" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split * 100)} tabIndex={0} onPointerDown={startSplitDrag} onPointerMove={moveSplitDrag} onPointerUp={endSplitDrag} onPointerCancel={endSplitDrag} onKeyDown={splitKey} /><div className="rd-sftp-col" style={{ flexGrow: 1 - split, flexBasis: 0 }}>{renderBrowser('b', false)}</div></div> : <div className="rd-sftp-col">{renderBrowser('a', true)}</div>)}
      </div></aside>
    </div>
    {textView !== null && <Dialog label="터미널 내용 복사" onCancel={closeTextView}><div className="rd-textview"><p className="rd-textview-hint">복사할 부분을 선택한 뒤 ‘복사’를 누르세요. 선택하지 않으면 전체를 복사합니다.</p><textarea ref={textViewRef} className="rd-textview-text" readOnly spellCheck={false} wrap="off" value={textView} aria-label="터미널 내용" /><div className="rd-modal-actions"><button onClick={closeTextView}>닫기</button><button className="primary" onClick={copyTextView}>복사</button></div></div></Dialog>}
    {prompt && <Dialog light small label={prompt.mode === 'mkdir' ? '새 폴더 이름' : '이름 변경'} onCancel={() => setPrompt(null)}><label>{prompt.mode === 'mkdir' ? '새 폴더 이름' : '새 이름'}<input value={promptValue} onChange={(event) => setPromptValue(event.target.value)} /></label><div className="rd-modal-actions"><button onClick={() => setPrompt(null)}>취소</button><button className="primary" disabled={!promptValue.trim()} onClick={() => void runPrompt()}>확인</button></div></Dialog>}
    {confirm && <Dialog light small label="삭제 확인" onCancel={() => setConfirm(null)}><p><strong>{confirm.name}</strong>을(를) 삭제할까요? {confirm.kind === 'dir' && '빈 폴더만 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><button onClick={() => setConfirm(null)}>취소</button><button className="danger" onClick={() => void confirmDelete()}>삭제</button></div></Dialog>}
    {overwriteName && <Dialog light small label="덮어쓰기 확인" onCancel={() => { uploadFlow.cancel(); setOverwriteName(null); }}><p><strong>{overwriteName}</strong> 파일을 덮어쓸까요?</p><div className="rd-modal-actions"><button onClick={() => { uploadFlow.cancel(); setOverwriteName(null); }}>취소</button><button className="danger" onClick={() => { setOverwriteName(null); void uploadFlow.confirm(); }}>덮어쓰기</button></div></Dialog>}
    {contextMenu && (() => { const target = entryOf(contextMenu.side, contextMenu.name); if (!target) return null; const sel = selOf(contextMenu.side); const items = contextMenuItems({ entry: { name: target.name, type: target.type }, selectionCount: Math.max(1, sel.selected.size), dual }); return <div className="rd-context-menu" role="menu" style={{ left: Math.max(8, Math.min(contextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 184)), top: Math.max(8, Math.min(contextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 8 - items.length * 32)) }}>{items.map((item) => <button role="menuitem" key={item.id} className={item.danger ? 'danger' : ''} onClick={() => runContextAction(item.id)}>{item.label}</button>)}</div>; })()}
    {bulkDelete && <Dialog light small label="삭제 확인" onCancel={() => setBulkDelete(null)}><p><strong>{bulkDelete.items.length}개</strong> 항목을 삭제할까요? {bulkDelete.items.some((item) => item.kind === 'dir') && '빈 폴더는 비어 있어야 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><button onClick={() => setBulkDelete(null)}>취소</button><button className="danger" onClick={() => void confirmBulkDelete()}>삭제</button></div></Dialog>}
    {toast && <div className="rd-toast" role="status" aria-live="polite">{toast}</div>}
    {batchConflicts && <Dialog light small label="덮어쓰기 확인" onCancel={() => { batchUpload.cancel(); setBatchConflicts(null); }}><p>이미 존재하는 파일 <strong>{batchConflicts.length}개</strong>를 덮어쓸까요?</p><ul className="rd-conflict-list">{batchConflicts.map((name) => <li key={name}>{name}</li>)}</ul><div className="rd-modal-actions"><button onClick={() => { batchUpload.cancel(); setBatchConflicts(null); }}>그만두기</button><button className="danger" onClick={() => { setBatchConflicts(null); void batchUpload.confirmAll(); }}>덮어쓰기</button></div></Dialog>}
  </section>;
}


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
  const [closeConfirm, setCloseConfirm] = useState<{ tabId: string; label: string } | null>(null);
  const [folderCollapse, setFolderCollapse] = useState<FolderCollapse>(() => initialFolderCollapse(loadCollapsedFolders()));
  const [dragHostId, setDragHostId] = useState<string | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [folderRename, setFolderRename] = useState<{ from: string; value: string } | null>(null);
  const reportSessionId = useCallback((tabId: string, sessionId: string | null) => { setTabs((current) => setWorkspaceTabSession(current, tabId, sessionId)); }, []);
  const [modalHost, setModalHost] = useState<Host | null | undefined>(undefined); const [modalBusy, setModalBusy] = useState(false); const [modalError, setModalError] = useState('');
  const [deleteHostTarget, setDeleteHostTarget] = useState<Host | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false); const drawerButtonRef = useRef<HTMLButtonElement | null>(null); const drawerRef = useRef<HTMLElement | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const refreshCatalog = useCallback(async () => { if (!client) { setCatalogState('error'); setCatalogNotice('개발 연결 설정을 입력해 주세요.'); return; } setCatalogState('loading'); setCatalogNotice(null); try { const [nextHosts, nextCredentials] = await Promise.all([client.listHosts(), client.listCredentials()]); setHosts(nextHosts); setCredentials(nextCredentials); setCatalogState('ready'); } catch (error) { setCatalogState('error'); setCatalogNotice(`목록 오류 · ${(error as Error).message}`); } }, [client]);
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
  const openHost = (host: Host, initialInput?: string) => { setRecent((current) => { const next = touchRecent(current, host.id, Date.now()); saveRecent(next); return next; }); setSelectedHostId(host.id); const ordinal = (hostOrdinals.current.get(host.id) ?? 0) + 1; hostOrdinals.current.set(host.id, ordinal); tabCounter.current += 1; setTabs((current) => addWorkspaceTab(current, { id: `workspace-${tabCounter.current}`, hostId: host.id, label: `${host.name} · ${ordinal}`, ...(initialInput ? { initialInput } : {}) })); setDrawerOpen(false); drawerButtonRef.current?.focus(); };
  // 2026-11-23: Workbench "터미널에서 이어가기" — the embedding Workbench (same origin)
  // asks for a tab on a saved host that attaches to its tmux session. Tell it we listen.
  const [pendingAttach, setPendingAttach] = useState<AttachRequest | null>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => { const request = parseAttachRequest(event, window.location.origin); if (request) setPendingAttach(request); };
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
  const saveHost = async (draft: HostDraft, newCredential: NewCredentialDraft, clearSecret: () => void) => {
    if (!client) return;
    const port = Number(draft.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) { setModalError('포트는 1~65535 사이의 정수여야 합니다.'); return; }
    let credentialRequest;
    try { credentialRequest = buildCredentialRequest(newCredential); } catch (error) { setModalError((error as Error).message); return; }
    setModalBusy(true); setModalError('');
    const body = { name: draft.name.trim(), hostname: draft.hostname.trim(), port, user: draft.username.trim(), credentialId: draft.credentialId || null, tags: setFolderTag(draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean), draft.folder) };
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
  const toggleSidebar = () => {
    if (layout === 'desktop') { const next = !sidebarHidden; setSidebarHidden(next); saveSidebarHidden(next); }
    else setDrawerOpen((value) => !value);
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
    } catch (error) { setCatalogNotice(`이동 실패 · ${(error as Error).message}`); }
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
    } catch (error) { setCatalogNotice(`이름 변경 실패 · ${(error as Error).message}`); }
  };
  const archivedCount = hosts.filter(isArchivedHost).length;
  const welcome = welcomePanel(catalogState, hosts.length - archivedCount);
  const liveByHost = hostLiveStates(tabs.tabs, tabStatus);
  const visibleHosts = sortHosts(filterHosts(hosts, query, showArchived));
  const welcomeHosts = welcomeRecentHosts(filterHosts(hosts, '', false), recent);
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
    return <li key={host.id} className={inFolder ? 'rd-host-child' : undefined} data-archived={isArchivedHost(host)} data-selected={selectedHostId === host.id} data-dragging={dragHostId === host.id || undefined} draggable onDragStart={(event) => { event.dataTransfer.setData('text/x-remotedeck-host', host.id); event.dataTransfer.effectAllowed = 'move'; setDragHostId(host.id); }} onDragEnd={() => { setDragHostId(null); setDropFolder(null); }}>
      <button className="rd-host-open" aria-pressed={selectedHostId === host.id} title={tagText ? `눌러서 열기 · 태그: ${tagText}` : '눌러서 열기'} onClick={() => selectHost(host)}><span className={`rd-host-led rd-host-led--${ledStatus}`} role="img" aria-label={`${liveLabel}${live ? ` · 탭 ${live.count}개` : ''}`} title={liveLabel} /><span className="rd-host-copy"><strong>{host.name}{live && live.count > 1 && <em className="rd-host-badge" aria-hidden="true">{live.count}</em>}{!host.hostKeyTrusted && <span className="rd-host-warn" role="img" aria-label="처음 연결할 때 호스트 키 확인이 필요합니다" title="처음 연결할 때 호스트 키 확인이 필요합니다"><IconWarning size={12} /></span>}</strong><small>{host.username}@{host.hostname}:{host.port}</small></span></button>
      <button className="icon rd-host-new-tab" aria-label={`${host.name} 새 탭 열기`} title="같은 호스트로 새 탭 열기" onClick={() => openHost(host)}><IconPlus size={14} /></button>
      <button className="icon rd-host-edit" aria-label={`${host.name} 편집`} onClick={() => { setModalError(''); setModalHost(host); }}><IconEdit size={14} /></button>
    </li>;
  };
  const ledStatusOf = useCallback((host: Host) => hostLedStatus(liveByHost.get(host.id)?.status, hostReach[host.id]), [liveByHost, hostReach]);
  return <div ref={rootRef} className="rd-root" data-layout={layout} onKeyDown={(event) => { if (event.key === 'Escape' && drawerOpen) { setDrawerOpen(false); drawerButtonRef.current?.focus(); } }}>
    {DEV_DIRECT && <details className="rd-dev"><summary>개발 연결 설정</summary><div className="rd-dev-body"><label>API base<input aria-label="API base" value={apiBase} onChange={(event) => setApiBase(event.target.value)} /></label><label>API token<input aria-label="API token" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" /></label></div></details>}
    <main className="rd-main" data-sidebar={layout === 'desktop' && sidebarHidden ? 'hidden' : 'shown'}><button className="rd-drawer-scrim" data-open={drawerOpen} aria-label="호스트 목록 닫기" tabIndex={drawerOpen && layout !== 'desktop' ? 0 : -1} onClick={() => { setDrawerOpen(false); drawerButtonRef.current?.focus(); }} /><aside ref={drawerRef} id="rd-host-drawer" className="rd-hosts" data-open={drawerOpen} aria-label="저장된 호스트" onKeyDown={(event) => { if (drawerOpen && layout !== 'desktop') trapTabWithin(event); }}><div className="rd-hosts-head"><strong>RemoteDeck</strong><span className="rd-hosts-head-actions"><button className="primary compact" onClick={() => { setModalError(''); setModalHost(null); }}>+ 호스트</button></span></div><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input type="search" aria-label="호스트 검색" placeholder="호스트 검색" value={query} onChange={(event) => setQuery(event.target.value)} /></label><div className="rd-host-status" role="status" aria-live="polite">{catalogState === 'loading' ? '호스트 불러오는 중…' : catalogNotice ?? (catalogState === 'error' ? '목록을 불러오지 못했습니다.' : hostCountLabel(hosts.length, archivedCount, showArchived))}<button className="icon" aria-label="호스트 새로고침" onClick={() => void refreshCatalog()}>↻</button></div><ul className="rd-host-list" data-dragging={dragHostId ? 'true' : undefined} onKeyDown={hostKeyNav} onDragOver={(event) => { if (dragHostId) event.preventDefault(); }} onDrop={(event) => { if (!dragHostId) return; event.preventDefault(); void moveHostToFolder(dragHostId, ''); }}>
        {groups.folders.map((group) => { const isCollapsed = !searching && isFolderCollapsed(folderCollapse, group.name); const connected = group.hosts.filter((host) => liveByHost.get(host.id)?.status === 'connected').length; return <Fragment key={`folder:${group.name}`}>
          <li className="rd-folder" data-drop={dropFolder === group.name || undefined}>
            <button className="rd-folder-head" aria-expanded={!isCollapsed} title={isCollapsed ? '폴더 펼치기' : '폴더 접기'} onClick={() => toggleFolder(group.name)} onDragOver={(event) => { if (!dragHostId) return; event.preventDefault(); event.stopPropagation(); setDropFolder(group.name); }} onDragLeave={() => setDropFolder((current) => current === group.name ? null : current)} onDrop={(event) => { if (!dragHostId) return; event.preventDefault(); event.stopPropagation(); void moveHostToFolder(dragHostId, group.name); }}>
              <span className="rd-folder-chevron" data-open={!isCollapsed} aria-hidden="true"><IconChevronRight size={10} /></span><IconFolder size={15} /><strong>{group.name}</strong><span className="rd-folder-count">{group.hosts.length}</span>{connected > 0 && <span className="rd-host-led rd-host-led--connected" role="img" aria-label={`연결됨 ${connected}개`} />}
            </button>
            <button className="icon rd-folder-edit" aria-label={`${group.name} 폴더 이름 변경`} title="폴더 이름 변경" onClick={() => setFolderRename({ from: group.name, value: group.name })}><IconEdit size={14} /></button>
          </li>
          {!isCollapsed && group.hosts.map((host) => renderHostRow(host, true))}
        </Fragment>; })}
        {groups.loose.map((host) => renderHostRow(host, false))}
        {dragHostId && (() => { const dragged = hosts.find((host) => host.id === dragHostId); return dragged && folderOf(dragged) ? <li className="rd-drop-hint">여기에 놓으면 폴더에서 꺼냅니다</li> : null; })()}
        {visibleHosts.length === 0 && catalogState === 'ready' && <li className="rd-host-empty">{searching ? '검색 결과가 없습니다.' : '표시할 호스트가 없습니다.'}</li>}</ul>{archivedCount > 0 && <button className="rd-archive-toggle" aria-pressed={showArchived} onClick={() => setShowArchived((value) => !value)}>{archiveToggleLabel(archivedCount, showArchived)}</button>}</aside>
      <section className="rd-stage" aria-label="원격 작업 공간" aria-hidden={drawerOpen && layout !== 'desktop' || undefined}><div className="rd-session-tabs" role="tablist" aria-label="서버 세션"><button ref={drawerButtonRef} className="rd-drawer-toggle icon" aria-label={(layout === 'desktop' ? !sidebarHidden : drawerOpen) ? '호스트 목록 닫기' : '호스트 목록 열기'} aria-controls="rd-host-drawer" aria-expanded={layout === 'desktop' ? !sidebarHidden : drawerOpen} onClick={toggleSidebar}><IconMenu size={16} /></button>{tabs.tabs.map((tab, index) => <div className="rd-session-tab" key={tab.id} data-active={tabs.activeTabId === tab.id} data-status={tabStatus[tab.id] ?? 'idle'} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); requestCloseTab(tab.id); } }}><button id={`${tab.id}-tab`} role="tab" aria-controls={`${tab.id}-panel`} aria-selected={tabs.activeTabId === tab.id} tabIndex={tabs.activeTabId === tab.id ? 0 : -1} onKeyDown={(event) => tabKeyDown(event, index)} onClick={() => activateTab(tab.id)}><span className={`rd-tab-led rd-tab-led--${tabStatus[tab.id] ?? 'idle'}`} aria-hidden="true" />{tab.label}</button><button className="close" aria-label={`${tab.label} 닫기`} onClick={() => requestCloseTab(tab.id)}><IconClose size={14} /></button></div>)}<button type="button" className="rd-quick-btn" aria-label="빠른 연결" title="빠른 연결" onClick={() => setQuickOpen(true)}><IconBolt size={14} /><span className="rd-quick-btn-label">빠른 연결</span><kbd className="rd-quick-kbd">{quickHint}</kbd></button><span className="rd-tabs-hint">호스트를 누르면 열기 · + 추가 탭</span></div>
        <div className="rd-workspace-stack">{tabs.tabs.length === 0 && <div className="rd-welcome"><div className="rd-welcome-icon"><IconTerminal size={26} /></div><h1>{welcome.title}</h1><p>{welcome.body}</p>{catalogState === 'ready' && welcomeHosts.length > 0 && <ul className="rd-welcome-hosts" aria-label="최근 사용한 호스트">{welcomeHosts.map((host) => { const led = hostLedStatus(liveByHost.get(host.id)?.status, hostReach[host.id]); const folder = folderOf(host); return <li key={host.id}><button className="rd-host-card" onClick={() => openHost(host)}><span className={`rd-host-led rd-host-led--${led}`} role="img" aria-label={hostLedLabel(led, hostReach[host.id])} /><span className="rd-host-card-copy"><strong>{host.name}</strong><small>{host.username}@{host.hostname}:{host.port}</small></span>{folder && <span className="rd-chip">{folder}</span>}</button></li>; })}</ul>}<div className="rd-welcome-actions">{welcome.action && <button className={welcomeHosts.length > 0 ? '' : 'primary'} onClick={() => setModalHost(null)}>{welcome.action}</button>}{catalogState === 'ready' && hosts.length > 0 && <button onClick={() => setQuickOpen(true)}><IconBolt size={14} /> 모든 호스트 검색 <kbd className="rd-quick-kbd">{quickHint}</kbd></button>}{catalogState === 'error' && <button className="primary" onClick={() => void refreshCatalog()}>다시 시도</button>}</div></div>}{client && tabs.tabs.map((tab) => { const host = hosts.find((item) => item.id === tab.hostId); return host ? <WorkspacePane key={tab.id} tab={tab} host={host} client={client} active={tabs.activeTabId === tab.id} onStatus={reportTabStatus} onSessionId={reportSessionId} fontSize={fontSize} onFontStep={stepFont} containerWidth={layout === 'desktop' ? Math.max(0, rootWidth - (sidebarHidden ? 0 : HOST_LIST_WIDTH)) : rootWidth} isMobile={layout === 'mobile'} /> : null; })}</div>
      </section></main>
    {folderRename && <Dialog small label="폴더 이름 변경" onCancel={() => setFolderRename(null)}><form onSubmit={(event) => { event.preventDefault(); void submitFolderRename(); }}><label>폴더 이름<input aria-label="폴더 이름" value={folderRename.value} maxLength={40} onChange={(event) => setFolderRename((current) => current ? { ...current, value: event.target.value } : current)} /></label><p className="rd-form-note">같은 이름의 폴더가 이미 있으면 하나로 합쳐집니다.</p><div className="rd-modal-actions"><button type="button" onClick={() => setFolderRename(null)}>취소</button><button className="primary" type="submit" disabled={!normalizeFolderName(folderRename.value)}>변경</button></div></form></Dialog>}
    {closeConfirm && <Dialog small label="세션 종료 확인" onCancel={() => setCloseConfirm(null)}><p><strong>{closeConfirm.label}</strong> 탭을 닫으면 연결된 SSH 세션이 종료되고, 실행 중인 작업도 함께 끝납니다.</p><div className="rd-modal-actions"><button onClick={() => setCloseConfirm(null)}>취소</button><button className="danger" onClick={() => { const index = tabs.tabs.findIndex((item) => item.id === closeConfirm.tabId); setCloseConfirm(null); if (index >= 0) closeTab(closeConfirm.tabId, index); }}>세션 종료</button></div></Dialog>}
    {deleteHostTarget && <Dialog small label="호스트 삭제 확인" onCancel={() => setDeleteHostTarget(null)}><p><strong>{deleteHostTarget.name}</strong> ({deleteHostTarget.username}@{deleteHostTarget.hostname}:{deleteHostTarget.port}) 호스트를 삭제할까요?</p><p className="rd-form-note">{hostDeleteNote(tabs.tabs.filter((tab) => tab.hostId === deleteHostTarget.id).length)}</p><div className="rd-modal-actions"><button onClick={() => setDeleteHostTarget(null)}>취소</button><button className="danger" onClick={() => void confirmDeleteHost()}>삭제</button></div></Dialog>}
    {modalHost !== undefined && <HostModal key={modalHost?.id ?? 'new'} host={modalHost} credentials={credentials} folders={allFolders} busy={modalBusy} error={modalError} onCancel={() => setModalHost(undefined)} onSave={saveHost} onDelete={() => { if (!modalHost) return; setDeleteHostTarget(modalHost); setModalHost(undefined); }} />}
    {quickOpen && <QuickConnect hosts={hosts} recent={recent} statusOf={ledStatusOf} isArchived={isArchivedHost} onClose={() => setQuickOpen(false)} onSelect={selectHost} onOpenNew={openHost} onAddHost={() => { setQuickOpen(false); setModalError(''); setModalHost(null); }} />}
  </div>;
}
