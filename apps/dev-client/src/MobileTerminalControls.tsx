import type { KeyboardEvent } from 'react';
import { GlassLens } from './vendor/jmlab-ui/liquid-glass/glass-lens.js';
import { MOBILE_KEY_ROWS, type ModifierBar, type MobileKey } from './mobile-keys.js';
import { IconPaste } from './icons.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

// Row-2 ids drawn with the shared arrow icon of the same name (see .rd-mkey--arrow).
type ArrowId = 'up' | 'down' | 'left' | 'right';
const isArrowId = (id: string): id is ArrowId => id === 'up' || id === 'down' || id === 'left' || id === 'right';

export type MobileTerminalControlsProps = {
  hostName: string;
  tabId: string;
  mobileView: 'terminal' | 'files';
  onSelectView: (view: 'terminal' | 'files') => void;
  onSegmentKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  modBar: ModifierBar;
  onTapModifier: (name: 'ctrl' | 'alt') => void;
  onPressKey: (key: MobileKey) => void;
  onStopKeyRepeat: () => void;
  onCopyTerminal: () => void;
  onPasteClipboard: () => void;
};

export function MobileTerminalControls({ hostName, tabId, mobileView, onSelectView, onSegmentKeyDown, modBar, onTapModifier, onPressKey, onStopKeyRepeat, onCopyTerminal, onPasteClipboard }: MobileTerminalControlsProps) {
  const terminalPanelId = `${tabId}-terminal`;
  const filesPanelId = `${tabId}-files`;
  return <>
    <div className="rd-mobile-segments" role="tablist" aria-label={`${hostName} 작업 보기`} data-glass-host onKeyDown={onSegmentKeyDown}><GlassLens value={mobileView} /><button id={`${tabId}-terminal-tab`} role="tab" aria-selected={mobileView === 'terminal'} aria-controls={terminalPanelId} tabIndex={mobileView === 'terminal' ? 0 : -1} onClick={() => onSelectView('terminal')}>{mobileView === 'terminal' && <span data-glass-highlight aria-hidden="true" />}<span>터미널</span></button><button id={`${tabId}-files-tab`} role="tab" aria-selected={mobileView === 'files'} aria-controls={filesPanelId} tabIndex={mobileView === 'files' ? 0 : -1} onClick={() => onSelectView('files')}>{mobileView === 'files' && <span data-glass-highlight aria-hidden="true" />}<span>파일</span></button></div>
    <div className="rd-mobile-keys" role="toolbar" aria-label={`${hostName} 특수 키`} data-active={mobileView}>
      <div className="rd-mobile-keys-row">
        <button type="button" aria-pressed={modBar.armed.ctrl} className={`rd-mkey rd-mkey--mod${modBar.armed.ctrl ? ' is-active' : ''}${modBar.locked.ctrl ? ' is-locked' : ''}`} title={modBar.locked.ctrl ? 'Ctrl 고정됨 (누르면 해제)' : 'Ctrl (다음 키에 적용 · 두 번 누르면 고정)'} onPointerDown={(event) => { event.preventDefault(); onTapModifier('ctrl'); }}>Ctrl</button>
        <button type="button" aria-pressed={modBar.armed.alt} className={`rd-mkey rd-mkey--mod${modBar.armed.alt ? ' is-active' : ''}${modBar.locked.alt ? ' is-locked' : ''}`} title={modBar.locked.alt ? 'Alt 고정됨 (누르면 해제)' : 'Alt (다음 키에 적용 · 두 번 누르면 고정)'} onPointerDown={(event) => { event.preventDefault(); onTapModifier('alt'); }}>Alt</button>
        {MOBILE_KEY_ROWS[0].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className="rd-mkey" onPointerDown={(event) => { event.preventDefault(); onPressKey(key); }}>{key.label}</button>)}
        <button type="button" title="터미널 내용 복사" aria-label="터미널 내용 복사" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={onCopyTerminal}><Icon name="copy" /></button>
        <button type="button" title="클립보드 붙여넣기 (이미지 포함)" aria-label="클립보드 붙여넣기" className="rd-mkey rd-mkey--paste" onPointerDown={(event) => event.preventDefault()} onClick={onPasteClipboard}><IconPaste size={18} /></button>
      </div>
      <div className="rd-mobile-keys-row">
        {MOBILE_KEY_ROWS[1].map((key) => <button key={key.id} type="button" title={key.title} aria-label={key.title} className={`rd-mkey${isArrowId(key.id) ? ' rd-mkey--arrow' : ''}`} onPointerDown={(event) => { event.preventDefault(); onPressKey(key); }} onPointerUp={onStopKeyRepeat} onPointerCancel={onStopKeyRepeat} onPointerLeave={onStopKeyRepeat}>{isArrowId(key.id) ? <Icon name={key.id} /> : key.label}</button>)}
      </div>
    </div>
  </>;
}
