import type { Host } from '@remotedeck/types';
import type { KeyboardEvent, Ref, RefObject, ReactNode } from 'react';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { ActionMenu, type ActionMenuItem } from './vendor/jmlab-ui/react/ActionMenu.js';
import { IconBolt, IconCopy, IconDockLeft, IconGrid, IconLink, IconMaximize, IconPaste, IconSearch, IconSplitH, IconSplitV, IconTerminal } from './icons.js';
import { FONT_MAX, FONT_MIN } from './terminal-prefs.js';
import type { PendingSshTrust } from './ssh-trust-flow.js';
import type { SshUiState } from './terminal-overlay.js';
import type { LayoutPreset, SplitDirection } from './pane-tree.js';
import { reconnectLabel } from './WorkspacePane.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export type WorkspaceToolbarProps = {
  host: Host;
  sshState: SshUiState;
  sshStatus: string;
  fontSize: number;
  onFontStep?: (delta: number) => void;
  pendingTrust: PendingSshTrust | null;
  onApproveTrust: () => void;
  searchOpen: boolean;
  searchInputRef: Ref<HTMLInputElement> & RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  searchCaseSensitive: boolean;
  onToggleSearchCaseSensitive: () => void;
  searchRegex: boolean;
  onToggleSearchRegex: () => void;
  searchResult: { index: number; count: number } | null;
  findInTerminal: (dir: 'next' | 'previous') => void;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onSnippetOpen: () => void;
  onManualReconnect: () => void;
  onCopyTerminal: () => void;
  onPasteClipboard: () => void;
  sshCollapsed: boolean;
  sftpCollapsed: boolean;
  paneCount: number;
  canSplitMore: boolean;
  zoomed: boolean;
  onSplitFocused: (dir: SplitDirection) => void;
  onApplyPreset: (preset: LayoutPreset) => void;
  onOpenLayoutPresets: () => void;
  linkEdgeCount?: number;
  onOpenPaneLinks?: () => void;
  onToggleZoom: () => void;
  onToggleSshCollapsed: () => void;
  onToggleSftpCollapsed: () => void;
  compact?: boolean;
};

