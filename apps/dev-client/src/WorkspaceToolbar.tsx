import type { Host } from '@remotedeck/types';
import type { KeyboardEvent, Ref, RefObject } from 'react';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { IconSearch } from './icons.js';
import { FONT_MAX, FONT_MIN } from './terminal-prefs.js';
import type { PendingSshTrust } from './ssh-trust-flow.js';
import type { SshUiState } from './terminal-overlay.js';
import type { LayoutPreset, SplitDirection } from './pane-tree.js';
import { reconnectLabel } from './WorkspacePane.js';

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
};

export function WorkspaceToolbar({ host, sshState, sshStatus, fontSize, onFontStep, pendingTrust, onApproveTrust, searchOpen, searchInputRef, searchQuery, onSearchQueryChange, searchCaseSensitive, onToggleSearchCaseSensitive, searchRegex, onToggleSearchRegex, searchResult, findInTerminal, onOpenSearch, onCloseSearch, onSnippetOpen, onManualReconnect, onCopyTerminal, onPasteClipboard, sshCollapsed, sftpCollapsed, paneCount, canSplitMore, zoomed, onSplitFocused, onApplyPreset, onOpenLayoutPresets, linkEdgeCount = 0, onOpenPaneLinks, onToggleZoom, onToggleSshCollapsed, onToggleSftpCollapsed }: WorkspaceToolbarProps) {
  return <>
    <div className="rd-workspace-toolbar"><div className="rd-target"><strong>{host.name}</strong><span>{host.username}@{host.hostname}:{host.port}</span></div>{sshState !== 'attached' && <span className={`rd-state rd-state--${sshState}`}>{sshStatus}</span>}{reconnectLabel(sshState) && <Button size="sm" className="rd-reconnect" onClick={onManualReconnect}>{reconnectLabel(sshState)}</Button>}<button className="rd-font-btn" title="터미널 내용 검색 (Ctrl+F)" onClick={onOpenSearch}>검색</button><button className="rd-font-btn" disabled={sshState !== 'attached'} title="명령어 스니펫 (Ctrl+Shift+P)" onClick={onSnippetOpen}>스니펫</button><span className="rd-clip-controls" role="group" aria-label="터미널 클립보드"><button className="rd-font-btn" title="선택한 내용 복사 · 선택이 없으면 터미널 내용을 글자로 열어 고를 수 있습니다" onClick={onCopyTerminal}>복사</button><button className="rd-font-btn" title="클립보드 붙여넣기 · 이미지는 서버에 올린 뒤 경로를 입력합니다" onClick={onPasteClipboard}>붙여넣기</button></span><span className="rd-font-controls" role="group" aria-label="터미널 글자 크기"><button className="rd-font-btn" aria-label="글자 작게" disabled={fontSize <= FONT_MIN} onClick={() => onFontStep?.(-1)}>A−</button><span className="rd-font-size" aria-live="polite">{fontSize}</span><button className="rd-font-btn" aria-label="글자 크게" disabled={fontSize >= FONT_MAX} onClick={() => onFontStep?.(1)}>A+</button></span><span className="rd-tool-group rd-desk-only">{sftpCollapsed && <button className="rd-font-btn" aria-expanded={false} aria-label="SFTP 펼치기" title="파일 창 펼치기" onClick={onToggleSftpCollapsed}>SFTP 펼치기</button>}<button type="button" className="rd-font-btn" aria-label="터미널 좌우 분할" disabled={sshCollapsed || !canSplitMore} title="포커스된 터미널 좌우 분할 (Alt+Shift+D)" onClick={() => onSplitFocused('horizontal')}>좌우</button><button type="button" className="rd-font-btn" aria-label="터미널 상하 분할" disabled={sshCollapsed || !canSplitMore} title="포커스된 터미널 상하 분할 (Alt+Shift+E)" onClick={() => onSplitFocused('vertical')}>상하</button><button type="button" className="rd-font-btn" aria-label="2x2 그리드 분할" disabled={sshCollapsed} title="2×2 4분할 그리드 프리셋" onClick={() => onApplyPreset('grid2x2')}>2×2</button><button type="button" className="rd-font-btn" aria-label="레이아웃 프리셋" disabled={sshCollapsed} title="레이아웃 프리셋 저장 및 복원" onClick={onOpenLayoutPresets}>레이아웃</button>{onOpenPaneLinks && <button type="button" className="rd-font-btn" aria-label="패인 관계 설정" disabled={sshCollapsed} title="에이전트 패인 간 관계 및 통신 설정" onClick={onOpenPaneLinks}>{linkEdgeCount > 0 ? `관계 (${linkEdgeCount})` : '관계'}</button>}{paneCount > 1 && <button type="button" className="rd-font-btn" aria-label="패인 최대화" aria-pressed={zoomed} disabled={sshCollapsed} title="포커스된 패인 최대화/복원 (Alt+Shift+Z)" onClick={onToggleZoom}>{zoomed ? '복원' : '줌'}</button>}<button className="rd-font-btn" aria-label={sshCollapsed ? 'SSH 펼치기' : 'SSH 접기'} aria-expanded={!sshCollapsed} title={sshCollapsed ? '터미널 펼치기' : '터미널 접기'} onClick={onToggleSshCollapsed}>{sshCollapsed ? 'SSH 펼치기' : 'SSH 접기'}</button></span></div>
    {pendingTrust && <div className="rd-trust" role="alert"><strong>SSH 호스트 키를 확인해 주세요.</strong><code>{pendingTrust.fingerprint}</code><Button variant="primary" size="sm" onClick={onApproveTrust}>신뢰하고 기존 세션 연결</Button></div>}
    {searchOpen && <div className="rd-term-search" role="search"><label className="rd-search app-search"><span aria-hidden="true"><IconSearch size={14} /></span><input ref={searchInputRef} type="search" aria-label="터미널 내용 검색" placeholder="터미널 내용 검색" value={searchQuery} onChange={(event) => onSearchQueryChange(event.target.value)} onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') { event.preventDefault(); findInTerminal(event.shiftKey ? 'previous' : 'next'); } else if (event.key === 'Escape') { event.preventDefault(); onCloseSearch(); } }} /></label><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchCaseSensitive} aria-label="대소문자 구분" title="대소문자 구분" onClick={onToggleSearchCaseSensitive}>Aa</button><button type="button" className="rd-font-btn rd-search-opt" aria-pressed={searchRegex} aria-label="정규식 검색" title="정규식 검색" onClick={onToggleSearchRegex}>.*</button><button className="rd-font-btn" aria-label="이전 일치" onClick={() => findInTerminal('previous')}>이전</button><button className="rd-font-btn" aria-label="다음 일치" onClick={() => findInTerminal('next')}>다음</button>{searchQuery.trim() !== '' && searchResult && <span className="rd-term-search-count" aria-live="polite">{searchResult.count > 0 ? `${searchResult.index + 1}/${searchResult.count}` : '0건'}</span>}<button className="rd-font-btn" aria-label="검색 닫기" onClick={onCloseSearch}>닫기</button></div>}
  </>;
}
