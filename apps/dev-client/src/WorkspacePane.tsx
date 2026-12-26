import { terminalTheme } from './theme.js';
import { GlassLens } from './vendor/jmlab-ui/liquid-glass/glass-lens.js';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { Host, HostMetrics } from '@remotedeck/types';
import { resolveConfig } from './config.js';
import { createResizeController, type ResizeController } from './terminal-controller.js';
import { adoptSocket, closeSocketRef } from './socket-slot.js';
import { createExclusiveRunner } from './async-guard.js';
import { createUploadFlow } from './upload-flow.js';
import { trustPendingSession, type PendingSshTrust } from './ssh-trust-flow.js';
import { MAX_AUTO_ATTEMPTS, backoffMs, classifyClose, isSessionGoneError, isTerminalSessionState } from './reconnect-policy.js';
import { createHeartbeat } from './heartbeat.js';
import { type WorkspaceTab } from './workspace-tabs.js';
import { FONT_MAX, FONT_MIN, TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK, loadDock, saveDock, type SftpDock } from './terminal-prefs.js';
import { attachTouchScroll, measureTerminalLineHeight } from './terminal-touch-scroll.js';
import { terminalStatusSegments } from './terminal-status.js';
import { metricsSegments } from './metrics-format.js';
import { DEFAULT_SFTP_HEIGHT, MAX_SFTP_HEIGHT, MIN_SFTP_HEIGHT, clampSftpHeight, resizeSftpWithKey } from './split-layout.js';
import { describeError } from './error-text.js';
import { MOBILE_KEY_ROWS, REPEAT_DELAY_MS, REPEAT_INTERVAL_MS, EMPTY_MODIFIER_BAR, afterModifierUse, buttonPress, resolveKeyboardKey, tapModifier, type ModifierBar, type MobileKey } from './mobile-keys.js';
import { createKeyRepeat, type KeyRepeatController } from './key-repeat.js';
import { cdCommandForSftpPath, expandTildePath, homePathCandidates, joinSftpPath, normalizeSftpPath, parentSftpPath, sftpBreadcrumbs } from './sftp-path.js';
import { filterEntries, formatMtime, formatSize, listingSummary, sortEntries, summarizeSelection, type SortKey, type SortDir } from './sftp-list.js';
import { DEFAULT_SFTP_WIDTH, MIN_SFTP_WIDTH, canDockRight, clampSftpWidth, effectiveDock, initialDock, resizeSftpWidthWithKey } from './dock-layout.js';
import { IconChevronDown, IconClose, IconColumns, IconDockBottom, IconDockLeft, IconEdit, IconEye, IconEyeOff, IconFile, IconFolder, IconFolderPlus, IconHome, IconMore, IconRefresh, IconSearch, IconTerminal, IconUp, IconUpload } from './icons.js';
import { RECONNECT_LABELS, terminalOverlay, type SshUiState } from './terminal-overlay.js';
import { DEFAULT_SPLIT, clampSplit, otherSide, planBulkMove, planMove, resizeSplitWithKey, type PaneSide } from './dual-pane.js';
import { createSftpUnmountCleanup } from './sftp-cleanup.js';
import { runWithSftpRecovery } from './sftp-session-recovery.js';
import { shouldStreamDownload, summarizeBulkDelete } from './sftp-download.js';
import { contextMenuItems, type ContextActionId } from './sftp-context-menu.js';
import { MAX_INLINE_EDIT_BYTES, canOpenInEditor, isLikelyBinary } from './sftp-editor.js';
import { SftpEditorModal } from './SftpEditorModal.js';
import { createBatchUploadFlow } from './sftp-batch-upload.js';
import { clearSelection, emptySelection, moveCursor, pruneSelection, selectAll, selectEntry, selectedInOrder, type Selection } from './sftp-selection.js';
import { createSshUnmountCleanup } from './ssh-cleanup.js';
import { scheduleWorkspaceAutoStart, startWorkspaceConnections } from './deferred-auto-start.js';
import { EXPANDED_PANES, togglePaneCollapse } from './pane-collapse.js';
import { closeRemoteSessionOnce } from './session-cleanup.js';
import { terminalIdentity } from './terminal-identity.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { loadPaneState, savePaneState, type PersistedPane } from './pane-persistence.js';
import { attachHangulComposer, isIosDevice } from './ios-hangul-input.js';
import { PASTE_IMAGE_DIR, PASTE_IMAGE_MAX_BYTES, bufferText, copyText, imageFilesFrom, isPasteShortcut, parseOsc52, pasteCarriesImage, pasteImageName, readClipboard } from './terminal-clipboard.js';
import { Dialog } from './Dialog.js';
import { SnippetPalette } from './SnippetPalette.js';

// Row-2 ids rendered with the larger arrow glyph size (see .rd-mkey--arrow).
const MOBILE_ARROW_IDS = new Set(['up', 'down', 'left', 'right']);

