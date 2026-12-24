// Quick Connect palette: search every saved host and jump to it (modal).
// All ranking lives in quick-connect.ts; this component only renders it.

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Host } from '@remotedeck/types';
import { folderOf } from './host-folders.js';
import { hostLedLabel, type HostLedStatus } from './host-status.js';
import { rankQuickConnect, type IsArchivedHost } from './quick-connect.js';
import { IconClose, IconPlus, IconSearch } from './icons.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';

export interface QuickConnectProps {
  hosts: readonly Host[];
  recent: Record<string, number>;
  /** LED status per host (App computes it from live tabs + reachability). */
  statusOf: (host: Host) => HostLedStatus;
  isArchived: IsArchivedHost;
  onClose: () => void;
  /** Enter: open like a host-list click (existing tab is focused, else a new one). */
  onSelect: (host: Host) => void;
  /** Ctrl/⌘+Enter: always a fresh tab for the host. */
  onOpenNew: (host: Host) => void;
  /** The "새 호스트 추가" action when nothing matches. */
  onAddHost: () => void;
}

export function QuickConnect({ hosts, recent, statusOf, isArchived, onClose, onSelect, onOpenNew, onAddHost }: QuickConnectProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = rankQuickConnect(hosts, query, recent, { isArchived });
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus();
  }, []);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, listId]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length === 0) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + delta + results.length) % results.length);
    } else if (event.key === 'Enter') {
      // Enter that finishes a Hangul (IME) composition must not open a host.
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      const host = results[active] ?? results[0];
      if (host) (event.ctrlKey || event.metaKey ? onOpenNew : onSelect)(host);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };
  /* 2026-12-05: closing used to depend on Esc (no keyboard on a phone) or a
     mousedown on the scrim — on a phone the box fills the sheet and the rim is
     a few px, so the palette could not be dismissed. A visible ✕ joins the
     input row and the scrim also closes on click (touch fires click). */
  return <div className="rd-modal rd-quick" role="dialog" aria-modal="true" aria-label="빠른 연결" onKeyDown={onKeyDown} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="rd-quick-box">
      <div className="rd-quick-input-row">
        <span className="rd-quick-search-icon" aria-hidden="true"><IconSearch size={16} /></span>
        <input ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-opt-${active}` : undefined}
          aria-label="빠른 연결 검색" placeholder="이름 · 주소 · 폴더 · 태그 검색"
          autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button className="rd-quick-close" type="button" aria-label="빠른 연결 닫기" title="닫기 (Esc)" onClick={onClose}>
          <IconClose size={16} />
        </Button>
      </div>
      <ul id={listId} className="rd-quick-list" role="listbox" aria-label="빠른 연결 결과">
        {results.map((host, index) => {
          const status = statusOf(host);
          const folder = folderOf(host);
          return <li key={host.id} id={`${listId}-opt-${index}`} role="option" aria-selected={index === active}
            className="rd-quick-row" data-active={index === active}
            onMouseEnter={() => setActive(index)} onClick={() => onSelect(host)}>
            <span className={`rd-host-led rd-host-led--${status}`} role="img" aria-label={hostLedLabel(status)} />
            <span className="rd-quick-name">{host.name}</span>
            <span className="rd-quick-addr">{host.username}@{host.hostname}:{host.port}</span>
            {host.protocol !== 'ssh' && <span className="rd-chip">{host.protocol === 'rdp' ? 'RDP' : 'VNC'}</span>}
            {folder && <span className="rd-chip">{folder}</span>}
          </li>;
        })}
        {results.length === 0 && <li className="rd-quick-empty">일치하는 호스트가 없습니다<Button size="sm" type="button" onClick={onAddHost}><IconPlus size={14} />새 호스트 추가</Button></li>}
      </ul>
      <div className="rd-quick-hint">↑↓ 이동 · Enter 열기 · Ctrl+Enter 새 탭 · Esc 닫기</div>
    </div>
  </div>;
}
