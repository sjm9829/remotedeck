import { terminalTheme } from './theme.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { Host, HostMetrics, PaneLinkGroupSnapshot, PaneLinkPermission } from '@remotedeck/types';
import { resolveConfig } from './config.js';
import { createResizeController, type ResizeController } from './terminal-controller.js';
import { adoptSocket, closeSocketRef } from './socket-slot.js';
import { createExclusiveRunner } from './async-guard.js';
import { createUploadFlow } from './upload-flow.js';
import { trustPendingSession, type PendingSshTrust } from './ssh-trust-flow.js';
import { MAX_AUTO_ATTEMPTS, backoffMs, classifyClose, isSessionGoneError, isTerminalSessionState } from './reconnect-policy.js';
import { createHeartbeat } from './heartbeat.js';
import { type WorkspaceTab } from './workspace-tabs.js';
import { TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK, loadDock, saveDock, type SftpDock } from './terminal-prefs.js';
import { attachTouchScroll, measureTerminalLineHeight } from './terminal-touch-scroll.js';
import { terminalStatusSegments } from './terminal-status.js';
import { metricsSegments } from './metrics-format.js';
import { DEFAULT_SFTP_HEIGHT, MAX_SFTP_HEIGHT, MIN_SFTP_HEIGHT, clampSftpHeight, resizeSftpWithKey } from './split-layout.js';
import { describeError } from './error-text.js';
import { REPEAT_DELAY_MS, REPEAT_INTERVAL_MS, EMPTY_MODIFIER_BAR, afterModifierUse, buttonPress, resolveKeyboardKey, tapModifier, type ModifierBar, type MobileKey } from './mobile-keys.js';
import { createKeyRepeat, type KeyRepeatController } from './key-repeat.js';
import { cdCommandForSftpPath, expandTildePath, homePathCandidates, joinSftpPath, normalizeSftpPath, parentSftpPath } from './sftp-path.js';
import { filterEntries, sortEntries, type SortKey, type SortDir } from './sftp-list.js';
import { DEFAULT_SFTP_WIDTH, MIN_SFTP_WIDTH, canDockRight, clampSftpWidth, effectiveDock, initialDock, resizeSftpWidthWithKey } from './dock-layout.js';
import { IconClose, IconDockBottom, IconDockLeft } from './icons.js';
import { RECONNECT_LABELS, terminalOverlay, type SshUiState } from './terminal-overlay.js';
import { DEFAULT_SPLIT, clampSplit, otherSide, planBulkMove, planMove, resizeSplitWithKey, type PaneSide } from './dual-pane.js';
import { MAX_TERMINAL_PANES, PRIMARY_PANE_ID, applyLayoutPreset, closePane, collectLeaves, createSinglePaneTree, findAdjacentPane, maxPaneSeq, movePaneToEdge, setPaneHost, setSplitRatio, splitPane, splitPaneAtEdge, swapPanes, type DropEdge, type DropZone, type FocusDirection, type LayoutPreset, type PaneNode, type SplitDirection } from './pane-tree.js';
import { PANE_DRAG_MIME } from './TerminalSplitTree.js';
import { TerminalSplitTree } from './TerminalSplitTree.js';
import { SecondaryTerminalPane } from './SecondaryTerminalPane.js';
import { createSavedLayoutPreset, instantiateSavedPreset, loadLayoutPresets, normalizePresetName, saveLayoutPresets, type SavedLayoutPreset } from './layout-presets.js';
import { LayoutPresetModal } from './LayoutPresetModal.js';
import { buildLinkEnvCommand, buildMcpConfigSnippet, defaultPaneAlias, describePanePositions, planQuickLinkEdges, resolveLinkApiBase, type PaneLinkSlot } from './pane-link-ui.js';
import { PaneLinkModal } from './PaneLinkModal.js';
import { createSftpUnmountCleanup } from './sftp-cleanup.js';
import { runWithSftpRecovery } from './sftp-session-recovery.js';
import { shouldStreamDownload, summarizeBulkDelete } from './sftp-download.js';
import { type ContextActionId } from './sftp-context-menu.js';
import { MAX_INLINE_EDIT_BYTES, canOpenInEditor, isLikelyBinary } from './sftp-editor.js';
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
import { WorkspaceToolbar } from './WorkspaceToolbar.js';
import { MobileTerminalControls } from './MobileTerminalControls.js';
import { SftpBrowserColumn } from './SftpBrowserColumn.js';
import { WorkspaceModals, type WorkspaceBulkDeleteState, type WorkspaceConfirmState, type WorkspaceContextMenuState, type WorkspaceEditorState, type WorkspacePromptState } from './WorkspaceModals.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

type FileEntry = { name: string; type: string; size?: number };
type SftpTrust = { id: string; fingerprint: string };
type ConfirmState = WorkspaceConfirmState;
type PromptState = WorkspacePromptState;
type ContextMenuState = WorkspaceContextMenuState;
type BulkDeleteState = WorkspaceBulkDeleteState;
type EditorState = WorkspaceEditorState;

/** Label of the manual (re)connect button for a terminal state, or null when none applies. */
export function reconnectLabel(state: SshUiState): string | null {
  if (state === 'reconnecting') return RECONNECT_LABELS.reconnecting;
  if (state === 'disconnected') return RECONNECT_LABELS.disconnected;
  if (state === 'ended') return RECONNECT_LABELS.ended;
  if (state === 'error') return RECONNECT_LABELS.error;
  return null;
}

