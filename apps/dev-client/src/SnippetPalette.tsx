// Command snippet palette: search saved snippets, run or just type them, and manage the list (modal).
// All storage and validation lives in snippets.ts; this component only renders it.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { filterSnippets, formatSnippetInput, loadSnippets, normalizeSnippetDraft, saveSnippets, type CommandSnippet } from './snippets.js';
import { IconClose, IconEdit, IconPlus, IconSearch } from './icons.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';

export interface SnippetPaletteProps {
  onRun: (data: string, name: string) => void;
  onClose: () => void;
}

type SnippetForm = { id: string | null; name: string; command: string; tags: string; autoRun: boolean; error: string };

const EMPTY_FORM: SnippetForm = { id: null, name: '', command: '', tags: '', autoRun: false, error: '' };

function newSnippetId(now: number): string {
  const uuid = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
  return uuid ?? `snippet-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function SnippetPalette({ onRun, onClose }: SnippetPaletteProps) {
  const [items, setItems] = useState<CommandSnippet[]>(loadSnippets);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [form, setForm] = useState<SnippetForm | null>(null);
  const results = useMemo(() => filterSnippets(items, query), [items, query]);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus();
  }, []);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, listId]);
  const runSnippet = (snippet: CommandSnippet) => onRun(formatSnippetInput(snippet), snippet.name);
  const typeSnippet = (snippet: CommandSnippet) => onRun(formatSnippetInput({ command: snippet.command, autoRun: false }), snippet.name);
  const startCreate = () => setForm({ ...EMPTY_FORM });
  const startEdit = (snippet: CommandSnippet) => setForm({ id: snippet.id, name: snippet.name, command: snippet.command, tags: snippet.tags.join(', '), autoRun: snippet.autoRun, error: '' });
  const cancelForm = () => { setForm(null); inputRef.current?.focus(); };
  const submitForm = () => {
    if (!form) return;
    const draft = normalizeSnippetDraft({ name: form.name, command: form.command, tags: form.tags, autoRun: form.autoRun });
    if (!draft.ok) { setForm({ ...form, error: draft.reason }); return; }
    const now = Date.now();
    const next = form.id !== null
      ? items.map((snippet) => snippet.id === form.id ? { ...snippet, ...draft.value } : snippet)
      : [...items, { id: newSnippetId(now), ...draft.value, createdAt: now }];
    setItems(next);
    saveSnippets(next);
    setForm(null);
    inputRef.current?.focus();
  };
  const removeSnippet = (snippet: CommandSnippet) => {
    const next = items.filter((item) => item.id !== snippet.id);
    setItems(next);
    saveSnippets(next);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (form) setForm(null); else onClose();
      return;
    }
    // The form owns the keyboard while it is open: arrows and Enter belong to its fields.
    if (form) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length === 0) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + delta + results.length) % results.length);
    } else if (event.key === 'Enter') {
      // Enter that finishes a Hangul (IME) composition must not run a snippet.
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      const snippet = results[active] ?? results[0];
      if (!snippet) return;
      if (event.shiftKey) typeSnippet(snippet); else runSnippet(snippet);
    }
  };
  return <div className="rd-modal rd-quick" role="dialog" aria-modal="true" aria-label="명령어 스니펫" onKeyDown={onKeyDown} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="rd-quick-box rd-snippet-box">
      <div className="rd-quick-input-row">
        <span className="rd-quick-search-icon" aria-hidden="true"><IconSearch size={16} /></span>
        <input ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-opt-${active}` : undefined}
          aria-label="스니펫 검색" placeholder="이름 · 명령어 · 태그 검색"
          autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button className="rd-snippet-new" size="sm" onClick={startCreate}><IconPlus size={14} />새 스니펫</Button>
        <Button className="rd-quick-close" aria-label="스니펫 닫기" title="닫기 (Esc)" onClick={onClose}>
          <IconClose size={16} />
        </Button>
      </div>
      {form && <form className="rd-snippet-form" onSubmit={(event) => { event.preventDefault(); submitForm(); }}>
        <label>이름<input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value, error: '' })} /></label>
        <label>명령어<textarea rows={3} spellCheck={false} value={form.command} onChange={(event) => setForm({ ...form, command: event.target.value, error: '' })} /></label>
        <label>태그 (쉼표로 구분)<input value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value, error: '' })} /></label>
        <label className="rd-snippet-autorun"><input type="checkbox" checked={form.autoRun} onChange={(event) => setForm({ ...form, autoRun: event.target.checked })} />실행 시 바로 Enter 전송</label>
        {form.error && <p className="rd-snippet-error" role="alert">{form.error}</p>}
        <div className="rd-snippet-form-actions">
          <Button size="sm" onClick={cancelForm}>취소</Button>
          <Button size="sm" variant="primary" type="submit">저장</Button>
        </div>
      </form>}
      <ul id={listId} className="rd-quick-list" role="listbox" aria-label="명령어 스니펫">
        {results.map((snippet, index) => <li key={snippet.id} id={`${listId}-opt-${index}`} role="option" aria-selected={index === active}
          className="rd-quick-row rd-snippet-row" data-active={index === active}
          onMouseEnter={() => setActive(index)} onClick={() => runSnippet(snippet)}>
          <span className="rd-snippet-top">
            <span className="rd-snippet-name">{snippet.name}</span>
            {snippet.tags.map((tag) => <span key={tag} className="rd-chip">{tag}</span>)}
            <span className={`rd-snippet-mode${snippet.autoRun ? ' rd-snippet-mode--autorun' : ''}`}>{snippet.autoRun ? '자동 실행' : '입력만'}</span>
            <span className="rd-snippet-actions">
              <Button iconOnly variant="ghost" size="sm" aria-label={`${snippet.name} 편집`} title="편집" onClick={(event) => { event.stopPropagation(); startEdit(snippet); }}><IconEdit size={14} /></Button>
              <Button iconOnly variant="ghost" size="sm" aria-label={`${snippet.name} 삭제`} title="삭제" onClick={(event) => { event.stopPropagation(); removeSnippet(snippet); }}><IconClose size={14} /></Button>
            </span>
          </span>
          <code className="rd-snippet-cmd">{snippet.command}</code>
        </li>)}
        {results.length === 0 && <li className="rd-quick-empty">{items.length === 0 ? '스니펫이 없습니다' : '일치하는 스니펫이 없습니다'}</li>}
      </ul>
      <div className="rd-quick-hint">↑↓ 이동 · Enter 실행 · Shift+Enter 입력만 · Esc 닫기</div>
    </div>
  </div>;
}
