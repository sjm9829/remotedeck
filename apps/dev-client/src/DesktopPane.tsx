// Remote-desktop (RDP/VNC) workspace pane backed by a Guacamole client.
//
// One mount owns one desktop session: it sizes the session to the pane box,
// wires the Guacamole tunnel/client (see desktop-tunnel.ts for the wire
// contract), and tears everything down — keyboard reset, disconnect,
// closeDesktopSession — on unmount or manual reconnect.

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { RemoteDeckClient } from '@remotedeck/client-sdk';
import type { Host } from '@remotedeck/types';
import { Guacamole, type GuacamoleTypes } from './guac.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { createDesktopTunnel } from './desktop-tunnel.js';
import { KEYSYM, desktopErrorText, desktopRequestSize, fitScale, textToKeysyms } from './desktop-input.js';
import { describeError } from './error-text.js';
import type { WorkspaceTab } from './workspace-tabs.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export type DesktopPaneStatus = 'idle' | 'connecting' | 'connected' | 'error';

const STATUS_LABELS: Record<DesktopPaneStatus, string> = { idle: '연결 끊김', connecting: '연결 중', connected: '연결됨', error: '오류' };

/** Callback shape of both Guacamole.Mouse and the touch variants. */
type PointerLike = { onmousedown: unknown; onmouseup: unknown; onmousemove: unknown; onEach?: (events: string[], handler: (event: { state?: GuacamoleTypes.Mouse.State }) => void) => void };

// Runtime 1.6 accepts a properties object for Mouse.State; the @types package
// models the legacy positional form, so go through a cast.
const MouseState = Guacamole.Mouse.State as unknown as new (properties: Record<string, unknown>) => GuacamoleTypes.Mouse.State;

