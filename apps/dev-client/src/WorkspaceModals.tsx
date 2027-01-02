import type { MutableRefObject } from 'react';
import type { PaneSide } from './dual-pane.js';
import type { SftpEntry } from './sftp-list.js';
import { contextMenuItems, type ContextActionId } from './sftp-context-menu.js';
import { Dialog } from './Dialog.js';
import { SftpEditorModal } from './SftpEditorModal.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';
import { SnippetPalette } from './SnippetPalette.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';

export type WorkspacePromptState = { mode: 'mkdir'; side: PaneSide } | { mode: 'rename'; from: string; side: PaneSide } | null;
export type WorkspaceConfirmState = { kind: 'file' | 'dir'; name: string; side: PaneSide } | null;
export type WorkspaceContextMenuState = { side: PaneSide; name: string; x: number; y: number } | null;
export type WorkspaceBulkDeleteState = { side: PaneSide; items: { name: string; kind: 'file' | 'dir' }[] } | null;
export type WorkspaceEditorState = { side: PaneSide; dir: string; name: string; fullPath: string; content: string; loading: boolean; saving: boolean; error: string } | null;

export interface WorkspaceModalsProps {
  textView: string | null;
  textViewRef: MutableRefObject<HTMLTextAreaElement | null>;
  onCloseTextView: () => void;
  onCopyTextView: () => void;
  prompt: WorkspacePromptState;
  promptValue: string;
  onPromptValueChange: (value: string) => void;
  onCancelPrompt: () => void;
  onRunPrompt: () => void;
  confirm: WorkspaceConfirmState;
  onCancelConfirm: () => void;
  onConfirmDelete: () => void;
  overwriteName: string | null;
  onCancelOverwrite: () => void;
  onConfirmOverwrite: () => void;
  contextMenu: WorkspaceContextMenuState;
  dual: boolean;
  entryOf: (side: PaneSide, name: string) => SftpEntry | undefined;
  selectionCountOf: (side: PaneSide) => number;
  onRunContextAction: (action: ContextActionId) => void;
  bulkDelete: WorkspaceBulkDeleteState;
  onCancelBulkDelete: () => void;
  onConfirmBulkDelete: () => void;
  snippetOpen: boolean;
  onRunSnippet: (data: string, name: string) => void;
  onCloseSnippet: () => void;
  toast: string;
  editor: WorkspaceEditorState;
  onSaveEditor: (content: string) => Promise<void>;
  onCloseEditor: () => void;
  batchConflicts: string[] | null;
  onCancelBatchConflicts: () => void;
  onConfirmBatchConflicts: () => void;
}

