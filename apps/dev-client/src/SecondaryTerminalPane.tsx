// Independent secondary terminal: its own SSH session for the same host, shown
// next to / below the primary terminal when the workspace is split. It owns its
// own Terminal, ResizeController and WebSocket; on unmount the server session is
// closed once via createSshUnmountCleanup (same contract as the primary pane).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { Host } from '@remotedeck/types';
import type { RemoteDeckClient } from '@remotedeck/client-sdk';
import { terminalTheme } from './theme.js';
import { createResizeController, type ResizeController } from './terminal-controller.js';
import { adoptSocket, closeSocketRef } from './socket-slot.js';
import { TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK } from './terminal-prefs.js';
import { createSshUnmountCleanup } from './ssh-cleanup.js';
import { closeRemoteSessionOnce } from './session-cleanup.js';
import { classifyClose, isSessionGoneError, isTerminalSessionState } from './reconnect-policy.js';
import { describeError } from './error-text.js';

export function SecondaryTerminalPane({ host, client, active, fontSize, flexGrow, onClose }: { host: Host; client: RemoteDeckClient; active: boolean; fontSize: number; flexGrow: number; onClose: () => void }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const ctrlRef = useRef<ResizeController | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef('');
  const closedSessionIdsRef = useRef(new Set<string>());
  const [status, setStatus] = useState('연결 중…');
  const [failed, setFailed] = useState(false);

  /** Open one SSH session and attach to it; errors leave the 다시 연결 button on. */
  const connectRef = useRef<() => Promise<void>>(async () => undefined);
  connectRef.current = async () => {
    closeSocketRef(wsRef);
    setFailed(false);
    setStatus('연결 중…');
    try {
      const previous = sessionIdRef.current;
      if (previous) { closeRemoteSessionOnce(previous, closedSessionIdsRef.current, (id) => client.closeSession(id)); sessionIdRef.current = ''; }
      const created = await client.createSession({ hostId: host.id });
      sessionIdRef.current = created.id;
      if (created.requiresTrust) {
        setFailed(true);
        setStatus('먼저 주 터미널에서 호스트 키를 신뢰해 주세요');
        closeRemoteSessionOnce(created.id, closedSessionIdsRef.current, (id) => client.closeSession(id));
        sessionIdRef.current = '';
        return;
      }
      const ticket = await client.wsTicket(created.id, 'writer');
      const socket = client.connectSession(created.id, ticket.ticket);
      adoptSocket(wsRef, socket);
      socket.onopen = () => { setFailed(false); setStatus('연결됨'); termRef.current?.reset(); ctrlRef.current?.sendNow(); };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'output' || message.type === 'scrollback') termRef.current?.write(message.data.data);
          if (message.type === 'status' && isTerminalSessionState(message.data.status)) { setFailed(false); setStatus('종료됨'); sessionIdRef.current = ''; }
        } catch { /* ignore */ }
      };
      socket.onclose = (event) => {
        if (wsRef.current !== socket) return;
        wsRef.current = null;
        if (classifyClose(event.code, event.reason) === 'session-gone') { setFailed(false); setStatus('종료됨'); sessionIdRef.current = ''; }
        else { setFailed(true); setStatus('연결이 끊겼습니다'); }
      };
    } catch (error) {
      const message = describeError(error);
      if (isSessionGoneError(message)) { setFailed(false); setStatus('종료됨'); }
      else { setFailed(true); setStatus(`연결하지 못했습니다 · ${message}`); }
    }
  };

  useEffect(() => createSshUnmountCleanup(client, () => sessionIdRef.current, () => closeSocketRef(wsRef), closedSessionIdsRef.current), [client]);

  // Terminal lifecycle: create once, dispose on unmount (connect is a ref call
  // so re-running connect from the button never rebuilds the terminal).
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
    void connectRef.current();
    return () => { controller.dispose(); closeSocketRef(wsRef); terminal.dispose(); termRef.current = null; ctrlRef.current = null; };
  }, []);

  // Font size / tab activity / split ratio changes re-fit the terminal synchronously
  // before paint so the split snaps without a visible 1-frame jump.
  const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
  useIsoLayoutEffect(() => {
    const terminal = termRef.current;
    if (terminal && terminal.options.fontSize !== fontSize) terminal.options.fontSize = fontSize;
    ctrlRef.current?.fitNow();
  }, [fontSize, active, flexGrow]);

  return <div className="rd-term-subpane" style={{ flexGrow, flexBasis: 0 }}>
    <div className="rd-term-subhead">
      <span className="rd-term-subhead-title">보조 터미널</span>
      <span className="rd-term-subhead-status" data-tone={failed ? 'error' : undefined} aria-live="polite">{status}</span>
      {failed && <button type="button" className="rd-font-btn" onClick={() => { void connectRef.current(); }}>다시 연결</button>}
      <button type="button" className="rd-font-btn" aria-label="보조 터미널 닫기" title="보조 터미널 닫기" onClick={onClose}>닫기</button>
    </div>
    <div className="rd-terminal-wrap" ref={mountRef} />
  </div>;
}