export function DesktopPane({ tab, host, client, active, isMobile = false, onStatus, onSessionId }: { tab: WorkspaceTab; host: Host; client: RemoteDeckClient; active: boolean; fontSize?: number; onFontStep?: (delta: number) => void; containerWidth?: number; isMobile?: boolean; onStatus?: (tabId: string, status: DesktopPaneStatus) => void; onSessionId?: (tabId: string, sessionId: string | null) => void; }) {
  const screenRef = useRef<HTMLDivElement | null>(null);
  const hiddenInputRef = useRef<HTMLTextAreaElement | null>(null);
  const clientRef = useRef<GuacamoleTypes.Client | null>(null);
  const sessionRef = useRef<string | null>(null);
  const keyboardRef = useRef<GuacamoleTypes.Keyboard | null>(null);
  const pointerRef = useRef<PointerLike | null>(null);
  const scaleRef = useRef(1);
  const errorRef = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [status, setStatus] = useState<DesktopPaneStatus>('connecting');
  const [errorText, setErrorText] = useState('');
  const [remoteClipboard, setRemoteClipboard] = useState<string | null>(null);
  const [clipOpen, setClipOpen] = useState(false);
  const [clipDraft, setClipDraft] = useState('');
  const isTouchDevice = isMobile || (typeof window !== 'undefined' && 'ontouchstart' in window);
  const [touchMode, setTouchMode] = useState<'touchpad' | 'touchscreen'>('touchpad');
  const touchModeRef = useRef(touchMode);
  touchModeRef.current = touchMode;
  const [reconnectTick, setReconnectTick] = useState(0);
  const clipboardAllowed = host.options.clipboard !== false;

  // Mouse / touch input: coordinates are display-pixel space, so they must be
  // divided by the current fit scale before being sent to the server.
  const attachPointer = useCallback(() => {
    const previous = pointerRef.current;
    if (previous) { previous.onmousedown = null; previous.onmouseup = null; previous.onmousemove = null; }
    pointerRef.current = null;
    const element = clientRef.current?.getDisplay().getElement();
    if (!element) return;
    const touch = isMobile || (typeof window !== 'undefined' && 'ontouchstart' in window);
    const Ctor = (touch ? (touchModeRef.current === 'touchscreen' ? Guacamole.Mouse.Touchscreen : Guacamole.Mouse.Touchpad) : Guacamole.Mouse) as unknown as new (element: HTMLElement) => PointerLike;
    const pointer = new Ctor(element);
    const send = (event: { state?: GuacamoleTypes.Mouse.State }) => {
      const gc = clientRef.current;
      if (!gc) return;
      const raw = (event.state ?? event) as GuacamoleTypes.Mouse.State & { x: number; y: number };
      const scale = scaleRef.current || 1;
      gc.sendMouseState(new MouseState({ ...raw, x: raw.x / scale, y: raw.y / scale }));
    };
    // 1.6 ships onEach; older builds only expose the per-event callbacks.
    if (typeof pointer.onEach === 'function') pointer.onEach(['mousedown', 'mousemove', 'mouseup'], send);
    else { pointer.onmousedown = send; pointer.onmouseup = send; pointer.onmousemove = send; }
    pointerRef.current = pointer;
  }, [isMobile]);

  useEffect(() => {
    const container = screenRef.current;
    if (!container) return;
    let disposed = false;
    let sendSizeTimer: number | null = null;
    let observer: ResizeObserver | null = null;
    errorRef.current = false;
    setStatus('connecting');
    setErrorText('');
    setRemoteClipboard(null);
    onStatus?.(tab.id, 'connecting');

    const applyScale = () => {
      const gc = clientRef.current;
      if (!gc) return;
      const display = gc.getDisplay();
      const scale = fitScale(display.getWidth(), display.getHeight(), container.clientWidth, container.clientHeight);
      scaleRef.current = scale > 0 ? scale : 1;
      try { display.scale(scaleRef.current); } catch { /* display not ready yet */ }
    };

    // RDP only: follow pane resizes with a debounced size request so the remote
    // desktop re-renders at the new resolution.
    const scheduleSendSize = () => {
      if (host.protocol !== 'rdp') return;
      if (sendSizeTimer !== null) window.clearTimeout(sendSizeTimer);
      sendSizeTimer = window.setTimeout(() => {
        sendSizeTimer = null;
        const gc = clientRef.current;
        if (!gc || disposed) return;
        const rect = container.getBoundingClientRect();
        const size = desktopRequestSize(rect.width, rect.height, window.devicePixelRatio || 1);
        gc.sendSize(size.width, size.height);
      }, 300);
    };

    const run = async () => {
      try {
        const rect = container.getBoundingClientRect();
        const size = desktopRequestSize(rect.width, rect.height, window.devicePixelRatio || 1);
        const session = await client.createDesktopSession({ hostId: host.id, width: size.width, height: size.height, dpi: size.dpi });
        if (disposed) { void client.closeDesktopSession(session.id).catch(() => undefined); return; }
        sessionRef.current = session.id;
        onSessionId?.(tab.id, session.id);
        const tunnel = createDesktopTunnel({
          sessionId: session.id,
          issueTicket: (sessionId) => client.desktopWsTicket(sessionId),
          wsUrl: (sessionId) => client.desktopWsUrl(sessionId),
        });
        const gc = new Guacamole.Client(tunnel);
        clientRef.current = gc;
        const display = gc.getDisplay();
        display.onresize = () => applyScale();
        gc.onstatechange = (state) => {
          if (disposed) return;
          if (state === 3) { setStatus('connected'); onStatus?.(tab.id, 'connected'); return; }
          if (state === 4 || state === 5) {
            const next: DesktopPaneStatus = errorRef.current ? 'error' : 'idle';
            setStatus(next);
            onStatus?.(tab.id, next);
          }
        };
        gc.onerror = (guacStatus) => {
          if (disposed) return;
          errorRef.current = true;
          setErrorText(desktopErrorText(guacStatus.code, guacStatus.message));
          setStatus('error');
          onStatus?.(tab.id, 'error');
          try { gc.disconnect(); } catch { /* already down */ }
        };
        gc.onclipboard = (stream, mimetype) => {
          if (disposed || mimetype !== 'text/plain') return;
          const reader = new Guacamole.StringReader(stream);
          let text = '';
          reader.ontext = (chunk) => { text += chunk; };
          reader.onend = () => { if (!disposed) setRemoteClipboard(text); };
        };
        container.appendChild(display.getElement());
        attachPointer();
        const keyboard = new Guacamole.Keyboard(container);
        keyboard.onkeydown = (keysym) => {
          const target = clientRef.current;
          if (!target || !activeRef.current) return false;
          target.sendKeyEvent(1, keysym);
          return false;
        };
        keyboard.onkeyup = (keysym) => {
          const target = clientRef.current;
          if (!target || !activeRef.current) return;
          target.sendKeyEvent(0, keysym);
        };
        keyboardRef.current = keyboard;
        gc.connect('');
        applyScale();
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => { applyScale(); scheduleSendSize(); });
          observer.observe(container);
        }
      } catch (error) {
        if (disposed) return;
        errorRef.current = true;
        setErrorText(desktopErrorText(-1, describeError(error)));
        setStatus('error');
        onStatus?.(tab.id, 'error');
      }
    };
    void run();

    return () => {
      disposed = true;
      if (observer) observer.disconnect();
      if (sendSizeTimer !== null) window.clearTimeout(sendSizeTimer);
      const keyboard = keyboardRef.current;
      if (keyboard) { keyboard.reset(); keyboard.onkeydown = null; keyboard.onkeyup = null; }
      keyboardRef.current = null;
      const pointer = pointerRef.current;
      if (pointer) { pointer.onmousedown = null; pointer.onmouseup = null; pointer.onmousemove = null; }
      pointerRef.current = null;
      const gc = clientRef.current;
      clientRef.current = null;
      if (gc) { try { gc.disconnect(); } catch { /* already down */ } }
      const sessionId = sessionRef.current;
      sessionRef.current = null;
      if (sessionId) {
        onSessionId?.(tab.id, null);
        void client.closeDesktopSession(sessionId).catch(() => undefined);
      }
      container.textContent = '';
    };
  }, [tab.id, host.id, host.protocol, reconnectTick, client, attachPointer, onStatus, onSessionId]);

  // Toggle between touchpad (local pointer) and touchscreen (direct taps).
  useEffect(() => {
    if (clientRef.current) attachPointer();
  }, [touchMode, attachPointer]);

  const reconnect = () => setReconnectTick((tick) => tick + 1);
  const canReconnect = status === 'idle' || status === 'error';

  const sendCtrlAltDel = () => {
    const gc = clientRef.current;
    if (!gc) return;
    for (const keysym of [KEYSYM.CTRL_L, KEYSYM.ALT_L, KEYSYM.DELETE]) gc.sendKeyEvent(1, keysym);
    for (const keysym of [KEYSYM.DELETE, KEYSYM.ALT_L, KEYSYM.CTRL_L]) gc.sendKeyEvent(0, keysym);
  };

  const sendClipText = () => {
    const gc = clientRef.current;
    if (!gc || clipDraft === '') return;
    const writer = new Guacamole.StringWriter(gc.createClipboardStream('text/plain'));
    writer.sendText(clipDraft);
    writer.sendEnd();
    setClipOpen(false);
  };

  const copyRemoteClipboard = () => {
    if (remoteClipboard === null || remoteClipboard === '') return;
    void navigator.clipboard?.writeText(remoteClipboard).catch(() => undefined);
  };

  // Soft-keyboard text goes out as keysyms. While an IME is composing (Korean
  // jamo, Japanese kana) the field holds an unfinished syllable, so nothing is
  // sent until composition ends; whichever of compositionend / input fires
  // last finds the field already flushed, so text is never sent twice.
  const flushHiddenInput = (element: HTMLTextAreaElement) => {
    const text = element.value;
    element.value = '';
    const gc = clientRef.current;
    if (gc && text) for (const keysym of textToKeysyms(text)) { gc.sendKeyEvent(1, keysym); gc.sendKeyEvent(0, keysym); }
  };
  const sendHiddenInput = (event: FormEvent<HTMLTextAreaElement>) => {
    if ((event.nativeEvent as InputEvent).isComposing) return;
    flushHiddenInput(event.currentTarget);
  };

  const hiddenKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // Backspace inside an IME composition edits the syllable locally.
    if (event.key !== 'Backspace' || event.nativeEvent.isComposing || event.currentTarget.value !== '') return;
    event.preventDefault();
    const gc = clientRef.current;
    if (!gc) return;
    gc.sendKeyEvent(1, KEYSYM.BACKSPACE);
    gc.sendKeyEvent(0, KEYSYM.BACKSPACE);
  };

  return <section id={`${tab.id}-panel`} role="tabpanel" className="rd-workspace rd-desktop" aria-label={`${tab.label} 작업 공간`} hidden={!active} data-workspace-id={tab.id}>
    <div className="rd-workspace-toolbar"><div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div><span className="rd-chip">{host.protocol === 'rdp' ? 'RDP' : 'VNC'}</span><span className={`rd-state rd-state--${status}`}>{STATUS_LABELS[status]}</span>{canReconnect && <Button size="sm" className="rd-reconnect" onClick={reconnect}>다시 연결</Button>}<button className="rd-font-btn" disabled={status !== 'connected'} onClick={sendCtrlAltDel}>Ctrl+Alt+Del</button>{clipboardAllowed && <button className="rd-font-btn" aria-expanded={clipOpen} onClick={() => setClipOpen((open) => !open)}>클립보드 보내기</button>}{clipboardAllowed && remoteClipboard !== null && remoteClipboard !== '' && <button className="rd-font-btn" title="원격 화면에서 복사한 텍스트를 이 브라우저 클립보드로 가져옵니다" onClick={copyRemoteClipboard}>원격 클립보드</button>}{isTouchDevice && <button aria-label="키보드" className="rd-font-btn" title="화상 키보드로 원격에 글자 입력" onClick={() => hiddenInputRef.current?.focus()}><Icon name="keyboard" /></button>}{isTouchDevice && <button className="rd-font-btn" aria-pressed={touchMode === 'touchscreen'} title={touchMode === 'touchpad' ? '화면을 직접 누르는 방식으로 전환' : '마우스처럼 조작하는 방식으로 전환'} onClick={() => setTouchMode((mode) => (mode === 'touchpad' ? 'touchscreen' : 'touchpad'))}>{touchMode === 'touchpad' ? '터치패드' : '터치스크린'}</button>}<button aria-label="전체화면" title="전체화면" className="rd-font-btn" onClick={() => { void screenRef.current?.requestFullscreen?.().catch(() => undefined); }}><Icon name="maximize" /></button></div>
    {clipboardAllowed && clipOpen && <div className="rd-desktop-clip"><textarea aria-label="보낼 텍스트" placeholder="원격 화면으로 보낼 텍스트를 입력하세요" rows={3} spellCheck={false} value={clipDraft} onChange={(event) => setClipDraft(event.target.value)} /><div className="rd-modal-actions"><Button aria-label="닫기" title="닫기" iconOnly  onClick={() => setClipOpen(false)}><Icon name="close" /></Button><Button aria-label="보내기" title="보내기" iconOnly variant="primary" disabled={clipDraft === ''} onClick={sendClipText}><Icon name="send" /></Button></div></div>}
    <div className="rd-desktop-stage">
      <div ref={screenRef} className="rd-desktop-screen" tabIndex={0} role="application" aria-label={`${host.name} 원격 화면`} onClick={(event) => event.currentTarget.focus()} />
      {status === 'connecting' && <div className="rd-desktop-overlay" data-tone="progress"><div className="rd-desktop-overlay-card" role="status" aria-live="polite"><span className="rd-term-overlay-spinner" aria-hidden="true" />연결하는 중입니다</div></div>}
      {status === 'error' && <div className="rd-desktop-overlay" data-tone="error"><div className="rd-desktop-overlay-card" role="alert"><strong>원격 화면 오류</strong><span className="rd-desktop-overlay-detail">{errorText}</span><Button size="sm" onClick={reconnect}>다시 연결</Button></div></div>}
      {status === 'idle' && <div className="rd-desktop-overlay" data-tone="warn"><div className="rd-desktop-overlay-card" role="status"><strong>연결이 끊겼습니다</strong><Button size="sm" onClick={reconnect}>다시 연결</Button></div></div>}
    </div>
    {isTouchDevice && <textarea ref={hiddenInputRef} className="rd-desktop-hidden-input" aria-label="원격 키보드 입력" defaultValue="" onInput={sendHiddenInput} onCompositionEnd={(event) => flushHiddenInput(event.currentTarget)} onKeyDown={hiddenKeyDown} autoComplete="off" autoCapitalize="none" spellCheck={false} />}
  </section>;
}