export function WorkspacePane({ tab, host, hosts, client, active, onStatus, onSessionId, fontSize = 14, onFontStep, containerWidth = 0, isMobile = false, phone }: { tab: WorkspaceTab; host: Host; hosts?: readonly Host[]; client: RemoteDeckClient; active: boolean; fontSize?: number; onFontStep?: (delta: number) => void; containerWidth?: number; isMobile?: boolean; phone?: boolean; onStatus?: (tabId: string, status: 'idle' | 'connecting' | 'connected' | 'error') => void; onSessionId?: (tabId: string, sessionId: string | null) => void }) {
  const compactTools = phone ?? (isMobile || (containerWidth > 0 && containerWidth <= 767));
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
  // N-pane terminal BSP tree: restored from sessionStorage when present; stable portal
  // hosts keep every xterm instance mounted across splits, closes, presets, and zoom.
  const sshHosts = useMemo(() => {
    const list = (hosts ?? [host]).filter((item) => item.protocol === 'ssh' && !item.tags.some((t) => t.toLocaleLowerCase() === 'archived'));
    return list.some((item) => item.id === host.id) ? list : [host, ...list];
  }, [hosts, host]);
  const [paneTree, setPaneTree] = useState<PaneNode>(() => savedPane.paneTree ?? createSinglePaneTree(host.id));
  const [focusedPaneId, setFocusedPaneId] = useState<string>(PRIMARY_PANE_ID);
  const focusedPaneIdRef = useRef<string>(PRIMARY_PANE_ID);
  focusedPaneIdRef.current = focusedPaneId;
  const [unreadPanes, setUnreadPanes] = useState<ReadonlySet<string>>(() => new Set());
  const [zoomedPaneId, setZoomedPaneId] = useState<string | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const [resizeSignal, setResizeSignal] = useState(0);
  const paneSeqRef = useRef(maxPaneSeq(savedPane.paneTree ?? createSinglePaneTree(host.id)));
  const hostDivsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const parkingRef = useRef<HTMLDivElement | null>(null);
  const paneSendersRef = useRef<Map<string, (data: string) => boolean>>(new Map());
  const leaves = useMemo(() => collectLeaves(paneTree), [paneTree]);
  const paneCount = leaves.length;
  const countPanesFromRef = useRef(paneCount);
  countPanesFromRef.current = paneCount;
  const canSplitMore = paneCount < MAX_TERMINAL_PANES;
  const focusPane = useCallback((paneId: string) => {
    setFocusedPaneId(paneId);
    setUnreadPanes((current) => {
      if (!current.has(paneId)) return current;
      const next = new Set(current);
      next.delete(paneId);
      return next;
    });
  }, []);
  const markPaneUnread = useCallback((paneId: string) => {
    if (focusedPaneIdRef.current === paneId) return;
    setUnreadPanes((current) => {
      if (current.has(paneId)) return current;
      const next = new Set(current);
      next.add(paneId);
      return next;
    });
  }, []);
  const getHostDiv = useCallback((paneId: string): HTMLDivElement | null => {
    if (typeof document === 'undefined') return null;
    let el = hostDivsRef.current.get(paneId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'rd-pane-host';
      hostDivsRef.current.set(paneId, el);
    }
    return el;
  }, []);
  const attachSlot = useCallback((paneId: string, slotEl: HTMLDivElement | null) => {
    const hostDiv = getHostDiv(paneId);
    if (!hostDiv) return;
    if (slotEl) {
      if (hostDiv.parentElement !== slotEl) slotEl.appendChild(hostDiv);
    } else if (parkingRef.current && hostDiv.parentElement !== parkingRef.current) {
      parkingRef.current.appendChild(hostDiv);
    }
  }, [getHostDiv]);
  const splitTargetPane = useCallback((targetPaneId: string, dir: SplitDirection) => {
    paneSeqRef.current += 1;
    const seq = paneSeqRef.current;
    const newPaneId = `pane-${seq}`;
    const splitId = `split-${seq}`;
    setPaneTree((current) => {
      const targetHostId = collectLeaves(current).find((l) => l.paneId === targetPaneId)?.hostId ?? host.id;
      const next = splitPane(current, targetPaneId, dir, newPaneId, targetHostId, splitId);
      if (next !== current) {
        focusPane(newPaneId);
        setZoomedPaneId(null);
      }
      return next;
    });
  }, [focusPane, host.id]);
  const closeSecondaryPane = useCallback((targetPaneId: string) => {
    if (targetPaneId === PRIMARY_PANE_ID) return;
    setPaneTree((current) => {
      const next = closePane(current, targetPaneId);
      if (next === current) return current;
      const hostDiv = hostDivsRef.current.get(targetPaneId);
      if (hostDiv) {
        hostDiv.remove();
        hostDivsRef.current.delete(targetPaneId);
      }
      paneSendersRef.current.delete(targetPaneId);
      setUnreadPanes((u) => { if (!u.has(targetPaneId)) return u; const n = new Set(u); n.delete(targetPaneId); return n; });
      setZoomedPaneId((z) => (z === targetPaneId ? null : z));
      setFocusedPaneId((f) => (f === targetPaneId ? PRIMARY_PANE_ID : f));
      return next;
    });
  }, []);
  const changeSecondaryHost = useCallback((paneId: string, nextHostId: string) => {
    setPaneTree((current) => setPaneHost(current, paneId, nextHostId));
  }, []);
  const applyPreset = useCallback((preset: LayoutPreset) => {
    setPaneTree((current) => {
      const next = applyLayoutPreset(current, preset, host.id, () => {
        paneSeqRef.current += 1;
        const seq = paneSeqRef.current;
        return { paneId: `pane-${seq}`, splitId: `split-${seq}` };
      });
      const surviving = new Set(collectLeaves(next).map((l) => l.paneId));
      for (const [id, div] of [...hostDivsRef.current.entries()]) {
        if (!surviving.has(id)) {
          div.remove();
          hostDivsRef.current.delete(id);
          paneSendersRef.current.delete(id);
        }
      }
      setZoomedPaneId(null);
      setFocusedPaneId((f) => (surviving.has(f) ? f : PRIMARY_PANE_ID));
      return next;
    });
  }, [host.id]);
  // Saved layout presets: persisted in localStorage, applied through
  // instantiateSavedPreset so live sessions survive an exact topology restore.
  const [layoutPresetsOpen, setLayoutPresetsOpen] = useState(false);
  const [savedPresets, setSavedPresets] = useState<SavedLayoutPreset[]>(loadLayoutPresets);
  const saveCurrentLayoutPreset = useCallback((rawName: string): string | null => {
    const normalized = normalizePresetName(rawName);
    if (!normalized.ok) return normalized.reason;
    const now = Date.now();
    const uuid = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
    const preset = createSavedLayoutPreset(normalized.value, paneTree, uuid ?? `preset-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, now);
    const next = [preset, ...savedPresets];
    setSavedPresets(next);
    saveLayoutPresets(next);
    notifyRef.current(`레이아웃 프리셋 저장 · ${preset.name}`);
    return null;
  }, [paneTree, savedPresets]);
  const applySavedLayoutPreset = useCallback((preset: SavedLayoutPreset) => {
    const validHostIds = new Set(sshHosts.map((item) => item.id));
    setPaneTree((current) => {
      const next = instantiateSavedPreset(current, preset.tree, host.id, validHostIds, () => {
        paneSeqRef.current += 1;
        const seq = paneSeqRef.current;
        return { paneId: `pane-${seq}`, splitId: `split-${seq}` };
      });
      const surviving = new Set(collectLeaves(next).map((l) => l.paneId));
      for (const [id, div] of [...hostDivsRef.current.entries()]) {
        if (!surviving.has(id)) {
          div.remove();
          hostDivsRef.current.delete(id);
          paneSendersRef.current.delete(id);
        }
      }
      setZoomedPaneId(null);
      setFocusedPaneId((f) => (surviving.has(f) ? f : PRIMARY_PANE_ID));
      return next;
    });
    setLayoutPresetsOpen(false);
    notifyRef.current(`레이아웃 프리셋 적용 · ${preset.name}`);
  }, [host.id, sshHosts]);
  const deleteSavedLayoutPreset = useCallback((id: string) => {
    const next = savedPresets.filter((preset) => preset.id !== id);
    setSavedPresets(next);
    saveLayoutPresets(next);
  }, [savedPresets]);
  // Inter-pane agent link group state (Phase 1): tracks connected pane sessions,
  // directed read/send/bidirectional edges, scoped env injection, and manual Send-to-Pane.
  const [secondarySessionIds, setSecondarySessionIds] = useState<Record<string, string>>({});
  const [paneLinksOpen, setPaneLinksOpen] = useState(false);
  const [linkSnapshot, setLinkSnapshot] = useState<PaneLinkGroupSnapshot | null>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const setSecondarySessionId = useCallback((paneId: string, nextSessionId: string) => {
    setSecondarySessionIds((current) => {
      if ((current[paneId] ?? '') === nextSessionId) return current;
      const next = { ...current };
      if (nextSessionId) next[paneId] = nextSessionId;
      else delete next[paneId];
      return next;
    });
  }, []);
  const panePositions = useMemo(() => describePanePositions(paneTree), [paneTree]);
  const linkSlots = useMemo<PaneLinkSlot[]>(() => {
    const out: PaneLinkSlot[] = [];
    for (const leaf of leaves) {
      const sid = leaf.paneId === PRIMARY_PANE_ID ? sessionId : (secondarySessionIds[leaf.paneId] ?? '');
      if (!sid) continue;
      const leafHost = sshHosts.find((item) => item.id === leaf.hostId) ?? host;
      out.push({ paneId: leaf.paneId, sessionId: sid, hostName: leafHost.name, isPrimary: leaf.paneId === PRIMARY_PANE_ID, positionLabel: panePositions.get(leaf.paneId) });
    }
    return out;
  }, [leaves, sessionId, secondarySessionIds, sshHosts, host, panePositions]);
  const syncAndRefreshLinkGroup = useCallback(async () => {
    setLinkLoading(true);
    setLinkError(null);
    try {
      let snap = await client.getLinkGroup(tab.id);
      const existingIds = new Set(snap.members.map((m) => m.sessionId));
      const usedAliases = new Set(snap.members.map((m) => m.alias));
      let added = false;
      for (let i = 0; i < linkSlots.length; i += 1) {
        const slot = linkSlots[i];
        if (existingIds.has(slot.sessionId)) continue;
        let alias = defaultPaneAlias(slot.paneId, i);
        let suffix = 2;
        while (usedAliases.has(alias)) { alias = `${defaultPaneAlias(slot.paneId, i)}-${suffix}`; suffix += 1; }
        usedAliases.add(alias);
        await client.upsertLinkMember(tab.id, slot.sessionId, { alias });
        added = true;
      }
      if (added) snap = await client.getLinkGroup(tab.id);
      setLinkSnapshot(snap);
    } catch (error) {
      setLinkError(describeError(error));
    } finally {
      setLinkLoading(false);
    }
  }, [client, tab.id, linkSlots]);
  const openPaneLinks = useCallback(() => {
    setPaneLinksOpen(true);
    void syncAndRefreshLinkGroup();
  }, [syncAndRefreshLinkGroup]);
  const saveLinkMember = useCallback(async (targetSessionId: string, alias: string, role: string) => {
    setLinkError(null);
    try {
      await client.upsertLinkMember(tab.id, targetSessionId, { alias, role });
      setLinkSnapshot(await client.getLinkGroup(tab.id));
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id]);
  const updateLinkEdge = useCallback(async (fromSessionId: string, toSessionId: string, permission: PaneLinkPermission | null) => {
    setLinkError(null);
    try {
      setLinkSnapshot(await client.setLinkEdge(tab.id, { fromSessionId, toSessionId, permission }));
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id]);
  const toggleLinkGroupPaused = useCallback((paused: boolean) => {
    setLinkError(null);
    void client.setLinkGroupPaused(tab.id, paused).then(setLinkSnapshot).catch((error) => setLinkError(describeError(error)));
  }, [client, tab.id]);
  const applyQuickLink = useCallback(async (mode: 'hub' | 'mesh' | 'clear') => {
    setLinkError(null);
    try {
      let snap = await client.getLinkGroup(tab.id);
      const existingIds = new Set(snap.members.map((m) => m.sessionId));
      const usedAliases = new Set(snap.members.map((m) => m.alias));
      for (let i = 0; i < linkSlots.length; i += 1) {
        const slot = linkSlots[i];
        if (existingIds.has(slot.sessionId)) continue;
        let alias = defaultPaneAlias(slot.paneId, i);
        let suffix = 2;
        while (usedAliases.has(alias)) { alias = `${defaultPaneAlias(slot.paneId, i)}-${suffix}`; suffix += 1; }
        usedAliases.add(alias);
        await client.upsertLinkMember(tab.id, slot.sessionId, { alias });
      }
      snap = await client.getLinkGroup(tab.id);
      for (const edge of snap.edges) {
        await client.setLinkEdge(tab.id, { fromSessionId: edge.fromSessionId, toSessionId: edge.toSessionId, permission: null });
      }
      if (mode === 'clear') {
        setLinkSnapshot(await client.getLinkGroup(tab.id));
        notifyRef.current('모든 패인 연결을 해제했습니다');
        return;
      }
      if (snap.paused) await client.setLinkGroupPaused(tab.id, false);
      const planned = planQuickLinkEdges(linkSlots.map((s) => s.sessionId), mode);
      for (const edge of planned) {
        await client.setLinkEdge(tab.id, edge);
      }
      const cfg = resolveConfig();
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      let injected = 0;
      for (const slot of linkSlots) {
        const issued = await client.issuePaneLinkToken(tab.id, slot.sessionId);
        const baseUrl = issued.tunnelUrl || resolveLinkApiBase(cfg.baseUrl || '', origin);
        const cmd = buildLinkEnvCommand({ baseUrl, token: issued.token, alias: issued.alias, groupId: issued.groupId });
        const sent = slot.paneId === PRIMARY_PANE_ID
          ? (() => {
              const socket = wsRef.current;
              if (socket?.readyState !== WebSocket.OPEN) return false;
              socket.send(JSON.stringify({ type: 'input', data: { data: `${cmd}\n` } }));
              return true;
            })()
          : (paneSendersRef.current.get(slot.paneId)?.(`${cmd}\n`) ?? false);
        if (sent) injected += 1;
      }
      setLinkSnapshot(await client.getLinkGroup(tab.id));
      const label = mode === 'hub' ? '리드 중심 연결' : '전체 상호 연결';
      notifyRef.current(`${label} 완료 · ${injected}개 패인에 환경 변수 주입됨`);
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id, linkSlots]);
  const injectLinkEnv = useCallback(async (paneId: string, targetSessionId: string) => {
    setLinkError(null);
    try {
      const issued = await client.issuePaneLinkToken(tab.id, targetSessionId);
      const cfg = resolveConfig();
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const baseUrl = issued.tunnelUrl || resolveLinkApiBase(cfg.baseUrl || '', origin);
      const cmd = buildLinkEnvCommand({ baseUrl, token: issued.token, alias: issued.alias, groupId: issued.groupId });
      const sent = paneId === PRIMARY_PANE_ID
        ? (() => {
            const socket = wsRef.current;
            if (socket?.readyState !== WebSocket.OPEN) return false;
            socket.send(JSON.stringify({ type: 'input', data: { data: `${cmd}\n` } }));
            return true;
          })()
        : (paneSendersRef.current.get(paneId)?.(`${cmd}\n`) ?? false);
      if (sent) notifyRef.current(`링크 환경 변수를 ${issued.alias} 패인에 주입했습니다${issued.tunnelUrl ? ' (SSH 역방향 터널)' : ''}`);
      else {
        await copyText(cmd);
        notifyRef.current('패인 연결이 준비되지 않아 환경 변수 명령을 클립보드에 복사했습니다');
      }
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id]);
  const copyLinkMcpConfig = useCallback(async (targetSessionId: string) => {
    setLinkError(null);
    try {
      const issued = await client.issuePaneLinkToken(tab.id, targetSessionId);
      const cfg = resolveConfig();
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const baseUrl = issued.tunnelUrl || resolveLinkApiBase(cfg.baseUrl || '', origin);
      const snippet = buildMcpConfigSnippet({ baseUrl, token: issued.token, alias: issued.alias, groupId: issued.groupId });
      await copyText(snippet);
      notifyRef.current(`${issued.alias} 패인용 MCP 설정을 클립보드에 복사했습니다${issued.tunnelUrl ? ' (SSH 역방향 터널)' : ''}`);
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id]);
  const sendManualPanePty = useCallback(async (fromSessionId: string, toSessionId: string, text: string, submit: boolean) => {
    setLinkError(null);
    try {
      await client.sendPanePty(tab.id, { fromSessionId, toSessionId, text, submit });
      setLinkSnapshot(await client.getLinkGroup(tab.id));
      notifyRef.current('대상 패인으로 전달했습니다');
    } catch (error) {
      setLinkError(describeError(error));
    }
  }, [client, tab.id]);
  const pullPaneOutput = useCallback(async (targetSessionId: string): Promise<string> => {
    setLinkError(null);
    try {
      const { output } = await client.readPaneOutput(tab.id, targetSessionId, 40);
      return output;
    } catch (error) {
      setLinkError(describeError(error));
      return '';
    }
  }, [client, tab.id]);
  const toggleZoomPane = useCallback((paneId: string) => {
    setZoomedPaneId((current) => (current === paneId ? null : paneId));
  }, []);
  const resizeTreeSplit = useCallback((splitId: string, ratio: number) => {
    setPaneTree((current) => setSplitRatio(current, splitId, ratio));
  }, []);
  const dropHostOnPane = useCallback((targetPaneId: string, hostId: string, edge: DropEdge) => {
    const targetHost = sshHosts.find((item) => item.id === hostId);
    if (!targetHost) {
      notifyRef.current('SSH 호스트만 터미널 패인으로 분할할 수 있습니다');
      return;
    }
    if (countPanesFromRef.current >= MAX_TERMINAL_PANES) {
      notifyRef.current(`최대 ${MAX_TERMINAL_PANES}개 패인까지만 분할할 수 있습니다`);
      return;
    }
    paneSeqRef.current += 1;
    const seq = paneSeqRef.current;
    const newPaneId = `pane-${seq}`;
    const splitId = `split-${seq}`;
    setPaneTree((current) => {
      const next = splitPaneAtEdge(current, targetPaneId, edge, newPaneId, targetHost.id, splitId);
      if (next !== current) {
        focusPane(newPaneId);
        setZoomedPaneId(null);
      }
      return next;
    });
    notifyRef.current(`분할 추가 · ${targetHost.name}`);
  }, [focusPane, sshHosts]);
  // Drag-to-rearrange: a center drop swaps the two panes in place; an edge drop
  // re-splits the target around the moved pane. Live sessions survive because
  // paneIds and hostIds move with their leaves.
  const movePaneOnDrop = useCallback((sourcePaneId: string, targetPaneId: string, zone: DropZone) => {
    if (sourcePaneId === targetPaneId) return;
    if (zone === 'center') {
      setPaneTree((cur) => swapPanes(cur, sourcePaneId, targetPaneId));
    } else {
      paneSeqRef.current += 1;
      const splitId = `split-${paneSeqRef.current}`;
      setPaneTree((cur) => movePaneToEdge(cur, sourcePaneId, targetPaneId, zone, splitId));
    }
    setZoomedPaneId(null);
    focusPane(sourcePaneId);
  }, [focusPane]);
  const startPrimaryPaneDrag = (event: ReactDragEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest('button, select, input, a')) { event.preventDefault(); return; }
    event.dataTransfer.setData(PANE_DRAG_MIME, PRIMARY_PANE_ID);
    event.dataTransfer.setData('text/plain', PRIMARY_PANE_ID);
    event.dataTransfer.effectAllowed = 'move';
  };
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
    savePaneState(tab.id, { sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dual, split, mobileView, paneTree, ...(sftpPath ? { path: sftpPath } : {}), ...(bPath ? { bPath } : {}) });
  }, [tab.id, sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dual, split, mobileView, paneTree, sftpPath, bPath]);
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
  const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
  useIsoLayoutEffect(() => {
    if (active) ctrlRef.current?.fitNow();
    setResizeSignal((n) => n + 1);
  }, [active, sshCollapsed, sftpCollapsed, sftpHeight, sftpWidth, dockMode, paneTree, zoomedPaneId]);
  useEffect(() => {
    if (focusedPaneId === PRIMARY_PANE_ID && focusSignal > 0) termRef.current?.focus();
  }, [focusedPaneId, focusSignal]);
  // N-pane keyboard shortcuts (capture phase so xterm never swallows them):
  // Alt+Arrows move focus between adjacent panes; Alt+Shift+D/E/Z/W split, zoom, close.
  useEffect(() => {
    if (!active || sshCollapsed) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('.rd-root [role="dialog"]')) return;
      if (!event.shiftKey) {
        if (paneCount <= 1 || zoomedPaneId !== null) return;
        const dirMap: Record<string, FocusDirection | undefined> = {
          ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
        };
        const dir = dirMap[event.key];
        if (!dir) return;
        const next = findAdjacentPane(paneTree, focusedPaneId, dir);
        if (!next) return;
        event.preventDefault();
        event.stopPropagation();
        focusPane(next);
        setFocusSignal((n) => n + 1);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'd') { event.preventDefault(); event.stopPropagation(); splitTargetPane(focusedPaneId, 'horizontal'); }
      else if (key === 'e') { event.preventDefault(); event.stopPropagation(); splitTargetPane(focusedPaneId, 'vertical'); }
      else if (key === 'z' && paneCount > 1) { event.preventDefault(); event.stopPropagation(); toggleZoomPane(focusedPaneId); }
      else if (key === 'w' && focusedPaneId !== PRIMARY_PANE_ID) { event.preventDefault(); event.stopPropagation(); closeSecondaryPane(focusedPaneId); }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, sshCollapsed, paneCount, zoomedPaneId, paneTree, focusedPaneId, focusPane, splitTargetPane, toggleZoomPane, closeSecondaryPane]);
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
        if (message.type === 'output') { termRef.current?.write(message.data.data); markPaneUnread(PRIMARY_PANE_ID); }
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
  const sendToFocusedTerminal = (data: string): boolean => {
    const target = focusedPaneIdRef.current;
    if (target !== PRIMARY_PANE_ID) {
      const sender = paneSendersRef.current.get(target);
      if (sender && sender(data)) return true;
    }
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: 'input', data: { data } }));
    termRef.current?.focus();
    return true;
  };
  // Types `cd '<path>'` into the focused SSH terminal so it follows the file pane's folder.
  const sendCdToTerminal = (sftpDir: string) => {
    if (!sendToFocusedTerminal(`${cdCommandForSftpPath(sftpDir)}\n`)) return;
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
  // A snippet types its command into the focused SSH terminal; autoRun adds the final Enter.
  const sendSnippet = (data: string, name: string) => {
    if (!sendToFocusedTerminal(data)) return;
    setSnippetOpen(false);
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
  const commitPath = (side: PaneSide) => {
    const path = side === 'a' ? sftpPath : bPath;
    const displayPath = path === '' ? '/' : `/${path}`;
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
  const renderBrowser = (side: PaneSide, withGlobalControls: boolean) => {
    const path = side === 'a' ? sftpPath : bPath;
    return (
    <SftpBrowserColumn
      side={side}
      withGlobalControls={withGlobalControls}
      compact={compactTools}
      path={path}
      files={side === 'a' ? sftpFiles : bFiles}
      displayed={side === 'a' ? displayedA : displayedB}
      fileFilter={side === 'a' ? fileFilters.a : fileFilters.b}
      selection={selOf(side)}
      pathDraft={pathDrafts[side]}
      sortKey={sortKey}
      sortDir={sortDir}
      sftpId={sftpId}
      sftpBusy={sftpBusy}
      sftpStatus={sftpStatus}
      sshState={sshState}
      showHidden={showHidden}
      dual={dual}
      dockAvailable={dockAvailable}
      dockMode={dockMode}
      sftpCollapsed={sftpCollapsed}
      isDropTarget={dropSide === side}
      isCoarsePointer={isCoarsePointer}
      onNavigate={(p) => navigate(side, p)}
      onNavigateUp={() => navigate(side, parentSftpPath(path))}
      onGoHome={() => void goHome(side)}
      onStartPathEdit={(displayPath) => setPathDrafts((current) => ({ ...current, [side]: displayPath }))}
      onPathDraftChange={(value) => setPathDrafts((current) => ({ ...current, [side]: value }))}
      onCancelPathEdit={() => setPathDrafts((current) => ({ ...current, [side]: null }))}
      onCommitPath={() => commitPath(side)}
      onOpenMkdir={() => { setPromptValue(''); setPrompt({ mode: 'mkdir', side }); }}
      onSelectUpload={(event) => void selectUpload(event, side)}
      onSendCdToTerminal={sendCdToTerminal}
      onToggleShowHidden={() => setShowHidden((current) => !current)}
      onToggleDual={toggleDual}
      onToggleDock={toggleDock}
      onToggleSftpCollapsed={toggleSftpCollapsed}
      onFileFilterChange={(value) => setFileFilters((current) => ({ ...current, [side]: value }))}
      onToggleSort={toggleSort}
      onSetSelection={(next) => setSelOf(side)(next)}
      onSetDropTarget={(active) => setDropSide(active ? side : null)}
      onDropUpload={(event) => dropUpload(event, side)}
      onClearContextMenu={() => setContextMenu(null)}
      onSelectRow={(event, name) => selectRow(event, side, name)}
      onOpenEntry={(entry) => openEntry(side, entry)}
      onOpenContextMenu={(event, entry) => openContextMenu(event, side, entry)}
      onRowKeyDown={(event, entry) => rowKeyDown(event, side, entry)}
      onOpenRowMenu={(event, entry) => openRowMenu(event, side, entry)}
      onDownloadSelection={() => downloadSelection(side)}
      onMoveSelection={() => void moveSelection(side)}
      onDeleteSelection={() => deleteSelection(side)}
    />
    );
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
  const selectMobileView = (view: 'terminal' | 'files') => { setCollapsedPanes(EXPANDED_PANES); setMobileView(view); };

  const terminalPanelId = `${tab.id}-terminal`; const filesPanelId = `${tab.id}-files`;
  const overlay = terminalOverlay(sshState, sshStatus);
  // Severity of the connection-state segment in the bottom bar; 'idle' stays uncolored.
  const statusTone = sshState === 'attached' || sshState === 'ready' ? 'ok' : sshState === 'connecting' || sshState === 'reconnecting' || sshState === 'trust' ? 'warn' : sshState === 'error' || sshState === 'disconnected' || sshState === 'ended' ? 'danger' : undefined;
  // Primary terminal stage: in multi-pane mode it carries a compact 24px header and
  // accent focus ring. In the browser it is portaled into a stable host div so splitting
  // or closing sibling panes never remounts xterm; during SSR it renders inline.
  const primaryContent = <div className="rd-term-pane-box" data-focused={paneCount > 1 && focusedPaneId === PRIMARY_PANE_ID || undefined} onPointerDown={() => focusPane(PRIMARY_PANE_ID)}>
    {paneCount > 1 && <div className="rd-term-subhead" draggable title="드래그해 다른 패인과 위치 바꾸기 또는 재분할" onDragStart={startPrimaryPaneDrag}>
      {unreadPanes.has(PRIMARY_PANE_ID) && <span className="rd-pane-unread-dot" role="img" aria-label="새 출력 있음" title="새 출력 있음" />}
      <span className="rd-term-subhead-title">{host.name}</span>
      <span className="rd-term-subhead-status">{sshStatus}</span>
      <button aria-label="좌우" type="button" className="rd-font-btn" disabled={!canSplitMore} title="이 패인 좌우 분할 (Alt+Shift+D)" onClick={() => splitTargetPane(PRIMARY_PANE_ID, 'horizontal')}><Icon name="splitColumns" /></button>
      <button aria-label="상하" type="button" className="rd-font-btn" disabled={!canSplitMore} title="이 패인 상하 분할 (Alt+Shift+E)" onClick={() => splitTargetPane(PRIMARY_PANE_ID, 'vertical')}><Icon name="splitRows" /></button>
      <button aria-label={zoomedPaneId === PRIMARY_PANE_ID ? '복원' : '줌'} type="button" className="rd-font-btn" aria-pressed={zoomedPaneId === PRIMARY_PANE_ID} title="최대화 토글 (Alt+Shift+Z)" onClick={() => toggleZoomPane(PRIMARY_PANE_ID)}><Icon name={zoomedPaneId === PRIMARY_PANE_ID ? 'minimize' : 'maximize'} /></button>
    </div>}
    <div className="rd-terminal-stage"><div className="rd-terminal-wrap" ref={termEl} />{termScrolledUp && <button type="button" className="rd-term-jump" aria-label="스크롤백 맨 아래로" title="가장 최근 출력으로 이동" onClick={() => termRef.current?.scrollToBottom()}><Icon name="down" /></button>}{overlay && <div className="rd-term-overlay" data-tone={overlay.tone}><div className="rd-term-overlay-card" role="status" aria-live="polite">{overlay.tone === 'progress' && <span className="rd-term-overlay-spinner" aria-hidden="true" />}<strong>{overlay.title}</strong>{overlay.detail && <span className="rd-term-overlay-detail">{overlay.detail}</span>}{overlay.action && <Button size="sm" onClick={manualReconnect}>{overlay.action}</Button>}</div></div>}</div>
  </div>;
  const primaryHostDiv = getHostDiv(PRIMARY_PANE_ID);
  const termStageBody = primaryHostDiv === null
    ? <div className="rd-term-split" data-split="none">{primaryContent}</div>
    : <>
      <TerminalSplitTree node={paneTree} zoomedPaneId={zoomedPaneId} attachSlot={attachSlot} onResizeSplit={resizeTreeSplit} onDropHost={dropHostOnPane} onDropPane={movePaneOnDrop} />
      <div className="rd-pane-parking" ref={parkingRef} hidden />
      {createPortal(primaryContent, primaryHostDiv, PRIMARY_PANE_ID)}
      {leaves.filter((leaf) => leaf.paneId !== PRIMARY_PANE_ID).map((leaf) => {
        const subHost = getHostDiv(leaf.paneId);
        const leafHost = sshHosts.find((item) => item.id === leaf.hostId) ?? host;
        return subHost ? createPortal(
          <SecondaryTerminalPane
            paneId={leaf.paneId}
            host={leafHost}
            hosts={sshHosts}
            client={client}
            active={active && (zoomedPaneId === null || zoomedPaneId === leaf.paneId)}
            fontSize={fontSize}
            focused={focusedPaneId === leaf.paneId}
            unread={unreadPanes.has(leaf.paneId)}
            zoomed={zoomedPaneId === leaf.paneId}
            canSplit={canSplitMore}
            focusSignal={focusSignal}
            resizeSignal={resizeSignal}
            onFocus={() => focusPane(leaf.paneId)}
            onActivity={() => markPaneUnread(leaf.paneId)}
            onChangeHost={(nextHostId) => changeSecondaryHost(leaf.paneId, nextHostId)}
            onRegisterSender={(sender) => { if (sender) paneSendersRef.current.set(leaf.paneId, sender); else paneSendersRef.current.delete(leaf.paneId); }}
            onSessionIdChange={(sid) => setSecondarySessionId(leaf.paneId, sid)}
            onSplit={(dir) => splitTargetPane(leaf.paneId, dir)}
            onToggleZoom={() => toggleZoomPane(leaf.paneId)}
            onClose={() => closeSecondaryPane(leaf.paneId)}
          />,
          subHost,
          leaf.paneId,
        ) : null;
      })}
    </>;
  return <section id={`${tab.id}-panel`} role="tabpanel" className="rd-workspace" aria-label={`${tab.label} 작업 공간`} hidden={!active} data-workspace-id={tab.id}>
    <WorkspaceToolbar
      host={host}
      sshState={sshState}
      sshStatus={sshStatus}
      fontSize={fontSize}
      onFontStep={onFontStep}
      pendingTrust={pendingTrust}
      onApproveTrust={() => { void approveTrust(); }}
      searchOpen={searchOpen}
      searchInputRef={searchInputRef}
      searchQuery={searchQuery}
      onSearchQueryChange={setSearchQuery}
      searchCaseSensitive={searchCaseSensitive}
      onToggleSearchCaseSensitive={() => setSearchCaseSensitive((v) => !v)}
      searchRegex={searchRegex}
      onToggleSearchRegex={() => setSearchRegex((v) => !v)}
      searchResult={searchResult}
      findInTerminal={findInTerminal}
      onOpenSearch={() => setSearchOpen(true)}
      onCloseSearch={closeSearch}
      onSnippetOpen={() => setSnippetOpen(true)}
      onManualReconnect={manualReconnect}
      onCopyTerminal={copyFromTerminal}
      onPasteClipboard={() => { void pasteClipboard(); }}
      sshCollapsed={sshCollapsed}
      sftpCollapsed={sftpCollapsed}
      paneCount={paneCount}
      canSplitMore={canSplitMore}
      zoomed={zoomedPaneId !== null}
      onSplitFocused={(dir) => splitTargetPane(focusedPaneId, dir)}
      onApplyPreset={applyPreset}
      onOpenLayoutPresets={() => setLayoutPresetsOpen(true)}
      linkEdgeCount={linkSnapshot?.edges.length ?? 0}
      onOpenPaneLinks={openPaneLinks}
      onToggleZoom={() => toggleZoomPane(focusedPaneId)}
      onToggleSshCollapsed={toggleSshCollapsed}
      onToggleSftpCollapsed={toggleSftpCollapsed}
      compact={compactTools}
    />
    <MobileTerminalControls
      hostName={host.name}
      tabId={tab.id}
      mobileView={mobileView}
      onSelectView={selectMobileView}
      onSegmentKeyDown={segmentKeyDown}
      modBar={modBar}
      onTapModifier={tapMobileModifier}
      onPressKey={pressMobileKey}
      onStopKeyRepeat={stopKeyRepeat}
      onCopyTerminal={copyFromTerminal}
      onPasteClipboard={() => { void pasteClipboard(); }}
    />
    <div className="rd-split" data-mobile-view={mobileView} data-ssh-collapsed={sshCollapsed} data-sftp-collapsed={sftpCollapsed} data-dock={dockMode}>
      <div id={terminalPanelId} role="tabpanel" className="rd-terminal-pane" aria-label={`${host.name} 터미널`} data-collapsed={sshCollapsed} data-slim={!sshCollapsed}><div className="rd-terminal-title"><span>SSH 터미널</span><span className="rd-pane-title-actions">{sftpCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SFTP 창 펼치기" title="파일 창 펼치기" onClick={toggleSftpCollapsed}><Icon name="chevronDown" />SFTP</button>}<button title={`SSH ${sshCollapsed ? '펼치기' : '접기'}`} className="rd-pane-collapse" aria-label={`SSH ${sshCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sshCollapsed} onClick={toggleSshCollapsed}><Icon name={sshCollapsed ? 'chevronDown' : 'chevronUp'} /></button></span></div>{termStageBody}<dl className="rd-term-status" aria-label="서버 정보">{[...terminalStatusSegments(host, { status: sshStatus, sessionId: sessionId || null, latencyMs }), ...(metrics ? metricsSegments(metrics) : [])].map((segment) => <div className="rd-term-status-item" key={segment.label} title={segment.detail ?? segment.label} data-tone={segment.label === '상태' ? statusTone : segment.tone}><dt aria-label={segment.label}>{segment.short}</dt><dd>{segment.value}</dd></div>)}</dl></div>
      {!sftpCollapsed && !sshCollapsed && (dockMode === 'right'
        ? <div className="rd-divider rd-divider--v" role="separator" aria-label="터미널과 SFTP 패널 너비" aria-orientation="vertical" aria-valuemin={MIN_SFTP_WIDTH} aria-valuemax={Math.max(MIN_SFTP_WIDTH, containerWidth)} aria-valuenow={sftpWidth} tabIndex={0} onPointerDown={startDragW} onPointerMove={dragW} onPointerUp={stopDragW} onPointerCancel={stopDragW} onKeyDown={resizeWidthWithKeyboard} />
        : <div className="rd-divider" role="separator" aria-label="SSH와 SFTP 패널 높이" aria-orientation="horizontal" aria-valuemin={MIN_SFTP_HEIGHT} aria-valuemax={MAX_SFTP_HEIGHT} aria-valuenow={sftpHeight} tabIndex={0} onPointerDown={startDrag} onPointerMove={drag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onKeyDown={resizeWithKeyboard} />)}
      <aside id={filesPanelId} role="tabpanel" className="rd-sftp-pane" aria-label={`${host.name} SFTP 파일`} data-collapsed={sftpCollapsed} data-slim={Boolean(sftpId) && !sftpCollapsed && !dual && !(sshCollapsed && dockMode === 'right')} style={!sftpCollapsed && !sshCollapsed ? (dockMode === 'right' ? { width: sftpWidth } : { height: sftpHeight }) : undefined}><div className="rd-pane-title"><span>SFTP</span><span className="rd-pane-title-actions"><span className={sftpError ? 'error' : ''}>{sftpBusy ? (uploadProgress ? `업로드 ${uploadProgress.percent}% · ${uploadProgress.name}` : '작업 중…') : sftpStatus}</span><button className="rd-pane-collapse" aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={toggleDual}><Icon name="splitColumns" /></button>{dockAvailable && <button className="rd-pane-collapse" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로'} onClick={toggleDock} title={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로'}>{dockMode === 'right' ? <IconDockBottom /> : <IconDockLeft />}</button>}{sshCollapsed && dockMode === 'right' && <button className="rd-pane-collapse" aria-expanded={false} aria-label="SSH 창 펼치기" title="터미널 창 펼치기" onClick={toggleSshCollapsed}><Icon name="chevronDown" />SSH</button>}<button title={`SFTP ${sftpCollapsed ? '펼치기' : '접기'}`} className="rd-pane-collapse" aria-label={`SFTP ${sftpCollapsed ? '펼치기' : '접기'}`} aria-expanded={!sftpCollapsed} onClick={toggleSftpCollapsed}><Icon name={sftpCollapsed ? 'chevronDown' : 'chevronUp'} /></button></span></div><div className="rd-sftp-body">
        {sftpTrust && <div className="rd-trust compact-trust" role="alert"><span>SFTP 키 확인</span><code>{sftpTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={() => void approveSftpTrust()}>신뢰</Button></div>}
        {sftpError && !sftpId && <div className="rd-sftp-unavailable" role="status">파일 패널만 사용할 수 없습니다.<br />{sftpError}<Button aria-label="다시 시도" title="다시 시도" iconOnly size="sm" onClick={() => void connectSftp()}><Icon name="refresh" /></Button></div>}
        {sftpError && sftpId && <div className="rd-sftp-error" role="alert"><span>{sftpError}</span><Button iconOnly variant="ghost" size="sm" aria-label="오류 닫기" onClick={() => setSftpError('')}><IconClose size={14} /></Button></div>}
        {!sftpId && !sftpTrust && !sftpError && <div className="rd-empty-state">연결하면 이 서버의 파일을 함께 볼 수 있습니다.</div>}
        {sftpId && (dual ? <div className="rd-sftp-duo" ref={duoRef}><div className="rd-sftp-col" style={{ flexGrow: split, flexBasis: 0 }}>{renderBrowser('a', false)}</div><div className="rd-sftp-vdivider" role="separator" aria-orientation="vertical" aria-label="두 파일 창 너비 조절" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split * 100)} tabIndex={0} onPointerDown={startSplitDrag} onPointerMove={moveSplitDrag} onPointerUp={endSplitDrag} onPointerCancel={endSplitDrag} onKeyDown={splitKey} /><div className="rd-sftp-col" style={{ flexGrow: 1 - split, flexBasis: 0 }}>{renderBrowser('b', false)}</div></div> : <div className="rd-sftp-col">{renderBrowser('a', true)}</div>)}
      </div></aside>
    </div>
    <WorkspaceModals
      textView={textView}
      textViewRef={textViewRef}
      onCloseTextView={closeTextView}
      onCopyTextView={copyTextView}
      prompt={prompt}
      promptValue={promptValue}
      onPromptValueChange={setPromptValue}
      onCancelPrompt={() => setPrompt(null)}
      onRunPrompt={() => void runPrompt()}
      confirm={confirm}
      onCancelConfirm={() => setConfirm(null)}
      onConfirmDelete={() => void confirmDelete()}
      overwriteName={overwriteName}
      onCancelOverwrite={() => { uploadFlow.cancel(); setOverwriteName(null); }}
      onConfirmOverwrite={() => { setOverwriteName(null); void uploadFlow.confirm(); }}
      contextMenu={contextMenu}
      dual={dual}
      entryOf={entryOf}
      selectionCountOf={(side) => selOf(side).selected.size}
      onRunContextAction={runContextAction}
      bulkDelete={bulkDelete}
      onCancelBulkDelete={() => setBulkDelete(null)}
      onConfirmBulkDelete={() => void confirmBulkDelete()}
      snippetOpen={snippetOpen}
      onRunSnippet={sendSnippet}
      onCloseSnippet={() => { setSnippetOpen(false); requestAnimationFrame(() => termRef.current?.focus()); }}
      toast={toast}
      editor={editor}
      onSaveEditor={saveEditor}
      onCloseEditor={() => setEditor(null)}
      batchConflicts={batchConflicts}
      onCancelBatchConflicts={() => { batchUpload.cancel(); setBatchConflicts(null); }}
      onConfirmBatchConflicts={() => { setBatchConflicts(null); void batchUpload.confirmAll(); }}
    />
    <LayoutPresetModal
      open={layoutPresetsOpen}
      currentTree={paneTree}
      hosts={sshHosts}
      presets={savedPresets}
      onApplyBuiltIn={(preset) => { applyPreset(preset); setLayoutPresetsOpen(false); }}
      onApplySaved={applySavedLayoutPreset}
      onSaveCurrent={saveCurrentLayoutPreset}
      onDeleteSaved={deleteSavedLayoutPreset}
      onClose={() => setLayoutPresetsOpen(false)}
    />
    <PaneLinkModal
      open={paneLinksOpen}
      slots={linkSlots}
      snapshot={linkSnapshot}
      loading={linkLoading}
      error={linkError}
      onRefresh={() => { void syncAndRefreshLinkGroup(); }}
      onTogglePause={toggleLinkGroupPaused}
      onQuickLink={applyQuickLink}
      onSaveMember={saveLinkMember}
      onSetEdge={updateLinkEdge}
      onInjectEnv={injectLinkEnv}
      onCopyMcp={copyLinkMcpConfig}
      onSendPty={sendManualPanePty}
      onPullOutput={pullPaneOutput}
      onClose={() => setPaneLinksOpen(false)}
    />
  </section>;
}