/** All modal dialogs, context menu, snippet palette, editor, and toast overlays for one workspace tab. */
export function WorkspaceModals(props: WorkspaceModalsProps) {
  const {
    textView, textViewRef, onCloseTextView, onCopyTextView,
    prompt, promptValue, onPromptValueChange, onCancelPrompt, onRunPrompt,
    confirm, onCancelConfirm, onConfirmDelete,
    overwriteName, onCancelOverwrite, onConfirmOverwrite,
    contextMenu, dual, entryOf, selectionCountOf, onRunContextAction,
    bulkDelete, onCancelBulkDelete, onConfirmBulkDelete,
    snippetOpen, onRunSnippet, onCloseSnippet,
    toast, editor, onSaveEditor, onCloseEditor,
    batchConflicts, onCancelBatchConflicts, onConfirmBatchConflicts,
  } = props;

  return <>
    {textView !== null && <Dialog label="터미널 내용 복사" onCancel={onCloseTextView}><div className="rd-textview"><p className="rd-textview-hint">복사할 부분을 선택한 뒤 ‘복사’를 누르세요. 선택하지 않으면 전체를 복사합니다.</p><textarea ref={textViewRef} className="rd-textview-text" readOnly spellCheck={false} wrap="off" value={textView} aria-label="터미널 내용" /><div className="rd-modal-actions"><Button iconOnly aria-label="닫기" title="닫기" onClick={onCloseTextView}><Icon name="close" /></Button><Button iconOnly aria-label="복사" title="복사" variant="primary" onClick={onCopyTextView}><Icon name="copy" /></Button></div></div></Dialog>}
    {prompt && <Dialog light small label={prompt.mode === 'mkdir' ? '새 폴더 이름' : '이름 변경'} onCancel={onCancelPrompt}><label>{prompt.mode === 'mkdir' ? '새 폴더 이름' : '새 이름'}<input value={promptValue} onChange={(event) => onPromptValueChange(event.target.value)} /></label><div className="rd-modal-actions"><Button onClick={onCancelPrompt}>취소</Button><Button variant="primary" disabled={!promptValue.trim()} onClick={onRunPrompt}>확인</Button></div></Dialog>}
    {confirm && <Dialog light small label="삭제 확인" onCancel={onCancelConfirm}><p><strong>{confirm.name}</strong>을(를) 삭제할까요? {confirm.kind === 'dir' && '빈 폴더만 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><Button onClick={onCancelConfirm}>취소</Button><Button variant="danger" onClick={onConfirmDelete}>삭제</Button></div></Dialog>}
    {overwriteName && <Dialog light small label="덮어쓰기 확인" onCancel={onCancelOverwrite}><p><strong>{overwriteName}</strong> 파일을 덮어쓸까요?</p><div className="rd-modal-actions"><Button onClick={onCancelOverwrite}>취소</Button><Button variant="danger" onClick={onConfirmOverwrite}>덮어쓰기</Button></div></Dialog>}
    {contextMenu && (() => {
      const target = entryOf(contextMenu.side, contextMenu.name);
      if (!target) return null;
      const items = contextMenuItems({ entry: { name: target.name, type: target.type }, selectionCount: Math.max(1, selectionCountOf(contextMenu.side)), dual });
      return <div className="rd-context-menu" role="menu" style={{ left: Math.max(8, Math.min(contextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 184)), top: Math.max(8, Math.min(contextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 8 - items.length * 32)) }}>{items.map((item) => <button role="menuitem" key={item.id} className={item.danger ? 'danger' : ''} onClick={() => onRunContextAction(item.id)}>{item.label}</button>)}</div>;
    })()}
    {bulkDelete && <Dialog light small label="삭제 확인" onCancel={onCancelBulkDelete}><p><strong>{bulkDelete.items.length}개</strong> 항목을 삭제할까요? {bulkDelete.items.some((item) => item.kind === 'dir') && '빈 폴더는 비어 있어야 삭제할 수 있습니다.'}</p><div className="rd-modal-actions"><Button onClick={onCancelBulkDelete}>취소</Button><Button variant="danger" onClick={onConfirmBulkDelete}>삭제</Button></div></Dialog>}
    {snippetOpen && <SnippetPalette onRun={onRunSnippet} onClose={onCloseSnippet} />}
    {toast && <div className="rd-toast" role="status" aria-live="polite">{toast}</div>}
    {editor && <SftpEditorModal filePath={editor.fullPath} fileName={editor.name} initialContent={editor.content} loading={editor.loading} saving={editor.saving} error={editor.error} onSave={onSaveEditor} onClose={onCloseEditor} />}
    {batchConflicts && <Dialog light small label="덮어쓰기 확인" onCancel={onCancelBatchConflicts}><p>이미 존재하는 파일 <strong>{batchConflicts.length}개</strong>를 덮어쓸까요?</p><ul className="rd-conflict-list">{batchConflicts.map((name) => <li key={name}>{name}</li>)}</ul><div className="rd-modal-actions"><Button onClick={onCancelBatchConflicts}>그만두기</Button><Button variant="danger" onClick={onConfirmBatchConflicts}>덮어쓰기</Button></div></Dialog>}
  </>;
}
