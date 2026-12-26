// Layout preset modal: apply built-in or saved layouts, save the current pane
// tree under a name, and delete saved presets. All validation and storage logic
// lives in layout-presets.ts / pane-tree.ts; this component only renders it.

import { useState } from 'react';
import type { Host } from '@remotedeck/types';
import { collectLeaves, countPanes, type LayoutPreset, type PaneNode } from './pane-tree.js';
import type { SavedLayoutPreset } from './layout-presets.js';
import { Dialog } from './Dialog.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { IconClose } from './icons.js';

export interface LayoutPresetModalProps {
  open: boolean;
  currentTree: PaneNode;
  hosts: readonly Host[];
  presets: readonly SavedLayoutPreset[];
  onApplyBuiltIn: (preset: LayoutPreset) => void;
  onApplySaved: (preset: SavedLayoutPreset) => void;
  /** Returns an error message, or null when the preset was saved. */
  onSaveCurrent: (name: string) => string | null;
  onDeleteSaved: (id: string) => void;
  onClose: () => void;
}

const BUILT_INS: readonly { preset: LayoutPreset; label: string }[] = [
  { preset: 'single', label: '단일 (1)' },
  { preset: 'columns2', label: '좌우 2분할' },
  { preset: 'grid2x2', label: '2×2 그리드' },
];

/** Host names used by the tree's leaves, first-seen order, deduped; unknown hosts are skipped. */
function hostSummary(tree: PaneNode, hosts: readonly Host[]): string {
  const names: string[] = [];
  for (const leaf of collectLeaves(tree)) {
    const name = hosts.find((h) => h.id === leaf.hostId)?.name;
    if (name && !names.includes(name)) names.push(name);
  }
  return names.length ? names.join(', ') : '—';
}

export function LayoutPresetModal({ open, currentTree, hosts, presets, onApplyBuiltIn, onApplySaved, onSaveCurrent, onDeleteSaved, onClose }: LayoutPresetModalProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  if (!open) return null;
  const submitSave = () => {
    const result = onSaveCurrent(name);
    if (result !== null) { setError(result); return; }
    setName('');
    setError('');
  };
  return <Dialog light small label="레이아웃 프리셋" onCancel={onClose}>
    <div className="rd-link-head">
      <h2 className="rd-preset-title">레이아웃 프리셋</h2>
      <Button iconOnly size="sm" variant="ghost" aria-label="닫기" title="닫기 (Esc)" onClick={onClose}><IconClose size={14} /></Button>
    </div>
    <div className="rd-preset-builtins" role="group" aria-label="기본 프리셋">
      {BUILT_INS.map(({ preset, label }) => <Button key={preset} size="sm" onClick={() => onApplyBuiltIn(preset)}>{label}</Button>)}
    </div>
    <form className="rd-preset-save" onSubmit={(event) => { event.preventDefault(); submitSave(); }}>
      <span className="rd-preset-current">현재 {countPanes(currentTree)}패인</span>
      <input type="text" aria-label="프리셋 이름" placeholder="예: API + DB + 로그" autoComplete="off" spellCheck={false} value={name} onChange={(event) => { setName(event.target.value); setError(''); }} />
      <Button size="sm" variant="primary" type="submit">현재 구성 저장</Button>
      {error && <p className="rd-preset-error" role="alert">{error}</p>}
    </form>
    {presets.length === 0
      ? <p className="rd-preset-empty">저장된 프리셋이 없습니다. 자주 쓰는 구성을 저장해 두세요.</p>
      : <ul className="rd-preset-list" aria-label="저장된 레이아웃 프리셋">
        {presets.map((preset) => <li key={preset.id} className="rd-preset-item">
          <span className="rd-preset-item-info">
            <span className="rd-preset-name">{preset.name}</span>
            <span className="rd-preset-meta">{countPanes(preset.tree)}패인 · {hostSummary(preset.tree, hosts)}</span>
          </span>
          <span className="rd-preset-actions">
            <Button size="sm" onClick={() => onApplySaved(preset)}>적용</Button>
            <Button iconOnly variant="ghost" size="sm" aria-label={`${preset.name} 삭제`} title="삭제" onClick={() => onDeleteSaved(preset.id)}><IconClose size={14} /></Button>
          </span>
        </li>)}
      </ul>}
  </Dialog>;
}
