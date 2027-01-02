import type { ChangeEvent, DragEvent as ReactDragEvent, KeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { SftpDock } from './terminal-prefs.js';
import type { PaneSide } from './dual-pane.js';
import type { SshUiState } from './terminal-overlay.js';
import { sftpBreadcrumbs } from './sftp-path.js';
import { formatMtime, formatSize, listingSummary, summarizeSelection, type SftpEntry, type SortDir, type SortKey } from './sftp-list.js';
import { clearSelection, selectAll, selectEntry, type Selection } from './sftp-selection.js';
import { IconChevronDown, IconColumns, IconDockBottom, IconDockLeft, IconEdit, IconEye, IconEyeOff, IconFile, IconFolder, IconFolderPlus, IconHome, IconMore, IconRefresh, IconTerminal, IconUp, IconUpload } from './icons.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { ActionMenu, type ActionMenuItem } from './vendor/jmlab-ui/react/ActionMenu.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export interface SftpBrowserColumnProps {
  side: PaneSide;
  withGlobalControls: boolean;
  compact?: boolean;
  path: string;
  files: readonly SftpEntry[];
  displayed: readonly SftpEntry[];
  fileFilter: string;
  selection: Selection;
  pathDraft: string | null;
  sortKey: SortKey;
  sortDir: SortDir;
  sftpId: string;
  sftpBusy: boolean;
  sftpStatus: string;
  sshState: SshUiState;
  showHidden: boolean;
  dual: boolean;
  dockAvailable: boolean;
  dockMode: SftpDock;
  sftpCollapsed: boolean;
  isDropTarget: boolean;
  isCoarsePointer: () => boolean;
  onNavigate: (path: string) => void;
  onNavigateUp: () => void;
  onGoHome: () => void;
  onStartPathEdit: (displayPath: string) => void;
  onPathDraftChange: (value: string) => void;
  onCancelPathEdit: () => void;
  onCommitPath: () => void;
  onOpenMkdir: () => void;
  onSelectUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onSendCdToTerminal: (path: string) => void;
  onToggleShowHidden: () => void;
  onToggleDual: () => void;
  onToggleDock: () => void;
  onToggleSftpCollapsed: () => void;
  onFileFilterChange: (value: string) => void;
  onToggleSort: (key: SortKey) => void;
  onSetSelection: (next: Selection) => void;
  onSetDropTarget: (active: boolean) => void;
  onDropUpload: (event: ReactDragEvent) => void;
  onClearContextMenu: () => void;
  onSelectRow: (event: ReactMouseEvent, name: string) => void;
  onOpenEntry: (entry: SftpEntry) => void;
  onOpenContextMenu: (event: ReactMouseEvent, entry: SftpEntry) => void;
  onRowKeyDown: (event: KeyboardEvent<HTMLLIElement>, entry: SftpEntry) => void;
  onOpenRowMenu: (event: ReactMouseEvent, entry: SftpEntry) => void;
  onDownloadSelection: () => void;
  onMoveSelection: () => void;
  onDeleteSelection: () => void;
}

/** Phone tool row: five direct tools, with the rest folded into one action menu. */
function CompactFileTools({
  path, sftpBusy, sftpId, sshState, showHidden, dockAvailable, dockMode, sftpCollapsed,
  withGlobalControls, onNavigate, onOpenMkdir, onSelectUpload, onSendCdToTerminal, onToggleShowHidden,
  onToggleDual, onToggleDock, onToggleSftpCollapsed,
}: Pick<SftpBrowserColumnProps, 'path' | 'sftpBusy' | 'sftpId' | 'sshState' | 'showHidden' | 'dockAvailable' | 'dockMode' | 'sftpCollapsed' | 'withGlobalControls' | 'onNavigate' | 'onOpenMkdir' | 'onSelectUpload' | 'onSendCdToTerminal' | 'onToggleShowHidden' | 'onToggleDual' | 'onToggleDock' | 'onToggleSftpCollapsed'>) {
  const refresh = <Button key="refresh" iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={() => onNavigate(path)} aria-label="파일 새로고침" title="새로고침"><IconRefresh /></Button>;
  const mkdir = <Button key="mkdir" iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={onOpenMkdir} aria-label="새 폴더" title="새 폴더"><IconFolderPlus /></Button>;
  const upload = <label key="upload" className="icon rd-tool rd-upload" title="업로드" aria-label="업로드"><IconUpload /><input type="file" aria-label="업로드할 파일 선택" disabled={sftpBusy} onChange={onSelectUpload} /></label>;
  const cd = <Button key="cd" iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sshState !== 'attached' || !sftpId} aria-label="터미널에서 현재 폴더로 이동" title="터미널을 현재 폴더로 이동 (cd)" onClick={() => onSendCdToTerminal(path)}><IconTerminal size={14} /></Button>;
  const hidden = <Button key="hidden" iconOnly variant="ghost" size="sm" className="rd-tool" aria-pressed={showHidden} active={showHidden} aria-label="숨김 파일 표시" title={showHidden ? '숨김 파일(.으로 시작) 숨기기' : '숨김 파일(.으로 시작) 표시'} onClick={onToggleShowHidden}>{showHidden ? <IconEye size={14} /> : <IconEyeOff size={14} />}</Button>;
  if (!withGlobalControls) return <>{refresh}{mkdir}{upload}{cd}{hidden}</>;
  const overflow: ActionMenuItem[] = [
    { label: '터미널에서 현재 폴더로 이동', disabled: sshState !== 'attached' || !sftpId, onSelect: () => onSendCdToTerminal(path) },
    { label: 'SFTP 창 분할', onSelect: onToggleDual },
    ...(dockAvailable ? [{ label: dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로', onSelect: onToggleDock }] : []),
    { label: 'SFTP 접기', onSelect: onToggleSftpCollapsed },
  ];
  return <>{refresh}{mkdir}{upload}{hidden}<ActionMenu label="파일 도구 더보기" items={overflow} triggerClassName="rd-tool-menu" /></>;
}

/** One SFTP file-browser column: breadcrumbs/path bar, tools, filter, sortable list, and status bar. */
export function SftpBrowserColumn(props: SftpBrowserColumnProps) {
  const {
    side, withGlobalControls, compact = false, path, files, displayed, fileFilter, selection, pathDraft,
    sortKey, sortDir, sftpId, sftpBusy, sftpStatus, sshState, showHidden, dual, dockAvailable,
    dockMode, sftpCollapsed, isDropTarget, isCoarsePointer,
    onNavigate, onNavigateUp, onGoHome, onStartPathEdit, onPathDraftChange, onCancelPathEdit, onCommitPath,
    onOpenMkdir, onSelectUpload, onSendCdToTerminal, onToggleShowHidden, onToggleDual, onToggleDock,
    onToggleSftpCollapsed, onFileFilterChange, onToggleSort, onSetSelection, onSetDropTarget,
    onDropUpload, onClearContextMenu, onSelectRow, onOpenEntry, onOpenContextMenu, onRowKeyDown,
    onOpenRowMenu, onDownloadSelection, onMoveSelection, onDeleteSelection,
  } = props;

  const selCount = selection.selected.size;
  const displayPath = path === '' ? '/' : `/${path}`;
  const crumbs = sftpBreadcrumbs(path);
  const summary = summarizeSelection(displayed, selection.selected);
  const sortMark = (key: SortKey) => sortKey === key ? <Icon name={sortDir === 'asc' ? 'up' : 'down'} /> : null;
  const ariaSort = (key: SortKey) => sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  const allSelected = displayed.length > 0 && selCount === displayed.length;
  const displayedNames = displayed.map((entry) => entry.name);

  return <>
    <div className="rd-path-row">
      <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={!path || sftpBusy} onClick={onNavigateUp} aria-label="상위 폴더" title="상위 폴더"><IconUp /></Button>
      <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={!sftpId || sftpBusy} onClick={onGoHome} aria-label="홈 폴더로 이동" title="홈 폴더로 이동 (~)"><IconHome size={14} /></Button>
      {pathDraft === null
        ? <>
          <nav className="rd-breadcrumbs" aria-label="SFTP 경로" onClick={(event) => { if (event.target === event.currentTarget) onStartPathEdit(displayPath); }}>
            {crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1;
              return <span className="rd-crumb-seg" key={crumb.path || '/'}>
                {index > 0 && <span className="rd-crumb-sep" aria-hidden="true">/</span>}
                <button type="button" className={`rd-crumb${last ? ' is-current' : ''}`} aria-current={last ? 'location' : undefined} title={crumb.path ? `/${crumb.path}` : '/'} onClick={() => onNavigate(crumb.path)}>{crumb.label}</button>
              </span>;
            })}
          </nav>
          <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label="경로 직접 입력" title="경로 직접 입력" onClick={() => onStartPathEdit(displayPath)}><IconEdit size={13} /></Button>
        </>
        : <input className="rd-path-input" type="text" aria-label="SFTP 경로" spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={sftpBusy || !sftpId} value={pathDraft ?? displayPath} autoFocus
          onChange={(event) => onPathDraftChange(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onCommitPath(); } else if (event.key === 'Escape') { event.preventDefault(); onCancelPathEdit(); } }}
          onBlur={onCommitPath} />}
    </div>
    <div className="rd-file-tools">
      {compact ? <CompactFileTools
        path={path}
        sftpBusy={sftpBusy}
        sftpId={sftpId}
        sshState={sshState}
        showHidden={showHidden}
        dockAvailable={dockAvailable}
        dockMode={dockMode}
        sftpCollapsed={sftpCollapsed}
        withGlobalControls={withGlobalControls}
        onNavigate={onNavigate}
        onOpenMkdir={onOpenMkdir}
        onSelectUpload={onSelectUpload}
        onSendCdToTerminal={onSendCdToTerminal}
        onToggleShowHidden={onToggleShowHidden}
        onToggleDual={onToggleDual}
        onToggleDock={onToggleDock}
        onToggleSftpCollapsed={onToggleSftpCollapsed}
      /> : <>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={() => onNavigate(path)} aria-label="파일 새로고침" title="새로고침"><IconRefresh /></Button>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sftpBusy} onClick={onOpenMkdir} aria-label="새 폴더" title="새 폴더"><IconFolderPlus /></Button>
        <label className="icon rd-tool rd-upload" title="업로드" aria-label="업로드"><IconUpload /><input type="file" aria-label="업로드할 파일 선택" disabled={sftpBusy} onChange={onSelectUpload} /></label>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" disabled={sshState !== 'attached' || !sftpId} aria-label="터미널에서 현재 폴더로 이동" title="터미널을 현재 폴더로 이동 (cd)" onClick={() => onSendCdToTerminal(path)}><IconTerminal size={14} /></Button>
        <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-pressed={showHidden} active={showHidden} aria-label="숨김 파일 표시" title={showHidden ? '숨김 파일(.으로 시작) 숨기기' : '숨김 파일(.으로 시작) 표시'} onClick={onToggleShowHidden}>{showHidden ? <IconEye size={14} /> : <IconEyeOff size={14} />}</Button>
        {withGlobalControls && <span className="rd-tool-group rd-desk-only"><span className="rd-tool-sep" aria-hidden="true" />
          <Button iconOnly size="sm" variant="ghost" className="rd-tool" active={dual} aria-pressed={dual} aria-label="SFTP 창 분할" title="두 개의 파일 창을 나란히 표시" onClick={onToggleDual}><IconColumns /></Button>
          {dockAvailable && <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label={dockMode === 'right' ? '파일 창을 아래로' : '파일 창을 왼쪽으로'} title={dockMode === 'right' ? '파일 창을 터미널 아래로 이동' : '파일 창을 터미널 왼쪽으로 이동'} onClick={onToggleDock}>{dockMode === 'right' ? <IconDockBottom /> : <IconDockLeft />}</Button>}
          <Button iconOnly variant="ghost" size="sm" className="rd-tool" aria-label="SFTP 접기" aria-expanded={!sftpCollapsed} title="파일 창 접기" onClick={onToggleSftpCollapsed}><IconChevronDown /></Button>
        </span>}
      </>}
    </div>
    <div className="rd-file-filter-row">
      <input type="search" className="rd-file-filter" aria-label="현재 폴더 파일 필터" placeholder="파일 필터…" spellCheck={false} autoComplete="off" value={fileFilter} onChange={(event) => onFileFilterChange(event.target.value)} />
    </div>
    <div className="rd-file-head" role="row">
      <span className="rd-check"><input type="checkbox" aria-label="전체 선택" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selCount > 0 && !allSelected; }} disabled={displayed.length === 0} onChange={() => onSetSelection(allSelected ? clearSelection() : selectAll(displayedNames))} /></span>
      <button className={`rd-file-th ${sortKey === 'name' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('name')} onClick={() => onToggleSort('name')}>이름 {sortMark('name')}</button>
      <button className={`rd-file-th rd-col-mtime ${sortKey === 'mtime' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('mtime')} onClick={() => onToggleSort('mtime')}>수정일 {sortMark('mtime')}</button>
      <button className={`rd-file-th rd-col-size ${sortKey === 'size' ? 'active' : ''}`} role="columnheader" aria-sort={ariaSort('size')} onClick={() => onToggleSort('size')}>크기 {sortMark('size')}</button>
      <span className="rd-file-th" />
    </div>
    <ul className={`rd-filelist${isDropTarget ? ' is-drop' : ''}`} role="listbox" aria-multiselectable="true"
      onDragOver={(event) => event.preventDefault()}
      onDragEnter={(event) => { if (event.dataTransfer?.types?.includes('Files')) onSetDropTarget(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onSetDropTarget(false); }}
      onDrop={(event) => { onSetDropTarget(false); onDropUpload(event); }}>
      {displayed.map((entry) => {
        const selected = selection.selected.has(entry.name);
        const isDir = entry.type === 'directory';
        const mtime = formatMtime(entry.mtime);
        const size = isDir ? '' : formatSize(entry.size);
        return <li className="rd-file-row" key={`${side}/${entry.name}`} role="option" aria-selected={selected} tabIndex={0} title={[entry.name, mtime, isDir ? '폴더' : size].filter(Boolean).join(' · ')}
          onClick={(event) => { if (isCoarsePointer() && isDir && !event.ctrlKey && !event.metaKey && !event.shiftKey) { onClearContextMenu(); onOpenEntry(entry); return; } onSelectRow(event, entry.name); }}
          onDoubleClick={() => onOpenEntry(entry)} onContextMenu={(event) => onOpenContextMenu(event, entry)} onKeyDown={(event) => onRowKeyDown(event, entry)}>
          <span className="rd-check" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`${entry.name} 선택`} checked={selected} onChange={() => onSetSelection(selectEntry(displayedNames, entry.name, { additive: true }, selection))} /></span>
          <span className="rd-file-name">{isDir ? <IconFolder /> : <IconFile />}<span className="rd-file-text"><span className="rd-file-label">{entry.name}</span><span className="rd-file-sub">{[mtime, isDir ? '폴더' : size].filter(Boolean).join(' · ')}</span></span></span>
          <span className="meta rd-col-mtime">{mtime}</span>
          <span className="meta rd-col-size">{size}</span>
          <Button iconOnly variant="ghost" size="sm" className="rd-row-more" aria-label={`${entry.name} 메뉴`} aria-haspopup="menu" onClick={(event) => onOpenRowMenu(event, entry)}><IconMore /></Button>
        </li>;
      })}
      {displayed.length === 0 && <li className="rd-empty-state">{files.length === 0 ? '빈 폴더입니다. 파일을 끌어다 놓으면 업로드됩니다.' : '필터와 일치하는 항목이 없습니다.'}</li>}
    </ul>
    <div className="rd-file-status" role="status">{selCount > 0
      ? <><span className="rd-status-text">{summary.count}개 선택{summary.files > 0 ? ` · ${formatSize(summary.bytes)}` : ''}</span><span className="rd-status-actions"><Button aria-label="다운로드" title="다운로드" iconOnly size="sm" disabled={sftpBusy || summary.files === 0} onClick={onDownloadSelection}><Icon name="download" /></Button>{dual && <Button size="sm" disabled={sftpBusy} onClick={onMoveSelection}>다른 창으로</Button>}<Button aria-label="삭제" title="삭제" iconOnly variant="danger" size="sm" disabled={sftpBusy} onClick={onDeleteSelection}><Icon name="trash" /></Button><Button size="sm" onClick={() => onSetSelection(clearSelection())}>해제</Button></span></>
      : <><span className="rd-status-text">{listingSummary(files)}{displayed.length !== files.length ? ` · 표시 ${displayed.length} / 전체 ${files.length}` : ''}</span><span className={`rd-status-busy${sftpBusy ? ' is-busy' : ''}`}>{sftpBusy ? sftpStatus.startsWith('업로드') ? sftpStatus : '작업 중…' : ''}</span></>}</div>
  </>;
}
