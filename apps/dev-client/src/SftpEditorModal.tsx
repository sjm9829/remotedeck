import { useEffect, useState, type KeyboardEvent } from 'react';
import { Dialog } from './Dialog.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export interface SftpEditorModalProps {
  filePath: string;
  fileName: string;
  initialContent: string;
  loading: boolean;
  saving: boolean;
  error: string;
  onSave: (content: string) => Promise<void>;
  onClose: () => void;
}

/** Inline text editor for one remote file, opened from the SFTP context menu. */
export function SftpEditorModal({ filePath, fileName, initialContent, loading, saving, error, onSave, onClose }: SftpEditorModalProps) {
  const [content, setContent] = useState(initialContent);
  const [wrap, setWrap] = useState(true);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = content !== initialContent;
  // A newly loaded or reloaded file (initialContent updated) never has unsaved edits.
  useEffect(() => { setContent(initialContent); setConfirmDiscard(false); }, [initialContent]);
  const requestClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (dirty && !loading && !saving) void onSave(content);
      return;
    }
    if (event.key === 'Escape' && confirmDiscard) { event.preventDefault(); setConfirmDiscard(false); }
  };
  const bytes = new TextEncoder().encode(content).length;
  const lines = content.split('\n').length;
  return <Dialog label={fileName} onCancel={requestClose}>
    <div className="rd-editor" onKeyDown={onKeyDown}>
      <div className="rd-editor-meta">
        <code className="rd-editor-path" title={filePath}>{filePath}</code>
        {dirty && <span className="rd-editor-dirty" aria-label="저장되지 않은 변경사항">수정됨</span>}
        <span className="rd-editor-summary">{lines.toLocaleString()}줄 · {bytes.toLocaleString()}B</span>
        <button type="button" className="rd-editor-wrap" aria-pressed={wrap} title="긴 줄을 접거나 가로 스크롤로 보기" onClick={() => setWrap((current) => !current)}>줄 바꿈</button>
      </div>
      {error && <p className="rd-inline-error" role="alert">{error}</p>}
      {confirmDiscard && <div className="rd-editor-dirty-confirm" role="alert">
        <span>저장하지 않은 변경사항이 있습니다.</span>
        <span className="rd-editor-dirty-confirm-actions">
          <Button size="sm" variant="danger" disabled={loading || saving} onClick={onClose}>버리고 닫기</Button>
          <Button size="sm" onClick={() => setConfirmDiscard(false)}>계속 편집</Button>
        </span>
      </div>}
      <textarea className="rd-editor-textarea" aria-label="파일 내용 편집" spellCheck={false} wrap={wrap ? 'soft' : 'off'} value={content} onChange={(event) => { setContent(event.target.value); if (event.target.value !== initialContent) setConfirmDiscard(false); }} disabled={loading || saving} placeholder={loading ? '파일을 불러오는 중…' : undefined} />
      <div className="rd-modal-actions">
        <Button iconOnly aria-label="닫기" title="닫기" onClick={requestClose}><Icon name="close" /></Button>
        <Button variant="primary" disabled={loading || saving || !dirty} onClick={() => void onSave(content)}>저장 (Ctrl+S)</Button>
      </div>
    </div>
  </Dialog>;
}
