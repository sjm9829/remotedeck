// Independent secondary terminal: its own SSH session (for the same or any other
// saved SSH host), hosted inside a stable portal container so splitting/closing
// sibling panes never remounts xterm or interrupts the SSH session.
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { Host } from '@remotedeck/types';
import type { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { SplitDirection } from './pane-tree.js';
import { PANE_DRAG_MIME } from './TerminalSplitTree.js';
import { terminalTheme } from './theme.js';
import { createResizeController, type ResizeController } from './terminal-controller.js';
import { adoptSocket, closeSocketRef } from './socket-slot.js';
import { TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK } from './terminal-prefs.js';
import { createSshUnmountCleanup } from './ssh-cleanup.js';
import { closeRemoteSessionOnce } from './session-cleanup.js';
import { classifyClose, isSessionGoneError, isTerminalSessionState } from './reconnect-policy.js';
import { describeError } from './error-text.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export interface SecondaryTerminalPaneProps {
  paneId: string;
  host: Host;
  hosts: readonly Host[];
  client: RemoteDeckClient;
  active: boolean;
  fontSize: number;
  focused: boolean;
  unread: boolean;
  zoomed: boolean;
  canSplit: boolean;
  focusSignal: number;
  resizeSignal: number;
  onFocus: () => void;
  onActivity: () => void;
  onChangeHost: (hostId: string) => void;
  onRegisterSender: (sender: ((data: string) => boolean) | null) => void;
  onSessionIdChange?: (sessionId: string) => void;
  onSplit: (dir: SplitDirection) => void;
  onToggleZoom: () => void;
  onClose: () => void;
}

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function SecondaryTerminalPane({
  paneId,
  host,
  hosts,
  client,
  active,
  fontSize,
  focused,
  unread,
  zoomed,
  canSplit,
  focusSignal,
  resizeSignal,
  onFocus,
  onActivity,
  onChangeHost,
  onRegisterSender,
  onSessionIdChange,
  onSplit,
  onToggleZoom,
  onClose,
}: SecondaryTerminalPaneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const ctrlRef = useRef<ResizeController | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef('');
  const closedSessionIdsRef = useRef(new Set<string>());
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const onActivityRef = useRef(onActivity);
  onActivityRef.current = onActivity;
  const onSessionIdChangeRef = useRef(onSessionIdChange);
  onSessionIdChangeRef.current = onSessionIdChange;
  const setTrackedSessionId = (nextId: string) => {
    sessionIdRef.current = nextId;
    onSessionIdChangeRef.current?.(nextId);
  };
  const hostIdRef = useRef(host.id);
  const [status, setStatus] = useState('연결 중…');
  const [failed, setFailed] = useState(false);

  const connectRef = useRef<(targetHostId?: string) => Promise<void>>(async () => undefined);
  connectRef.current = async (targetHostId = host.id) => {
    closeSocketRef(wsRef);
    setFailed(false);
    setStatus('연결 중…');
    try {
      const previous = sessionIdRef.current;
      if (previous) { closeRemoteSessionOnce(previous, closedSessionIdsRef.current, (id) => client.closeSession(id)); setTrackedSessionId(''); }
      const created = await client.createSession({ hostId: targetHostId });
      setTrackedSessionId(created.id);
      if (created.requiresTrust) {
        setFailed(true);
        setStatus('먼저 주 터미널에서 호스트 키를 신뢰해 주세요');
        closeRemoteSessionOnce(created.id, closedSessionIdsRef.current, (id) => client.closeSession(id));
        setTrackedSessionId('');
        return;
      }
      const ticket = await client.wsTicket(created.id, 'writer');
      const socket = client.connectSession(created.id, ticket.ticket);
      adoptSocket(wsRef, socket);
      socket.onopen = () => { setFailed(false); setStatus('연결됨'); termRef.current?.reset(); ctrlRef.current?.sendNow(); };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'output') {
            termRef.current?.write(message.data.data);
            if (!focusedRef.current) onActivityRef.current();
          } else if (message.type === 'scrollback') {
            termRef.current?.write(message.data.data);
          }
          if (message.type === 'status' && isTerminalSessionState(message.data.status)) { setFailed(false); setStatus('종료됨'); setTrackedSessionId(''); }
        } catch { /* ignore */ }
      };
      socket.onclose = (event) => {
        if (wsRef.current !== socket) return;
        wsRef.current = null;
        if (classifyClose(event.code, event.reason) === 'session-gone') { setFailed(false); setStatus('종료됨'); setTrackedSessionId(''); }
        else { setFailed(true); setStatus('연결이 끊겼습니다'); }
      };
    } catch (error) {
      const message = describeError(error);
      if (isSessionGoneError(message)) { setFailed(false); setStatus('종료됨'); }
      else { setFailed(true); setStatus(`연결하지 못했습니다 · ${message}`); }
    }
  };

  useEffect(() => {
    const cleanup = createSshUnmountCleanup(client, () => sessionIdRef.current, () => closeSocketRef(wsRef), closedSessionIdsRef.current);
    return () => { onSessionIdChangeRef.current?.(''); cleanup(); };
  }, [client]);

  const onRegisterSenderRef = useRef(onRegisterSender);
  onRegisterSenderRef.current = onRegisterSender;
  useEffect(() => {
    onRegisterSenderRef.current((data: string) => {
      const socket = wsRef.current;
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify({ type: 'input', data: { data } }));
      termRef.current?.focus();
      return true;
    });
    return () => onRegisterSenderRef.current(null);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const terminal = new Terminal({ cols: 80, rows: 24, fontSize, fontFamily: TERMINAL_FONT_FAMILY, scrollback: TERMINAL_SCROLLBACK, macOptionIsMeta: true, allowProposedApi: true, theme: terminalTheme() });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new WebLinksAddon());
    try { terminal.loadAddon(new Unicode11Addon()); terminal.unicode.activeVersion = '11'; } catch { /* keep default widths */ }
    try { const webgl = new WebglAddon(); webgl.onContextLoss(() => { try { webgl.dispose(); } catch { /* already disposed */ } }); terminal.loadAddon(webgl); } catch { /* keep the DOM renderer */ }
    terminal.open(mount);
    terminal.onData((data) => { const socket = wsRef.current; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: { data } })); });
    const controller = createResizeController({ fit, getSize: () => ({ rows: terminal.rows, cols: terminal.cols }), send: (size) => { const socket = wsRef.current; if (socket?.readyState !== WebSocket.OPEN) return false; socket.send(JSON.stringify({ type: 'resize', data: size })); return true; }, target: mount });
    controller.start();
    controller.fitNow();
    termRef.current = terminal;
    ctrlRef.current = controller;
    hostIdRef.current = host.id;
    void connectRef.current(host.id);
    return () => { controller.dispose(); closeSocketRef(wsRef); terminal.dispose(); termRef.current = null; ctrlRef.current = null; };
  }, []);

  // Switching this pane to another SSH host reconnects cleanly inside the same xterm.
  useEffect(() => {
    if (hostIdRef.current === host.id) return;
    hostIdRef.current = host.id;
    void connectRef.current(host.id);
  }, [host.id]);

  useIsoLayoutEffect(() => {
    const terminal = termRef.current;
    if (terminal && terminal.options.fontSize !== fontSize) terminal.options.fontSize = fontSize;
    if (active) ctrlRef.current?.fitNow();
  }, [fontSize, active, resizeSignal]);

  useEffect(() => {
    if (focused && focusSignal > 0) termRef.current?.focus();
  }, [focused, focusSignal]);

  // Drag the header to rearrange this pane (swap on center drop, re-split on edge drop).
  const startPaneDrag = (event: ReactDragEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest('button, select, input, a')) { event.preventDefault(); return; }
    event.dataTransfer.setData(PANE_DRAG_MIME, paneId);
    event.dataTransfer.setData('text/plain', paneId);
    event.dataTransfer.effectAllowed = 'move';
  };

  return <div className="rd-term-subpane" data-focused={focused || undefined} onPointerDown={onFocus}>
    <div className="rd-term-subhead" draggable title="드래그해 다른 패인과 위치 바꾸기 또는 재분할" onDragStart={startPaneDrag}>
      {unread && <span className="rd-pane-unread-dot" role="img" aria-label="새 출력 있음" title="새 출력 있음" />}
      {hosts.length > 1
        ? <select className="rd-pane-host-select" aria-label="패인 호스트 선택" value={host.id} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => onChangeHost(e.target.value)}>{hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>
        : <span className="rd-term-subhead-title">{host.name}</span>}
      <span className="rd-term-subhead-status" data-tone={failed ? 'error' : undefined} aria-live="polite">{status}</span>
      {failed && <button type="button" className="rd-font-btn" onClick={() => { void connectRef.current(host.id); }}>다시 연결</button>}
      <button aria-label="좌우" type="button" className="rd-font-btn" disabled={!canSplit} title="이 패인 좌우 분할 (Alt+Shift+D)" onClick={() => onSplit('horizontal')}><Icon name="splitColumns" /></button>
      <button aria-label="상하" type="button" className="rd-font-btn" disabled={!canSplit} title="이 패인 상하 분할 (Alt+Shift+E)" onClick={() => onSplit('vertical')}><Icon name="splitRows" /></button>
      <button aria-label={zoomed ? '복원' : '줌'} type="button" className="rd-font-btn" aria-pressed={zoomed} title="최대화 토글 (Alt+Shift+Z)" onClick={onToggleZoom}><Icon name={zoomed ? 'minimize' : 'maximize'} /></button>
      <button type="button" className="rd-font-btn" aria-label="보조 터미널 닫기" title="패인 닫기 (Alt+Shift+W)" onClick={onClose}><Icon name="close" /></button>
    </div>
    <div className="rd-terminal-wrap" ref={mountRef} />
  </div>;
}