type DirectTool = {
  id: string;
  label: string;
  title: string;
  icon: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

export function WorkspaceToolbar({ host, sshState, sshStatus, fontSize, onFontStep, pendingTrust, onApproveTrust, searchOpen, searchInputRef, searchQuery, onSearchQueryChange, searchCaseSensitive, onToggleSearchCaseSensitive, searchRegex, onToggleSearchRegex, searchResult, findInTerminal, onOpenSearch, onCloseSearch, onSnippetOpen, onManualReconnect, onCopyTerminal, onPasteClipboard, sshCollapsed, sftpCollapsed, paneCount, canSplitMore, zoomed, onSplitFocused, onOpenLayoutPresets, linkEdgeCount = 0, onOpenPaneLinks, onToggleZoom, onToggleSshCollapsed, onToggleSftpCollapsed, compact = false }: WorkspaceToolbarProps) {
  const reconnect = reconnectLabel(sshState);
  if (compact) {
    const directTools: DirectTool[] = [
      { id: 'search', label: '터미널 내용 검색', title: '터미널 내용 검색 (Ctrl+F)', icon: <IconSearch size={15} />, pressed: searchOpen, onSelect: onOpenSearch },
      { id: 'snippet', label: '명령어 스니펫', title: '명령어 스니펫 (Ctrl+Shift+P)', icon: <IconBolt size={15} />, disabled: sshState !== 'attached', onSelect: onSnippetOpen },
      { id: 'copy', label: '복사', title: '선택한 내용 복사 · 선택이 없으면 텍스트 뷰어로 열립니다', icon: <IconCopy size={15} />, onSelect: onCopyTerminal },
      { id: 'paste', label: '붙여넣기', title: '클립보드 붙여넣기 · 이미지는 서버에 올린 뒤 경로를 입력합니다', icon: <IconPaste size={15} />, onSelect: onPasteClipboard },
    ];
    const overflow: ActionMenuItem[] = [
      { label: '글자 작게', disabled: fontSize <= FONT_MIN, onSelect: () => onFontStep?.(-1) },
      { label: '글자 크게', disabled: fontSize >= FONT_MAX, onSelect: () => onFontStep?.(1) },
      { label: '터미널 좌우 분할', disabled: sshCollapsed || !canSplitMore, onSelect: () => onSplitFocused('horizontal') },
      { label: '터미널 상하 분할', disabled: sshCollapsed || !canSplitMore, onSelect: () => onSplitFocused('vertical') },
      { label: '레이아웃 프리셋', disabled: sshCollapsed, onSelect: onOpenLayoutPresets },
      ...(paneCount > 1 ? [{ label: '패인 최대화', disabled: sshCollapsed, onSelect: onToggleZoom }] : []),
      ...(paneCount > 1 && onOpenPaneLinks ? [{ label: '패인 관계 설정', disabled: sshCollapsed, onSelect: onOpenPaneLinks }] : []),
      ...(sftpCollapsed ? [{ label: 'SFTP 펼치기', onSelect: onToggleSftpCollapsed }] : []),
      { label: sshCollapsed ? 'SSH 펼치기' : 'SSH 접기', onSelect: onToggleSshCollapsed },
    ];
    const maxDirect = Math.max(0, 5 - (reconnect ? 1 : 0) - 1);
    const shown = directTools.slice(0, maxDirect);
    const cut = directTools.slice(maxDirect).map((tool): ActionMenuItem => ({ label: tool.label, disabled: tool.disabled, onSelect: tool.onSelect }));
    return <>
      <div className="rd-workspace-toolbar">
        <div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div>
        {sshState !== 'attached' && <span className={`rd-state rd-state--${sshState}`}>{sshStatus}</span>}
        {reconnect && <Button size="sm" className="rd-reconnect" onClick={onManualReconnect}>{reconnect}</Button>}
        <span className="rd-tool-group" role="group" aria-label="터미널 도구">
          {shown.map((tool) => <button key={tool.id} type="button" className="rd-tb-icon" aria-label={tool.label} aria-pressed={tool.pressed} title={tool.title} disabled={tool.disabled} onClick={tool.onSelect}>{tool.icon}</button>)}
          <ActionMenu label="추가 도구" items={[...cut, ...overflow]} triggerClassName="rd-tool-menu" />
        </span>
      </div>
      {pendingTrust && <div className="rd-trust" role="alert"><strong>SSH 호스트 키를 확인해 주세요.</strong><code>{pendingTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={onApproveTrust}>신뢰하고 기존 세션 연결</Button></div>}
      {searchOpen && <div className="rd-term-search" role="search"><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input ref={searchInputRef} type="search" aria-label="터미널 내용 검색" placeholder="터미널 내용 검색" value={searchQuery} onChange={(event) => onSearchQueryChange(event.target.value)} onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') { event.preventDefault(); findInTerminal(event.shiftKey ? 'previous' : 'next'); } else if (event.key === 'Escape') { event.preventDefault(); onCloseSearch(); } }} /></label><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchCaseSensitive} aria-label="대소문자 구분" title="대소문자 구분" onClick={onToggleSearchCaseSensitive}>Aa</button><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchRegex} aria-label="정규식 검색" title="정규식 검색" onClick={onToggleSearchRegex}>.*</button><button title="이전 일치" className="rd-font-btn" aria-label="이전 일치" onClick={() => findInTerminal('previous')}><Icon name="back" /></button><button title="다음 일치" className="rd-font-btn" aria-label="다음 일치" onClick={() => findInTerminal('next')}><Icon name="chevron" /></button>{searchQuery.trim() !== '' && searchResult && <span className="rd-term-search-count" aria-live="polite">{searchResult.count > 0 ? `${searchResult.index + 1}/${searchResult.count}` : '0건'}</span>}<button title="검색 닫기" className="rd-font-btn" aria-label="검색 닫기" onClick={onCloseSearch}><Icon name="close" /></button></div>}
    </>;
  }
  return <>
    <div className="rd-workspace-toolbar">
      <div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div>
      {sshState !== 'attached' && <span className={`rd-state rd-state--${sshState}`}>{sshStatus}</span>}
      {reconnect && <Button size="sm" className="rd-reconnect" onClick={onManualReconnect}>{reconnect}</Button>}
      <span className="rd-tool-group" role="group" aria-label="터미널 도구">
        <button type="button" className="rd-tb-icon" aria-label="터미널 내용 검색" aria-pressed={searchOpen} title="터미널 내용 검색 (Ctrl+F)" onClick={onOpenSearch}><IconSearch size={15} /></button>
        <button type="button" className="rd-tb-icon" aria-label="명령어 스니펫" disabled={sshState !== 'attached'} title="명령어 스니펫 (Ctrl+Shift+P)" onClick={onSnippetOpen}><IconBolt size={15} /></button>
        <span className="rd-clip-controls" role="group" aria-label="터미널 클립보드">
          <button type="button" className="rd-tb-icon" aria-label="복사" title="선택한 내용 복사 · 선택이 없으면 텍스트 뷰어로 열립니다" onClick={onCopyTerminal}><IconCopy size={15} /></button>
          <button type="button" className="rd-tb-icon" aria-label="붙여넣기" title="클립보드 붙여넣기 · 이미지는 서버에 올린 뒤 경로를 입력합니다" onClick={onPasteClipboard}><IconPaste size={15} /></button>
        </span>
      </span>
      <span className="rd-tb-sep" aria-hidden="true" />
      <span className="rd-font-controls" role="group" aria-label="터미널 글자 크기">
        <button type="button" className="rd-tb-icon rd-tb-font-step" aria-label="글자 작게" title="글자 작게" disabled={fontSize <= FONT_MIN} onClick={() => onFontStep?.(-1)}><Icon name="minus" /></button>
        <span className="rd-font-size" aria-live="polite">{fontSize}</span>
        <button type="button" className="rd-tb-icon rd-tb-font-step" aria-label="글자 크게" title="글자 크게" disabled={fontSize >= FONT_MAX} onClick={() => onFontStep?.(1)}><Icon name="plus" /></button>
      </span>
      <span className="rd-tb-sep rd-desk-only" aria-hidden="true" />
      <span className="rd-tool-group rd-desk-only" role="group" aria-label="패인 레이아웃">
        <button type="button" className="rd-tb-icon" aria-label="터미널 좌우 분할" disabled={sshCollapsed || !canSplitMore} title="포커스된 터미널 좌우 분할 (Alt+Shift+D)" onClick={() => onSplitFocused('horizontal')}><IconSplitH size={15} /></button>
        <button type="button" className="rd-tb-icon" aria-label="터미널 상하 분할" disabled={sshCollapsed || !canSplitMore} title="포커스된 터미널 상하 분할 (Alt+Shift+E)" onClick={() => onSplitFocused('vertical')}><IconSplitV size={15} /></button>
        <button type="button" className="rd-tb-icon" aria-label="레이아웃 프리셋" disabled={sshCollapsed} title="레이아웃 프리셋 (단일·좌우·2×2·저장)" onClick={onOpenLayoutPresets}><IconGrid size={15} /></button>
        {paneCount > 1 && <button type="button" className="rd-tb-icon" aria-label="패인 최대화" aria-pressed={zoomed} disabled={sshCollapsed} title={zoomed ? '패인 크기 복원 (Alt+Shift+Z)' : '포커스된 패인 최대화 (Alt+Shift+Z)'} onClick={onToggleZoom}><IconMaximize size={15} /></button>}
        {paneCount > 1 && onOpenPaneLinks && <button type="button" className="rd-tb-icon rd-tb-link" aria-label="패인 관계 설정" disabled={sshCollapsed} title="에이전트 패인 간 관계 및 통신 설정" onClick={onOpenPaneLinks}><IconLink size={15} />{linkEdgeCount > 0 && <span className="rd-tb-badge">{linkEdgeCount}</span>}</button>}
      </span>
      <span className="rd-tb-sep rd-desk-only" aria-hidden="true" />
      <span className="rd-tool-group rd-desk-only" role="group" aria-label="패널 표시">
        {sftpCollapsed && <button type="button" className="rd-tb-icon" aria-expanded={false} aria-label="SFTP 펼치기" title="SFTP 파일 창 펼치기" onClick={onToggleSftpCollapsed}><IconDockLeft /></button>}
        <button type="button" className="rd-tb-icon" aria-label={sshCollapsed ? 'SSH 펼치기' : 'SSH 접기'} aria-expanded={!sshCollapsed} aria-pressed={sshCollapsed} title={sshCollapsed ? 'SSH 터미널 펼치기' : 'SSH 터미널 접기'} onClick={onToggleSshCollapsed}><IconTerminal size={15} /></button>
      </span>
    </div>
    {pendingTrust && <div className="rd-trust" role="alert"><strong>SSH 호스트 키를 확인해 주세요.</strong><code>{pendingTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={onApproveTrust}>신뢰하고 기존 세션 연결</Button></div>}
    {searchOpen && <div className="rd-term-search" role="search"><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input ref={searchInputRef} type="search" aria-label="터미널 내용 검색" placeholder="터미널 내용 검색" value={searchQuery} onChange={(event) => onSearchQueryChange(event.target.value)} onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') { event.preventDefault(); findInTerminal(event.shiftKey ? 'previous' : 'next'); } else if (event.key === 'Escape') { event.preventDefault(); onCloseSearch(); } }} /></label><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchCaseSensitive} aria-label="대소문자 구분" title="대소문자 구분" onClick={onToggleSearchCaseSensitive}>Aa</button><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchRegex} aria-label="정규식 검색" title="정규식 검색" onClick={onToggleSearchRegex}>.*</button><button title="이전 일치" className="rd-font-btn" aria-label="이전 일치" onClick={() => findInTerminal('previous')}><Icon name="back" /></button><button title="다음 일치" className="rd-font-btn" aria-label="다음 일치" onClick={() => findInTerminal('next')}><Icon name="chevron" /></button>{searchQuery.trim() !== '' && searchResult && <span className="rd-term-search-count" aria-live="polite">{searchResult.count > 0 ? `${searchResult.index + 1}/${searchResult.count}` : '0건'}</span>}<button title="검색 닫기" className="rd-font-btn" aria-label="검색 닫기" onClick={onCloseSearch}><Icon name="close" /></button></div>}
  </>;
}