type FileEntry = { name: string; type: string; size?: number };
type SftpTrust = { id: string; fingerprint: string };
type ConfirmState = { kind: 'file' | 'dir'; name: string; side: PaneSide } | null;
type PromptState = { mode: 'mkdir'; side: PaneSide } | { mode: 'rename'; from: string; side: PaneSide } | null;
type ContextMenuState = { side: PaneSide; name: string; x: number; y: number } | null;
type BulkDeleteState = { side: PaneSide; items: { name: string; kind: 'file' | 'dir' }[] } | null;
type EditorState = { side: PaneSide; dir: string; name: string; fullPath: string; content: string; loading: boolean; saving: boolean; error: string } | null;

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
  // Command snippet palette (Ctrl/Cmd+Shift+P): types saved commands into the terminal.
  const [snippetOpen, setSnippetOpen] = useState(false);
  // 2026-12-05: the '맨 아래' chip — true while the view sits up the scrollback.
  const [termScrolledUp, setTermScrolledUp] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchResult, setSearchResult] = useState<{ index: number; count: number } | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const openSearchRef = useRef<() => void>(() => undefined);
  openSearchRef.current = () => setSearchOpen(true);
  useEffect(() => { if (searchOpen) requestAnimationFrame(() => searchInputRef.current?.focus()); }, [searchOpen]);
  const findInTerminal = (dir: 'next' | 'previous'): void => {
    const addon = searchAddonRef.current; const term = searchQuery.trim();
    if (!addon || term === '') return;
    const options = { caseSensitive: searchCaseSensitive, regex: searchRegex };
    if (dir === 'next') addon.findNext(term, options); else addon.findPrevious(term, options);
  };
  // Live match count while typing or toggling the search options; a bad regex
  // input throws inside the addon, which just keeps the last count.
  useEffect(() => {
    if (!searchOpen) return;
    const term = searchQuery.trim();
    if (term === '') { setSearchResult(null); try { searchAddonRef.current?.clearDecorations(); } catch { /* addon without decorations */ } return; }
    try { searchAddonRef.current?.findNext(term, { caseSensitive: searchCaseSensitive, regex: searchRegex, incremental: true }); } catch { /* invalid regex pattern */ }
  }, [searchOpen, searchQuery, searchCaseSensitive, searchRegex]);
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
  const modifierRef = useRef<ModifierBar>(EMPTY_MODIFIER_BAR);
  const [modBar, setModBar] = useState<ModifierBar>(EMPTY_MODIFIER_BAR);
  const applyModifierBar = useCallback((next: ModifierBar) => { modifierRef.current = next; setModBar(next); }, []);
  const keyRepeatRef = useRef<KeyRepeatController | null>(null);
  const stopKeyRepeat = useCallback(() => { keyRepeatRef.current?.stop(); }, []);
  // Holding an arrow/paging key repeats only while the tab is visible.
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) stopKeyRepeat(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); stopKeyRepeat(); };
  }, [stopKeyRepeat]);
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
  // Hidden-file toggle (shared by both panes) and a quick name filter per pane; navigating resets that side's filter.
  const [showHidden, setShowHidden] = useState(true);
  const [fileFilters, setFileFilters] = useState<{ a: string; b: string }>({ a: '', b: '' });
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
  // What the list actually shows after the hidden toggle and the name filter: selection,
  // select-all, and the row list all work on this, so invisible rows are never acted on.
  const displayedA = useMemo(() => filterEntries(sortedFiles, { query: fileFilters.a, showHidden }), [sortedFiles, fileFilters.a, showHidden]);
  const displayedB = useMemo(() => filterEntries(sortedB, { query: fileFilters.b, showHidden }), [sortedB, fileFilters.b, showHidden]);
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
  const [editor, setEditor] = useState<EditorState>(null);
  const selOf = (side: PaneSide): Selection => side === 'a' ? selA : selB;
  const setSelOf = (side: PaneSide) => (side === 'a' ? setSelA : setSelB);
  const namesOf = (side: PaneSide) => (side === 'a' ? displayedA : displayedB).map((entry) => entry.name);
  const entryOf = (side: PaneSide, name: string) => (side === 'a' ? sortedFiles : sortedB).find((entry) => entry.name === name);
  // Keep selections valid across refreshes/navigation: drop entries that vanished.
  useEffect(() => { setSelA((current) => pruneSelection(current, sftpFiles.map((entry) => entry.name))); }, [sftpFiles]);
  useEffect(() => { setSelB((current) => pruneSelection(current, bFiles.map((entry) => entry.name))); }, [bFiles]);
  const sftpIdRef = useRef('');
  const closedSftpSessionIdsRef = useRef(new Set<string>());
  const sftpPathRef = useRef('');
  // First successful home candidate for this host (resolveAndLoadHome); goHome and ~ reuse it.
  const homePathRef = useRef('');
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
  /** Try each home guess in order, remember the first that lists, and fall back to the root. */
  const resolveAndLoadHome = useCallback(async (side: PaneSide, id: string) => {
    for (const candidate of homePathCandidates(host.username)) {
      try { await loadSide(side, id, candidate); if (!mountedRef.current) return; homePathRef.current = candidate; return; }
      catch { /* try the next candidate */ }
    }
    if (mountedRef.current) await loadSide(side, id, '');
  }, [host.username, loadSide]);
  /** First listing of a new SFTP session: back to the saved folder, or start in the home directory. */
  const loadInitialFiles = useCallback(async (id: string) => {
    const saved = savedPaneRef.current ?? {};
    await (saved.path ? loadSide('a', id, saved.path).catch(() => resolveAndLoadHome('a', id)) : resolveAndLoadHome('a', id));
    if (saved.dual && mountedRef.current) {
      const fallback = sftpPathRef.current;
      await (saved.bPath ? loadSide('b', id, saved.bPath).catch(() => loadSide('b', id, fallback)) : loadSide('b', id, fallback));
    }
  }, [loadSide, resolveAndLoadHome]);
  // The server idle-closes SFTP sessions, and restart recovery can leave an old id
  // unusable while the SSH terminal stays attached. Reopen one session and retry a
  // gone operation once, so the file pane heals instead of showing a 409 error.
  const sftpRecoveryRef = useRef<Promise<string | null> | null>(null);
  const reopenSftp = useCallback((): Promise<string | null> => {
    const running = sftpRecoveryRef.current;
    if (running) return running; // concurrent failures share one replacement session
    const promise = (async (): Promise<string | null> => {
      const previous = sftpIdRef.current;
      const created = await client.createSftpSession({ hostId: host.id, rootPath: '/' });
      const id = created.session.id;
      sftpIdRef.current = id;
      if (previous && previous !== id) void client.closeSftpSession(previous).catch(() => undefined);
      if (created.requiresTrust) {
        setSftpTrust({ id, fingerprint: created.fingerprint ?? '' });
        setSftpStatus('SFTP 호스트 키 확인 필요');
        return null;
      }
      sftpReadyIdRef.current = id;
      setSftpTrust(null);
      setSftpId(id);
      return id;
    })();
    sftpRecoveryRef.current = promise;
    const clear = () => { if (sftpRecoveryRef.current === promise) sftpRecoveryRef.current = null; };
    promise.then(clear, clear);
    return promise;
  }, [client, host.id]);
  const runSftpWithId = useCallback(<T,>(id: string, action: (id: string) => Promise<T>): Promise<T> => runWithSftpRecovery(id, action, reopenSftp), [reopenSftp]);
  const runSftpAction = useCallback(<T,>(action: (id: string) => Promise<T>): Promise<T> => {
    const id = sftpIdRef.current;
    if (!id) return Promise.reject(new Error('SFTP 세션이 연결되지 않았습니다'));
    return runSftpWithId(id, action);
  }, [runSftpWithId]);
  const uploadFlow = useMemo(() => createUploadFlow(async (file, overwrite) => {
    const { side, dir } = uploadTarget.current;
    setSftpBusy(true); setSftpError(''); setSftpStatus(`업로드 중 · ${file.name}`); setUploadProgress({ name: file.name, percent: 0 });
    try {
      await runSftpAction(async (id) => {
        await client.sftpUpload(id, joinSftpPath(dir, file.name), file, overwrite, (percent) => setUploadProgress({ name: file.name, percent }));
        await loadSide(side, id, dir);
      });
      notifyRef.current(`업로드 완료 · ${file.name}`);
    }
    catch (error) { setSftpError(describeError(error)); } finally { setSftpBusy(false); setUploadProgress(null); }
  }), [client, loadSide, runSftpAction]);
  const batchUpload = useMemo(() => createBatchUploadFlow<File>(
    (file) => file.name,
    async (file, overwrite) => {
      const { side, dir } = uploadTarget.current;
      setSftpBusy(true); setSftpError(''); setSftpStatus(`업로드 중 · ${file.name}`); setUploadProgress({ name: file.name, percent: 0 });
      try {
        await runSftpAction(async (id) => {
          await client.sftpUpload(id, joinSftpPath(dir, file.name), file, overwrite, (percent) => setUploadProgress({ name: file.name, percent }));
          await loadSide(side, id, dir);
        });
        notifyRef.current(`업로드 완료 · ${file.name}`);
      }
      catch (error) { setSftpError(describeError(error)); } finally { setSftpBusy(false); setUploadProgress(null); }
    },
  ), [client, loadSide, runSftpAction]);

  // Inline text editor: download the file, check it is editable text, then open the modal.
  const openEditor = (side: PaneSide, entry: FileEntry) => {
    const check = canOpenInEditor(entry);
    if (!check.ok) { setSftpError(check.reason); return; }
    const dir = pathRefOf(side).current;
    const fullPath = '/' + joinSftpPath(dir, entry.name);
    setEditor({ side, dir, name: entry.name, fullPath, content: '', loading: true, saving: false, error: '' });
    void (async () => {
      try {
        const blob = await runSftpAction((id) => client.sftpDownload(id, joinSftpPath(dir, entry.name)));
        const buf = new Uint8Array(await blob.arrayBuffer());
        if (!mountedRef.current) return;
        const patch = (delta: Partial<NonNullable<EditorState>>) => setEditor((current) => current && current.fullPath === fullPath ? { ...current, ...delta } : current);
        if (buf.byteLength > MAX_INLINE_EDIT_BYTES) { patch({ loading: false, error: '512 KB 이하의 텍스트 파일만 바로 편집할 수 있습니다.' }); return; }
        if (isLikelyBinary(buf)) { patch({ loading: false, error: '바이너리 파일은 편집기로 열 수 없습니다. 다운로드해 주세요.' }); return; }
        patch({ content: new TextDecoder('utf-8').decode(buf), loading: false });
      } catch (error) {
        if (!mountedRef.current) return;
        setEditor((current) => current && current.fullPath === fullPath ? { ...current, loading: false, error: describeError(error) } : current);
      }
    })();
  };
  const saveEditor = async (nextContent: string) => {
    const current = editor;
    if (!current || current.loading || current.saving) return;
    setEditor((state) => state && state.fullPath === current.fullPath ? { ...state, saving: true, error: '' } : state);
    try {
      await runSftpAction(async (id) => {
        await client.sftpUpload(id, joinSftpPath(current.dir, current.name), new Blob([nextContent], { type: 'text/plain;charset=utf-8' }), true);
        await loadSide(current.side, id, current.dir);
      });
      setEditor((state) => state && state.fullPath === current.fullPath ? { ...state, content: nextContent, saving: false } : state);
      notifyRef.current(`저장했습니다 · ${current.name}`);
    } catch (error) {
      setEditor((state) => state && state.fullPath === current.fullPath ? { ...state, saving: false, error: describeError(error) } : state);
    }
  };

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
    if (search) {
      const results = search.onDidChangeResults(({ resultIndex, resultCount }) => setSearchResult({ index: resultIndex, count: resultCount }));
      cleanups.push(() => results.dispose());
    }
    // 2026-12-05: a finger must reliably scroll the scrollback on a phone —
    // xterm's own iOS touch scroll stutters under the WebGL screen. A locked
    // vertical drag becomes scrollLines() with our own momentum, and while the
    // view sits up the scrollback a '맨 아래' chip offers the bottom.
    cleanups.push(attachTouchScroll(termEl.current, {
      scrollLines: (n) => terminal.scrollLines(n),
      measureLineHeight: () => measureTerminalLineHeight(terminal.element, terminal.rows),
    }));
    {
      const viewport = terminal.element?.querySelector('.xterm-viewport');
      if (viewport instanceof HTMLElement) {
        const onViewportScroll = () => {
          // An alternate buffer (vim, tmux) has no scrollback to jump in.
          const up = terminal.buffer.active.type === 'normal'
            && viewport.scrollTop < viewport.scrollHeight - viewport.clientHeight - 40;
          setTermScrolledUp((current) => (current === up ? current : up));
        };
        viewport.addEventListener('scroll', onViewportScroll, {passive: true});
        cleanups.push(() => viewport.removeEventListener('scroll', onViewportScroll));
      }
    }
    // iOS/iPadOS Korean keyboards do not use composition events; see ios-hangul-input.ts.
    if (isIosDevice() && terminal.element && terminal.textarea) cleanups.push(attachHangulComposer(terminal.element, terminal.textarea, { send: (data) => terminal.input(data, true), modifiersArmed: () => modifierRef.current.armed.ctrl || modifierRef.current.armed.alt }));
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
      const mods = modifierRef.current.armed;
      if (event.type !== 'keydown' || (!mods.ctrl && !mods.alt)) return true;
      if (event.ctrlKey || event.altKey || event.metaKey) { applyModifierBar(EMPTY_MODIFIER_BAR); return true; }
      const res = resolveKeyboardKey(event.key, mods);
      applyModifierBar(afterModifierUse(modifierRef.current));
      const socket = wsRef.current;
      if (res.data !== null && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: { data: res.data } }));
      return res.data !== null;
    });
    const controller = createResizeController({ fit, getSize: () => ({ rows: terminal.rows, cols: terminal.cols }), send: (size) => { const socket = wsRef.current; if (socket?.readyState !== WebSocket.OPEN) return false; socket.send(JSON.stringify({ type: 'resize', data: size })); return true; }, target: termEl.current });
    controller.start(); termRef.current = terminal; ctrlRef.current = controller; searchAddonRef.current = search;
    return () => { for (const cleanup of cleanups) cleanup(); copyTerminalRef.current = () => false; controller.dispose(); closeSocketRef(wsRef); terminal.dispose(); termRef.current = null; ctrlRef.current = null; searchAddonRef.current = null; modifierRef.current = EMPTY_MODIFIER_BAR; };
  }, [terminalKey]);
  useEffect(() => { if (active) requestAnimationFrame(() => ctrlRef.current?.fitNow()); }, [active, sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dockMode]);
  useEffect(() => { const terminal = termRef.current; if (!terminal || terminal.options.fontSize === fontSize) return; terminal.options.fontSize = fontSize; requestAnimationFrame(() => ctrlRef.current?.fitNow()); }, [fontSize]);

  // A bar button sends its own bytes without stealing focus from the terminal,
  // so the on-screen keyboard stays open. Modifiers only prefix software-keyboard
  // keystrokes (handled by the terminal's custom key handler above).
  const pressMobileKey = useCallback((key: MobileKey) => {
    termRef.current?.focus();
    const res = buttonPress(key, modifierRef.current.armed);
    if (res.consumed) applyModifierBar(afterModifierUse(modifierRef.current));
    const socket = wsRef.current;
    if (res.data && socket?.readyState === WebSocket.OPEN) {
      if (!key.repeat) { socket.send(JSON.stringify({ type: 'input', data: { data: res.data } })); return; }
      // Hold-to-repeat: the controller sends the first press itself (start() sends
      // once immediately), then resends the exact same bytes while held; the
      // modifier was spent by that first press, so repeats never re-apply it.
      if (!keyRepeatRef.current) keyRepeatRef.current = createKeyRepeat(REPEAT_DELAY_MS, REPEAT_INTERVAL_MS);
      const data = res.data;
      keyRepeatRef.current.start(() => {
        const repeatSocket = wsRef.current;
        if (repeatSocket?.readyState === WebSocket.OPEN) repeatSocket.send(JSON.stringify({ type: 'input', data: { data } }));
      });
    }
  }, [applyModifierBar]);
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
      await runSftpWithId(id, async (sessionId) => {
        paths.length = 0;
        for (const [index, file] of images.entries()) {
          const name = pasteImageName(file.type, now, index);
          await client.sftpUpload(sessionId, joinSftpPath(PASTE_IMAGE_DIR, name), file, false, (percent) => setUploadProgress({ name, percent }));
          paths.push(`/${PASTE_IMAGE_DIR}/${name}`);
        }
      });
      if (mountedRef.current) setUploadProgress(null);
      if (!mountedRef.current) return;
      termRef.current?.paste(`${paths.join(' ')} `);
      termRef.current?.focus();
      notifyRef.current(`이미지 업로드 완료 · ${paths[0]}${paths.length > 1 ? ` 외 ${paths.length - 1}개` : ''}`);
    } catch (error) {
      notifyRef.current(`이미지를 올리지 못했습니다 · ${describeError(error)}`);
    } finally {
      if (temporary) void client.closeSftpSession(temporary).catch(() => undefined);
    }
  }, [client, host.id, runSftpWithId]);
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
  const tapMobileModifier = useCallback((name: 'ctrl' | 'alt') => {
    applyModifierBar(tapModifier(modifierRef.current, name, performance.now()));
    termRef.current?.focus();
  }, [applyModifierBar]);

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
    socket.onopen = () => { const wasReconnect = attemptRef.current > 0; if (wasReconnect) notifyRef.current('다시 연결되었습니다'); attemptRef.current = 0; autoRecreateRef.current = false; heartbeat.start(); setSshState('attached'); setSshStatus('SSH 연결됨'); termRef.current?.reset(); termRef.current?.writeln(`[${hostNameRef.current} 연결됨]`); ctrlRef.current?.sendNow();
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
      } catch (error) { if (mountedRef.current) { setSshState('error'); setSshStatus(`SSH · ${describeError(error)}`); } }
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
  const approveTrust = async () => { if (!pendingTrust) return; await sshRunner.run(async () => { try { const originalId = await trustPendingSession(client, pendingTrust); sessionIdRef.current = originalId; if (!mountedRef.current) { closeRemoteSessionOnce(originalId, closedSshSessionIdsRef.current, (id) => client.closeSession(id)); return; } setSessionId(originalId); setPendingTrust(null); setSshState('ready'); await attachSession(originalId); } catch (error) { if (mountedRef.current) { setSshState('error'); setSshStatus(`SSH · ${describeError(error)}`); } } }); };

  const connectSftp = useCallback(async () => {
    if (sftpBusy || sftpIdRef.current) return; setSftpBusy(true); setSftpError(''); setSftpStatus('SFTP 연결 중…');
    try { const result = await client.createSftpSession({ hostId: host.id, rootPath: '/' }); sftpIdRef.current = result.session.id;
      if (!mountedRef.current) { closeRemoteSessionOnce(result.session.id, closedSftpSessionIdsRef.current, (id) => client.closeSftpSession(id)); return; }
      if (result.requiresTrust) { setSftpTrust({ id: result.session.id, fingerprint: result.fingerprint ?? '' }); setSftpStatus('SFTP 호스트 키 확인 필요'); }
      else { setSftpId(result.session.id); await loadInitialFiles(result.session.id); }
    } catch (error) { if (mountedRef.current) { setSftpError(describeError(error)); setSftpStatus('SFTP를 사용할 수 없음'); } } finally { if (mountedRef.current) setSftpBusy(false); }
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
  const approveSftpTrust = async () => { if (!sftpTrust) return; setSftpBusy(true); setSftpError(''); try { await client.trustSftpSession(sftpTrust.id); sftpIdRef.current = sftpTrust.id; if (!mountedRef.current) { closeRemoteSessionOnce(sftpTrust.id, closedSftpSessionIdsRef.current, (id) => client.closeSftpSession(id)); return; } setSftpId(sftpTrust.id); setSftpTrust(null); await loadInitialFiles(sftpTrust.id); } catch (error) { if (mountedRef.current) setSftpError(describeError(error)); } finally { if (mountedRef.current) setSftpBusy(false); } };
  const runSftp = async (action: (id: string) => Promise<void>) => { setSftpBusy(true); setSftpError(''); try { await runSftpAction(action); } catch (error) { setSftpError(describeError(error)); } finally { setSftpBusy(false); } };
  const navigate = (side: PaneSide, path: string) => { setFileFilters((current) => ({ ...current, [side]: '' })); if (sftpId) void runSftp((id) => loadSide(side, id, path)); };
  // Jump to the user's home directory: the cached guess, or resolve it live (and reset the filter).
  const goHome = (side: PaneSide) => {
    if (homePathRef.current) { navigate(side, homePathRef.current); return; }
    setFileFilters((current) => ({ ...current, [side]: '' }));
    void runSftp((id) => resolveAndLoadHome(side, id));
  };
  // Types `cd '<path>'` into the SSH terminal so it follows the file pane's folder.
  const sendCdToTerminal = (sftpDir: string) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'input', data: { data: `${cdCommandForSftpPath(sftpDir)}\n` } }));
    termRef.current?.focus();
    notifyRef.current(`터미널 이동 · ${sftpDir ? `/${sftpDir}` : '/'}`);
  };
  const runPrompt = async () => { if (!prompt || !sftpId || !promptValue.trim()) return; const value = promptValue.trim(); const side = prompt.side; const dir = pathRefOf(side).current; await runSftp(async (id) => { if (prompt.mode === 'mkdir') await client.sftpMkdir(id, joinSftpPath(dir, value)); else await client.sftpRename(id, joinSftpPath(dir, prompt.from), joinSftpPath(dir, value)); await loadSide(side, id, dir); notifyRef.current(prompt.mode === 'mkdir' ? '폴더를 만들었습니다' : '이름을 변경했습니다'); }); setPrompt(null); };
  const confirmDelete = async () => { if (!confirm || !sftpId) return; const side = confirm.side; const dir = pathRefOf(side).current; await runSftp(async (id) => { const path = joinSftpPath(dir, confirm.name); if (confirm.kind === 'dir') await client.sftpDeleteDir(id, path); else await client.sftpDeleteFile(id, path); await loadSide(side, id, dir); notifyRef.current('삭제했습니다'); }); setConfirm(null); };
  const selectUpload = async (event: ChangeEvent<HTMLInputElement>, side: PaneSide) => { const file = event.target.files?.[0]; event.target.value = ''; if (!file || !sftpId) return; const dir = pathRefOf(side).current; uploadTarget.current = { side, dir }; const result = await uploadFlow.select(filesRefOf(side).current.map((entry) => entry.name), file); if (result.overwrite) setOverwriteName(file.name); };
  const download = async (name: string, side: PaneSide) => {
    if (!sftpId) return; const dir = pathRefOf(side).current;
    // Big files go through the browser's own download manager (streamed, native progress).
    const size = filesRefOf(side).current.find((entry) => entry.name === name)?.size;
    if (shouldStreamDownload(size, resolveConfig().mode)) {
      // Probe first: a dead session would otherwise stream a JSON 409 into the download.
      try {
        const id = await runSftpAction(async (sessionId) => { await client.sftpStat(sessionId, joinSftpPath(dir, name)); return sessionId; });
        const anchor = document.createElement('a'); anchor.href = client.sftpDownloadUrl(id, joinSftpPath(dir, name)); anchor.download = name; anchor.click();
      } catch (error) { setSftpError(describeError(error)); }
      return;
    }
    await runSftp(async (id) => { const blob = await client.sftpDownload(id, joinSftpPath(dir, name)); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }); };
  const toggleDual = () => {
    const next = !dual;
    setDual(next);
    if (next && sftpId && bFilesRef.current.length === 0) void runSftp((id) => loadSide('b', id, sftpPathRef.current));
  };
  const moveEntry = async (side: PaneSide, entry: FileEntry) => {
    if (!sftpId) return;
    const dest = otherSide(side);
    const plan = planMove(pathRefOf(side).current, pathRefOf(dest).current, { name: entry.name, type: entry.type }, filesRefOf(dest).current.map((e) => e.name));
    if (!plan.ok) { setSftpError(plan.reason === 'same-dir' ? '두 창의 경로가 같아 이동할 수 없습니다.' : '디렉터리를 자기 자신 하위로 이동할 수 없습니다.'); return; }
    await runSftp(async (id) => {
      await client.sftpRename(id, plan.from, plan.to);
      await Promise.all([loadSide(side, id, pathRefOf(side).current), loadSide(dest, id, pathRefOf(dest).current)]);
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
    else if (action === 'edit') { if (target) openEditor(side, target); }
    else if (action === 'rename') { if (target) { setPromptValue(name); setPrompt({ mode: 'rename', from: name, side }); } }
    else if (action === 'copy-path') { const fullPath = '/' + joinSftpPath(pathRefOf(side).current, name); void copyText(fullPath).then((ok) => notifyRef.current(ok ? '경로를 복사했습니다' : '복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요')); }
    else if (action === 'cd-here') { if (target && target.type === 'directory') sendCdToTerminal(joinSftpPath(pathRefOf(side).current, name)); }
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
    await runSftp(async (id) => {
      for (const item of items) {
        const path = joinSftpPath(dir, item.name);
        try { if (item.kind === 'dir') await client.sftpDeleteDir(id, path); else await client.sftpDeleteFile(id, path); outcome.deleted.push(item.name); }
        catch (error) { outcome.failed.push({ name: item.name, message: describeError(error) }); }
      }
      await loadSide(side, id, dir);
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
    await runSftp(async (id) => {
      for (const step of plan.moves) await client.sftpRename(id, step.from, step.to);
      await Promise.all([loadSide(side, id, pathRefOf(side).current), loadSide(dest, id, pathRefOf(dest).current)]);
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
  // A snippet types its command into the SSH terminal; autoRun adds the final Enter.
  const sendSnippet = (data: string, name: string) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'input', data: { data } }));
    setSnippetOpen(false);
    requestAnimationFrame(() => termRef.current?.focus());
    notifyRef.current(`스니펫 · ${name}`);
  };
  // Ctrl/Cmd+Shift+P opens the snippet palette from anywhere in the workspace, including inside
  // the xterm terminal — a capture-phase window listener that swallows the key before the shell sees it.
  useEffect(() => {
    if (!active || sshState !== 'attached') return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'p') return;
      // Skip while any dialog is open (including the palette itself): Esc and its own buttons close those.
      if (snippetOpen || pendingTrust || sftpTrust || textView !== null || prompt !== null || confirm !== null || overwriteName !== null || contextMenu !== null || bulkDelete !== null || batchConflicts !== null || editor !== null) return;
      event.preventDefault();
      event.stopPropagation();
      setSnippetOpen(true);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, sshState, snippetOpen, pendingTrust, sftpTrust, textView, prompt, confirm, overwriteName, contextMenu, bulkDelete, batchConflicts, editor]);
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
    const displayed = side === 'a' ? displayedA : displayedB;
    const fileFilter = side === 'a' ? fileFilters.a : fileFilters.b;
    const sel = selOf(side);
    const selCount = sel.selected.size;
    const goto = (p: string) => navigate(side, p);
    const pathDraft = pathDrafts[side];
    const displayPath = path === '' ? '/' : `/${path}`;
    const crumbs = sftpBreadcrumbs(path);
    const startPathEdit = () => setPathDrafts((current) => ({ ...current, [side]: displayPath }));
    // Enter commits a typed path ("/etc", "etc", "/etc/" all work); Escape reverts.
    const commitPath = () => {
      const raw = pathDrafts[side];
      if (raw === null) return;
      setPathDrafts((current) => ({ ...current, [side]: null }));
      const trimmed = raw.trim();
      if (!sftpId || trimmed === '' || trimmed === displayPath) return;
      // `~` and `~/sub` are typed against the user's home directory (cached guess, else the first candidate).
      const expanded = expandTildePath(trimmed, homePathRef.current || homePathCandidates(host.username)[0] || '');
      let target: string;
      try { target = normalizeSftpPath(expanded.replace(/^\/+/, '')); }
      catch (error) { setSftpError(describeError(error)); return; }
      if (target !== path) navigate(side, target);
    };
    const summary = summarizeSelection(displayed, sel.selected);
    const sortMark = (key: SortKey) => sortKey === key ? (sortDir === 'asc' ? '▲' : '▼') : '';
    const ariaSort = (key: SortKey) => sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
    const allSelected = displayed.length > 0 && selCount === displayed.length;
    return <>
      <div className="rd-path-row">
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={!path || sftpBusy} onClick={() => goto(parentSftpPath(path))} aria-label="상위 폴더" title="상위 폴더"><IconUp /></Button>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={!sftpId || sftpBusy} onClick={() => void goHome(side)} aria-label="홈 폴더로 이동" title="홈 폴더로 이동 (~)"><IconHome size={14} /></Button>
        {pathDraft === null
          ? <>
            <nav className="rd-breadcrumbs" aria-label="SFTP 경로" onClick={(event) => { if (event.target === event.currentTarget) startPathEdit(); }}>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return <span className="rd-crumb-seg" key={crumb.path || '/'}>
                  {index > 0 && <span className="rd-crumb-sep" aria-hidden="true">/</span>}
                  <button type="button" className={`rd-crumb${last ? ' is-current' : ''}`} aria-current={last ? 'location' : undefined} title={crumb.path ? `/${crumb.path}` : '/'} onClick={() => goto(crumb.path)}>{crumb.label}</button>
                </span>;
              })}
            </nav>
            <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label="경로 직접 입력" title="경로 직접 입력" onClick={startPathEdit}><IconEdit size={13} /></Button>
          </>
          : <input className="rd-path-input" type="text" aria-label="SFTP 경로" spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={sftpBusy || !sftpId} value={pathDraft ?? displayPath} autoFocus
            onChange={(event) => setPathDrafts((current) => ({ ...current, [side]: event.target.value }))}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitPath(); } else if (event.key === 'Escape') { event.preventDefault(); setPathDrafts((current) => ({ ...current, [side]: null })); } }}
            onBlur={commitPath} />}
      </div>
      <div className="rd-file-tools">
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={() => goto(path)} aria-label="파일 새로고침" title="새로고침"><IconRefresh /></Button>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={() => { setPromptValue(''); setPrompt({ mode: 'mkdir', side }); }} aria-label="새 폴더" title="새 폴더"><IconFolderPlus /></Button>
        <label className="icon rd-tool rd-upload" title="업로드" aria-label="업로드"><IconUpload /><input type="file" aria-label="업로드할 파일 선택" disabled={sftpBusy} onChange={(event) => void selectUpload(event, side)} /></label>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sshState !== 'attached' || !sftpId} aria-label="터미널에서 현재 폴더로 이동" title="터미널을 현재 폴더로 이동 (cd)" onClick={() => sendCdToTerminal(path)}><IconTerminal size={14} /></Button>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-pressed={showHidden} active={showHidden} aria-label="숨김 파일 표시" title={showHidden ? '숨김 파일(.으로 시작) 숨기기' : '숨김 파일(.으로 시작) 표시'} onClick={() => setShowHidden((current) => !current)}>{showHidden ? <IconEye size={14} /> : <IconEyeOff size={14} />}</Button>
        {withGlobalControls && <span className="rd-tool-group rd-desk-only"><span className="rd-tool-sep" aria-hidden="true" />
          <Button iconOnly size="sm" variant="ghost" className="rd-tool" active={dual} aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={toggleDual}><IconColumns /></Button>
          {dockAvailable && <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로'} title={dockMode === 'right' ? '파일 창을 터미널 아래로 이동' : '파일 창을 터미널 왼쪽으로 이동'} onClick={toggleDock}>{dockMode === 'right' ? <IconDockBottom /> : <IconDockLeft />}</Button>}
          <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label="SFTP 접기" aria-expanded={!sftpCollapsed} title="파일 창 접기" onClick={toggleSftpCollapsed}><IconChevronDown /></Button>
        </span>}
      </div>
      <div className="rd-file-filter-row">
        <input type="search" className="rd-file-filter" aria-label="현재 폴더 파일 필터" placeholder="파일 필터…" spellCheck={false} autoComplete="off" value={fileFilter} onChange={(event) => setFileFilters((current) => ({ ...current, [side]: event.target.value }))} />
      </div>
      <div className="rd-file-head" role="row">
        <span className="rd-check"><input type="checkbox" aria-label="전체 선택" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selCount > 0 && !allSelected; }} disabled={displayed.length === 0} onChange={() => setSelOf(side)(allSelected ? clearSelection() : selectAll(displayed.map((entry) => entry.name)))} /></span>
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
        {displayed.map((entry) => {
          const selected = sel.selected.has(entry.name);
          const isDir = entry.type === 'directory';
          const mtime = formatMtime(entry.mtime);
          const size = isDir ? '' : formatSize(entry.size);
          return <li className="rd-file-row" key={`${side}/${entry.name}`} role="option" aria-selected={selected} tabIndex={0} title={[entry.name, mtime, isDir ? '폴더' : size].filter(Boolean).join(' · ')}
            onClick={(event) => { if (isCoarsePointer() && isDir && !event.ctrlKey && !event.metaKey && !event.shiftKey) { setContextMenu(null); openEntry(side, entry); return; } selectRow(event, side, entry.name); }}
            onDoubleClick={() => openEntry(side, entry)} onContextMenu={(event) => openContextMenu(event, side, entry)} onKeyDown={(event) => rowKeyDown(event, side, entry)}>
            <span className="rd-check" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`${entry.name} 선택`} checked={selected} onChange={() => setSelOf(side)(selectEntry(namesOf(side), entry.name, { additive: true }, selOf(side)))} /></span>
            <span className="rd-file-name">{isDir ? <IconFolder /> : <IconFile />}<span className="rd-file-text"><span className="rd-file-label">{entry.name}</span><span className="rd-file-sub">{[mtime, isDir ? '폴더' : size].filter(Boolean).join(' · ')}</span></span></span>
            <span className="meta rd-col-mtime">{mtime}</span>
            <span className="meta rd-col-size">{size}</span>
            <Button iconOnly variant="ghost" size="sm" className="rd-row-more" aria-label={`${entry.name} 메뉴`} aria-haspopup="menu" onClick={(event) => openRowMenu(event, side, entry)}><IconMore /></Button>
          </li>;
        })}
        {displayed.length === 0 && <li className="rd-empty-state">{files.length === 0 ? '빈 폴더입니다. 파일을 끌어다 놓으면 업로드됩니다.' : '필터와 일치하는 항목이 없습니다.'}</li>}
      </ul>
      <div className="rd-file-status" role="status">{selCount > 0
        ? <><span className="rd-status-text">{summary.count}개 선택{summary.files > 0 ? ` · ${formatSize(summary.bytes)}` : ''}</span><span className="rd-status-actions"><Button size="sm" disabled={sftpBusy || summary.files === 0} onClick={() => downloadSelection(side)}>다운로드</Button>{dual && <Button size="sm" disabled={sftpBusy} onClick={() => void moveSelection(side)}>다른 창으로</Button>}<Button variant="danger" size="sm" disabled={sftpBusy} onClick={() => deleteSelection(side)}>삭제</Button><Button size="sm" onClick={() => setSelOf(side)(clearSelection())}>해제</Button></span></>
        : <><span className="rd-status-text">{listingSummary(files)}{displayed.length !== files.length ? ` · 표시 ${displayed.length} / 전체 ${files.length}` : ''}</span><span className={`rd-status-busy${sftpBusy ? ' is-busy' : ''}`}>{sftpBusy ? sftpStatus.startsWith('업로드') ? sftpStatus : '작업 중…' : ''}</span></>}</div>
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
  // Severity of the connection-state segment in the bottom bar; 'idle' stays uncolored.
  const statusTone = sshState === 'attached' || sshState === 'ready' ? 'ok' : sshState === 'connecting' || sshState === 'reconnecting' || sshState === 'trust' ? 'warn' : sshState === 'error' || sshState === 'disconnected' || sshState === 'ended' ? 'danger' : undefined;
  return <section id={`${tab.id}-panel`} role="tabpanel" className="rd-workspace" aria-label={`${tab.label} 작업 공간`} hidden={!active} data-workspace-id={tab.id}>
    <div className="rd-workspace-toolbar"><div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div>{sshState !== 'attached' && <span className={`rd-state rd-state--${sshState}`}>{sshStatus}</span>}{reconnectLabel(sshState) && <Button size="sm" className="rd-reconnect" onClick={manualReconnect}>{reconnectLabel(sshState)}</Button>}<button className="rd-font-btn" title="터미널 내용 검색 (Ctrl+F)" onClick={() => setSearchOpen(true)}>검색</button><button className="rd-font-btn" disabled={sshState !== 'attached'} title="명령어 스니펫 (Ctrl+Shift+P)" onClick={() => setSnippetOpen(true)}>스니펫</button><span className="rd-clip-controls" role="group" aria-label="터미널 클립보드"><button className="rd-font-btn" title="선택한 내용 복사 · 선택이 없으면 터미널 내용을 글자로 열어 고를 수 있습니다" onClick={copyFromTerminal}>복사</button><button className="rd-font-btn" title="클립보드 붙여넣기 · 이미지는 서버에 올린 뒤 경로를 입력합니다" onClick={() => void pasteClipboard()}>붙여넣기</button></span><span className="rd-font-controls" role="group" aria-label="터미널 글자 크기"><button className="rd-font-btn" aria-label="글자 작게" disabled={fontSize <= FONT_MIN} onClick={() => onFontStep?.(-1)}>A−</button><span className="rd-font-size" aria-live="polite">{fontSize}</span><button className="rd-font-btn" aria-label="글자 크게" disabled={fontSize >= FONT_MAX} onClick={() => onFontStep?.(1)}>A+</button></span><span className="rd-tool-group rd-desk-only">{sftpCollapsed && <button className="rd-font-btn" aria-expanded={false} aria-label="SFTP 펼치기" title="파일 창 펼치기" onClick={toggleSftpCollapsed}>SFTP 펼치기</button>}<button className="rd-font-btn" aria-label={sshCollapsed ? 'SSH 펼치기' : 'SSH 접기'} aria-expanded={!sshCollapsed} title={sshCollapsed ? '터미널 펼치기' : '터미널 접기'} onClick={toggleSshCollapsed}>{sshCollapsed ? 'SSH 펼치기' : 'SSH 접기'}</button></span></div>
    {pendingTrust && <div className="rd-trust" role="alert"><strong>SSH 호스트 키를 확인해 주세요.</strong><code>{pendingTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={() => void approveTrust()}>신뢰하고 기존 세션 연결</Button></div>}
    {searchOpen && <div className="rd-term-search" role="search"><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input ref={searchInputRef} type="search" aria-label="터미널 내용 검색" placeholder="터미널 내용 검색" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); findInTerminal(event.shiftKey ? 'previous' : 'next'); } else if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } }} /></label><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchCaseSensitive} aria-label="대소문자 구분" title="대소문자 구분" onClick={() => setSearchCaseSensitive((v) => !v)}>Aa</button><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchRegex} aria-label="정규식 검색" title="정규식 검색" onClick={() => setSearchRegex((v) => !v)}>.*</button><button className="rd-font-btn" aria-label="이전 일치" onClick={() => findInTerminal('previous')}>이전</button><button className="rd-font-btn" aria-label="다음 일치" onClick={() => findInTerminal('next')}>다음</button>{searchQuery.trim() !== '' && searchResult && <span className="rd-term-search-count" aria-live="polite">{searchResult.count > 0 ? `${searchResult.index + 1}/${searchResult.count}` : '0건'}</span>}<button className="rd-font-btn" aria-label="검색 닫기" onClick={closeSearch}>닫기</button></div>}
    <div className="rd-mobile-segments" role="tablist" aria-label={`${host.name} 작업 보기`} data-glass-host onKeyDown={segmentKeyDown}><GlassLens value={mobileView} /><button id={`${tab.id}-terminal-tab`} role="tab" aria-selected={mobileView === 'terminal'} aria-controls={terminalPanelId} tabIndex={mobileView === 'terminal' ? 0 : -1} onClick={() => { setCollapsedPanes(EXPANDED_PANES); setMobileView('terminal'); }}>{mobileView === 'terminal' && <span data-glass-highlight aria-hidden="true" />}<span>터미널</span></button><button id={`${tab.id}-files-tab`} role="tab" aria-selected={mobileView === 'files'} aria-controls={filesPanelId} tabIndex={mobileView === 'files' ? 0 : -1} onClick={() => { setCollapsedPanes(EXPANDED_PANES); setMobileView('files'); }}>{mobileView === 'files' && <span data-glass-highlight aria-hidden="true" />}<span>파일</span></button></div>
    <div className="rd-mobile-keys" role="toolbar" aria-label={`${host.name} 특수 키`} data-active={mobileView}>
      <div className="rd-mobile-keys-row">
        <button type="button" aria-pressed={modBar.armed.ctrl} className={`rd-mkey rd-mkey--mod${modBar.armed.ctrl ? ' is-active' : ''}${modBar.locked.ctrl ? ' is-locked' : ''}`} title={modBar.locked.ctrl ? 'Ctrl 고정됨 (누르면 해제)' : 'Ctrl (다음 키에 적용 · 두 번 누르면 고정)'} onPointerDown={(event) => { event.preventDefault(); tapMobileModifier('ctrl'); }}>Ctrl</button>
        <button type="button" aria-pressed={modBar.armed.alt} className={`rd-mkey rd-mkey--mod${modBar.armed.alt ? ' is-active' : ''}${modBar.locked.alt ? ' is-locked' : ''}`} title={modBar.locked.alt ? 'Alt 고정됨 (누르면 해제)' : 'Alt (다음 키에 적용 · 두 번 누르면 고정)'} onPointerDown={(event) => { event.preventDefault(); tapMobileModifier('alt'); }}>Alt</button>
        {MOBILE_KEY_ROWS[0].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className="rd-mkey" onPointerDown={(event) => { event.preventDefault(); pressMobileKey(key); }}>{key.label}</button>)}
        <button type="button" title="터미널 내용 복사" aria-label="터미널 내용 복사" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={copyFromTerminal}>복사</button>
        <button type="button" title="클립보드 붙여넣기 (이미지 포함)" aria-label="클립보드 붙여넣기" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={() => void pasteClipboard()}>붙임</button>
      </div>
      <div className="rd-mobile-keys-row">
        {MOBILE_KEY_ROWS[1].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className={`rd-mkey${MOBILE_ARROW_IDS.has(key.id) ? ' rd-mkey--arrow' : ''}`} onPointerDown={(event) => { event.preventDefault(); pressMobileKey(key); }} onPointerUp={stopKeyRepeat} onPointerCancel={stopKeyRepeat} onPointerLeave={stopKeyRepeat}>{key.label}</button>)}
      </div>
    </div>
    <div className="rd-split" data-mobile-view={mobileView} data-ssh-collapsed={sshCollapsed} data-sftp-collapsed={sftpCollapsed} data-dock={dockMode}>
      <div id={terminalPanelId} role="tabpanel" className="rd-terminal-pane" aria-label={`${host.name} 터미널`} data-collapsed={sshCollapsed} data-slim={!sshCollapsed}><div className="rd-terminal-title"><span>SSH 터미널</span><span className="rd-pane-title-actions">{sftpCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SFTP 창 펼치기" title="파일 창 펼치기" onClick={toggleSftpCollapsed}>SFTP 펼치기</button>}<button className="rd-pane-collapse" aria-label={`SSH ${sshCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sshCollapsed} onClick={toggleSshCollapsed}>{sshCollapsed ? '펼치기' : '접기'}</button></span></div><div className="rd-terminal-stage"><div className="rd-terminal-wrap" ref={termEl} />{termScrolledUp && <button type="button" className="rd-term-jump" aria-label="스크롤백 맨 아래로" title="가장 최근 출력으로 이동" onClick={() => termRef.current?.scrollToBottom()}>맨 아래 ↓</button>}{overlay && <div className="rd-term-overlay" data-tone={overlay.tone}><div className="rd-term-overlay-card" role="status" aria-live="polite">{overlay.tone === 'progress' && <span className="rd-term-overlay-spinner" aria-hidden="true" />}<strong>{overlay.title}</strong>{overlay.detail && <span className="rd-term-overlay-detail">{overlay.detail}</span>}{overlay.action && <Button size="sm" onClick={manualReconnect}>{overlay.action}</Button>}</div></div>}</div><dl className="rd-term-status" aria-label="서버 정보">{[...terminalStatusSegments(host, { status: sshStatus, sessionId: sessionId || null, latencyMs }), ...(metrics ? metricsSegments(metrics) : [])].map((segment) => <div className="rd-term-status-item" key={segment.label} title={segment.detail ?? segment.label} data-tone={segment.label === '상태' ? statusTone : segment.tone}><dt aria-label={segment.label}>{segment.short}</dt><dd>{segment.value}</dd></div>)}</dl></div>
      {!sftpCollapsed && !sshCollapsed && (dockMode === 'right'
        ? <div className="rd-divider rd-divider--v" role="separator" aria-label="터미널과 SFTP 패널 너비" aria-orientation="vertical" aria-valuemin={MIN_SFTP_WIDTH} aria-valuemax={Math.max(MIN_SFTP_WIDTH, containerWidth)} aria-valuenow={sftpWidth} tabIndex={0} onPointerDown={startDragW} onPointerMove={dragW} onPointerUp={stopDragW} onPointerCancel={stopDragW} onKeyDown={resizeWidthWithKeyboard} />
        : <div className="rd-divider" role="separator" aria-label="SSH와 SFTP 패널 높이" aria-orientation="horizontal" aria-valuemin={MIN_SFTP_HEIGHT} aria-valuemax={MAX_SFTP_HEIGHT} aria-valuenow={sftpHeight} tabIndex={0} onPointerDown={startDrag} onPointerMove={drag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onKeyDown={resizeWithKeyboard} />)}
      <aside id={filesPanelId} role="tabpanel" className="rd-sftp-pane" aria-label={`${host.name} SFTP 파일`} data-collapsed={sftpCollapsed} data-slim={Boolean(sftpId) && !sftpCollapsed && !dual && !(sshCollapsed && dockMode === 'right')} style={!sftpCollapsed && !sshCollapsed ? (dockMode === 'right' ? { width: sftpWidth } : { height: sftpHeight }) : undefined}><div className="rd-pane-title"><span>SFTP</span><span className="rd-pane-title-actions"><span className={sftpError ? 'error' : ''}>{sftpBusy ? (uploadProgress ? `업로드 ${uploadProgress.percent}% · ${uploadProgress.name}` : '작업 중…') : sftpStatus}</span><button className="rd-pane-collapse" aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={toggleDual}>분할</button>{dockAvailable && <button className="rd-pane-collapse" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로'} onClick={toggleDock}>{dockMode === 'right' ? '아래로' : '왼쪽으로'}</button>}{sshCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SSH 창 펼치기" title="터미널 창 펼치기" onClick={toggleSshCollapsed}>SSH 펼치기</button>}<button className="rd-pane-collapse" aria-label={`SFTP ${sftpCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sftpCollapsed} onClick={toggleSftpCollapsed}>{sftpCollapsed ? '펼치기' : '접기'}</button></span></div><div className="rd-sftp-body">
        {sftpTrust && <div className="rd-trust compact-trust" role="alert"><span>SFTP 키 확인</span><code>{sftpTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={() => void approveSftpTrust()}>신뢰</Button></div>}
        {sftpError && !sftpId && <div className="rd-sftp-unavailable" role="status">파일 패널만 사용할 수 없습니다.<br />{sftpError}<Button size="sm" onClick={() => void connectSftp()}>다시 시도</Button></div>}
        {sftpError && sftpId && <div className="rd-sftp-error" role="alert"><span>{sftpError}</span><Button iconOnly variant="ghost" size="sm" aria-label="오류 닫기" onClick={() => setSftpError('')}><IconClose size={14} /></Button></div>}
        {!sftpId && !sftpTrust && !sftpError && <div className="rd-empty-state">연결하면 이 서버의 파일을 함께 볼 수 있습니다.</div>}
        {sftpId && (dual ? <div className="rd-sftp-duo" ref={duoRef}><div className="rd-sftp-col" style={{ flexGrow: split, flexBasis: 0 }}>{renderBrowser('a', false)}</div><div className="rd-sftp-vdivider" role="separator" aria-orientation="vertical" aria-label="두 파일 창 너비 조절" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split * 100)} tabIndex={0} onPointerDown={startSplitDrag} onPointerMove={moveSplitDrag} onPointerUp={endSplitDrag} onPointerCancel={endSplitDrag} onKeyDown={splitKey} /><div className="rd-sftp-col" style={{ flexGrow: 1 - split, flexBasis: 0 }}>{renderBrowser('b', false)}</div></div> : <div className="rd-sftp-col">{renderBrowser('a', true)}</div>)}
      </div></aside>
    </div>
    {textView !== null && <Dialog label="터미널 내용 복사" onCancel={closeTextView}><div className="rd-textview"><p className="rd-textview-hint">복사할 부분을 선택한 뒤 ‘복사’를 누르세요. 선택하지 않으면 전체를 복사합니다.</p><textarea ref={textViewRef} className="rd-textview-text" readOnly spellCheck={false} wrap="off" value={textView} aria-label="터미널 내용" /><div className="rd-modal-actions"><Button  onClick={closeTextView}>닫기</Button><Button variant="primary" onClick={copyTextView}>복사</Button></div></div></Dialog>}
    {prompt && <Dialog light small label={prompt.mode === 'mkdir' ? '새 폴더 이름' : '이름 변경'} onCancel={() => setPrompt(null)}><label>{prompt.mode === 'mkdir' ? '새 폴더 이름' : '새 이름'}<input value={promptValue} onChange={(event) => setPromptValue(event.target.value)} /></label><div className="rd-modal-actions"><Button  onClick={() => setPrompt(null)}>취소</Button><Button variant="primary" disabled={!promptValue.trim()} onClick={() => void runPrompt()}>확인</Button></div></Dialog>}
    {confirm && <Dialog light small label="삭제 확인" onCancel={() => setConfirm(null)}><p><strong>{confirm.name}</strong>을(를) 삭제할까요? {confirm.kind === 'dir' && '빈 폴더만 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><Button  onClick={() => setConfirm(null)}>취소</Button><Button variant="danger" onClick={() => void confirmDelete()}>삭제</Button></div></Dialog>}
    {overwriteName && <Dialog light small label="덮어쓰기 확인" onCancel={() => { uploadFlow.cancel(); setOverwriteName(null); }}><p><strong>{overwriteName}</strong> 파일을 덮어쓸까요?</p><div className="rd-modal-actions"><Button  onClick={() => { uploadFlow.cancel(); setOverwriteName(null); }}>취소</Button><Button variant="danger" onClick={() => { setOverwriteName(null); void uploadFlow.confirm(); }}>덮어쓰기</Button></div></Dialog>}
    {contextMenu && (() => { const target = entryOf(contextMenu.side, contextMenu.name); if (!target) return null; const sel = selOf(contextMenu.side); const items = contextMenuItems({ entry: { name: target.name, type: target.type }, selectionCount: Math.max(1, sel.selected.size), dual }); return <div className="rd-context-menu" role="menu" style={{ left: Math.max(8, Math.min(contextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 184)), top: Math.max(8, Math.min(contextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 8 - items.length * 32)) }}>{items.map((item) => <button role="menuitem" key={item.id} className={item.danger ? 'danger' : ''} onClick={() => runContextAction(item.id)}>{item.label}</button>)}</div>; })()}
    {bulkDelete && <Dialog light small label="삭제 확인" onCancel={() => setBulkDelete(null)}><p><strong>{bulkDelete.items.length}개</strong> 항목을 삭제할까요? {bulkDelete.items.some((item) => item.kind === 'dir') && '빈 폴더는 비어 있어야 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><Button  onClick={() => setBulkDelete(null)}>취소</Button><Button variant="danger" onClick={() => void confirmBulkDelete()}>삭제</Button></div></Dialog>}
    {snippetOpen && <SnippetPalette onRun={sendSnippet} onClose={() => { setSnippetOpen(false); requestAnimationFrame(() => termRef.current?.focus()); }} />}
    {toast && <div className="rd-toast" role="status" aria-live="polite">{toast}</div>}
    {editor && <SftpEditorModal filePath={editor.fullPath} fileName={editor.name} initialContent={editor.content} loading={editor.loading} saving={editor.saving} error={editor.error} onSave={saveEditor} onClose={() => setEditor(null)} />}
    {batchConflicts && <Dialog light small label="덮어쓰기 확인" onCancel={() => { batchUpload.cancel(); setBatchConflicts(null); }}><p>이미 존재하는 파일 <strong>{batchConflicts.length}개</strong>를 덮어쓸까요?</p><ul className="rd-conflict-list">{batchConflicts.map((name) => <li key={name}>{name}</li>)}</ul><div className="rd-modal-actions"><Button  onClick={() => { batchUpload.cancel(); setBatchConflicts(null); }}>그만두기</Button><Button variant="danger" onClick={() => { setBatchConflicts(null); void batchUpload.confirmAll(); }}>덮어쓰기</Button></div></Dialog>}
  </section>;
}
