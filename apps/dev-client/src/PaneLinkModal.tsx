// Simplified inter-pane agent relationship modal: one-click presets (hub/mesh/clear),
// screen position badges, inline alias editing, and collapsible advanced controls.

import { useEffect, useState } from 'react';
import type { PaneLinkGroupSnapshot, PaneLinkPermission } from '@remotedeck/types';
import { Dialog } from './Dialog.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { IconClose } from './icons.js';
import { defaultPaneAlias, detectQuickLinkMode, edgePermissionBetween, type PaneLinkSlot } from './pane-link-ui.js';
import {Icon} from './vendor/jmlab-ui/react/Icon.tsx';

export interface PaneLinkModalProps {
  open: boolean;
  slots: readonly PaneLinkSlot[];
  snapshot: PaneLinkGroupSnapshot | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onTogglePause: (paused: boolean) => void;
  onQuickLink: (mode: 'hub' | 'mesh' | 'clear') => Promise<void>;
  onSaveMember: (sessionId: string, alias: string, role: string) => Promise<void>;
  onSetEdge: (fromSessionId: string, toSessionId: string, permission: PaneLinkPermission | null) => Promise<void>;
  onInjectEnv: (paneId: string, sessionId: string) => Promise<void>;
  onCopyMcp?: (sessionId: string) => Promise<void>;
  onSendPty: (fromSessionId: string, toSessionId: string, text: string, submit: boolean) => Promise<void>;
  onPullOutput: (sessionId: string) => Promise<string>;
  onClose: () => void;
}

const PERM_LABELS: Record<PaneLinkPermission, string> = {
  read: '읽기',
  send: '보내기',
  bidirectional: '양방향',
};

const STATUS_LABELS: Record<string, string> = {
  active: '실행 중',
  idle: '유휴',
  waiting: '대기',
  done: '완료',
};

export function PaneLinkModal({
  open,
  slots,
  snapshot,
  loading,
  error,
  onRefresh,
  onTogglePause,
  onQuickLink,
  onSaveMember,
  onSetEdge,
  onInjectEnv,
  onCopyMcp,
  onSendPty,
  onPullOutput,
  onClose,
}: PaneLinkModalProps) {
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [edgeFrom, setEdgeFrom] = useState('');
  const [edgeTo, setEdgeTo] = useState('');
  const [edgePerm, setEdgePerm] = useState<PaneLinkPermission | ''>('bidirectional');
  const [sendFrom, setSendFrom] = useState('');
  const [sendTo, setSendTo] = useState('');
  const [sendText, setSendText] = useState('');
  const [sendSubmit, setSendSubmit] = useState(true);
  const [busy, setBusy] = useState(false);

  const members = snapshot?.members ?? [];
  const edges = snapshot?.edges ?? [];
  const paused = snapshot?.paused ?? false;
  const activeMode = detectQuickLinkMode(slots.map((s) => s.sessionId), edges);

  useEffect(() => {
    if (!open) return;
    const nextAliases: Record<string, string> = {};
    slots.forEach((slot, idx) => {
      const m = members.find((item) => item.sessionId === slot.sessionId);
      nextAliases[slot.sessionId] = m?.alias ?? defaultPaneAlias(slot.paneId, idx);
    });
    setAliases(nextAliases);
    if (members.length >= 2) {
      setEdgeFrom((cur) => (members.some((m) => m.sessionId === cur) ? cur : members[0].sessionId));
      setEdgeTo((cur) => (members.some((m) => m.sessionId === cur) ? cur : members[1].sessionId));
      setSendFrom((cur) => (members.some((m) => m.sessionId === cur) ? cur : members[0].sessionId));
      setSendTo((cur) => (members.some((m) => m.sessionId === cur) ? cur : members[1].sessionId));
    }
  }, [open, slots, snapshot]);

  useEffect(() => {
    if (!edgeFrom || !edgeTo || edgeFrom === edgeTo) return;
    const existing = edgePermissionBetween(edges, edgeFrom, edgeTo);
    setEdgePerm(existing || 'bidirectional');
  }, [edgeFrom, edgeTo, edges]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => { onRefresh(); }, 4_000);
    return () => window.clearInterval(timer);
  }, [open, onRefresh]);

  if (!open) return null;

  const aliasOf = (sessionId: string) => members.find((m) => m.sessionId === sessionId)?.alias ?? sessionId.slice(0, 8);

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  const commitAlias = (slot: PaneLinkSlot, idx: number) => {
    const member = members.find((m) => m.sessionId === slot.sessionId);
    const next = (aliases[slot.sessionId] ?? defaultPaneAlias(slot.paneId, idx)).trim();
    if (!next || next === member?.alias) return;
    void runBusy(() => onSaveMember(slot.sessionId, next, member?.role ?? ''));
  };

  return <Dialog light label="패인 관계 설정" onCancel={onClose}>
    <div className="rd-link-head">
      <h2 className="rd-preset-title">패인 관계 설정</h2>
      <div className="rd-link-head-actions">
        <Button size="sm" variant="ghost" disabled={loading || busy} onClick={() => onTogglePause(!paused)}>
          {paused ? '일시정지됨 · 재개' : '일시정지'}
        </Button>
        <Button iconOnly size="sm" variant="ghost" aria-label="닫기" title="닫기 (Esc)" onClick={onClose}><IconClose size={14} /></Button>
      </div>
    </div>
    {error && <p className="rd-preset-error" role="alert">{error}</p>}

    {slots.length >= 2 && <div className="rd-link-quick" role="group" aria-label="빠른 연결">
      <Button size="sm" variant={activeMode === 'hub' ? 'primary' : undefined} aria-pressed={activeMode === 'hub'} disabled={busy || loading} title="1번 패인(lead)과 나머지 패인 전체를 양방향 연결하고 환경 변수를 일괄 주입합니다" onClick={() => { void runBusy(() => onQuickLink('hub')); }}>리드 중심 연결</Button>
      <Button size="sm" variant={activeMode === 'mesh' ? 'primary' : undefined} aria-pressed={activeMode === 'mesh'} disabled={busy || loading} title="열린 모든 패인을 서로 양방향 연결하고 환경 변수를 일괄 주입합니다" onClick={() => { void runBusy(() => onQuickLink('mesh')); }}>전체 상호 연결</Button>
      {edges.length > 0 && <Button size="sm" variant="ghost" disabled={busy || loading} onClick={() => { void runBusy(() => onQuickLink('clear')); }}>모두 해제</Button>}
    </div>}

    <p className="rd-link-summary">
      {slots.length < 2
        ? '2개 이상의 터미널 패인이 열려 있으면 원클릭으로 패인 간 통신을 연결할 수 있습니다.'
        : edges.length === 0
          ? '위 버튼 하나만 누르면 패인 연결과 환경 변수 주입이 한 번에 완료됩니다.'
          : `연결 ${edges.length}건 · ${edges.map((e) => `${aliasOf(e.fromSessionId)} ${e.permission === 'bidirectional' ? '↔' : '→'} ${aliasOf(e.toSessionId)}`).join(', ')}`}
    </p>

    <ul className="rd-preset-list" aria-label="연결된 터미널 패인">
      {slots.map((slot, idx) => {
        const member = members.find((m) => m.sessionId === slot.sessionId);
        const aliasValue = aliases[slot.sessionId] ?? member?.alias ?? defaultPaneAlias(slot.paneId, idx);
        return <li key={slot.sessionId} className="rd-link-member">
          {slot.positionLabel && <span className="rd-link-pos">{slot.positionLabel}</span>}
          <span className="rd-link-member-host" title={slot.hostName}>{slot.hostName}</span>
          <input
            type="text"
            className="rd-link-input-alias"
            aria-label={`${slot.positionLabel ?? ''} ${slot.hostName} 별칭`}
            placeholder="별칭"
            value={aliasValue}
            onChange={(e) => setAliases((cur) => ({ ...cur, [slot.sessionId]: e.target.value }))}
            onBlur={() => commitAlias(slot, idx)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitAlias(slot, idx); } }}
          />
          {member && <span className="rd-link-status" data-status={member.status}>{STATUS_LABELS[member.status] ?? member.status}</span>}
          <Button size="sm" variant="ghost" disabled={busy || !member} title="이 패인에만 링크 환경 변수 주입" onClick={() => { void runBusy(() => onInjectEnv(slot.paneId, slot.sessionId)); }}>주입</Button>
          {onCopyMcp && <Button size="sm" variant="ghost" disabled={busy || !member} title="에이전트용 MCP 설정 JSON 복사" onClick={() => { void runBusy(() => onCopyMcp(slot.sessionId)); }}>MCP</Button>}
        </li>;
      })}
    </ul>

    {members.length >= 2 && <details className="rd-link-details">
      <summary>세부 권한 설정 · 다른 패인으로 바로 보내기</summary>
      <div className="rd-link-details-body">
        <div className="rd-link-edge-form">
          <select aria-label="보내는 패인" value={edgeFrom} onChange={(e) => setEdgeFrom(e.target.value)}>
            {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
          </select>
          <span aria-hidden="true">→</span>
          <select aria-label="받는 패인" value={edgeTo} onChange={(e) => setEdgeTo(e.target.value)}>
            {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
          </select>
          <select aria-label="권한" value={edgePerm} onChange={(e) => setEdgePerm(e.target.value as PaneLinkPermission | '')}>
            <option value="">해제</option>
            <option value="read">읽기</option>
            <option value="send">보내기</option>
            <option value="bidirectional">양방향</option>
          </select>
          <Button size="sm" variant="primary" disabled={busy || !edgeFrom || !edgeTo || edgeFrom === edgeTo} onClick={() => { void runBusy(() => onSetEdge(edgeFrom, edgeTo, edgePerm || null)); }}>적용</Button>
        </div>
        {edges.length > 0 && <ul className="rd-link-edge-list" aria-label="활성 연결 목록">
          {edges.map((edge) => <li key={`${edge.fromSessionId}->${edge.toSessionId}`} className="rd-link-edge-item">
            <span><strong>{aliasOf(edge.fromSessionId)}</strong> → <strong>{aliasOf(edge.toSessionId)}</strong> · {PERM_LABELS[edge.permission]}</span>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void runBusy(() => onSetEdge(edge.fromSessionId, edge.toSessionId, null)); }}>해제</Button>
          </li>)}
        </ul>}

        <div className="rd-link-send-block">
          <div className="rd-link-edge-form">
            <select aria-label="출처 패인" value={sendFrom} onChange={(e) => setSendFrom(e.target.value)}>
              {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
            </select>
            <span aria-hidden="true">→</span>
            <select aria-label="대상 패인" value={sendTo} onChange={(e) => setSendTo(e.target.value)}>
              {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
            </select>
            <Button size="sm" variant="ghost" disabled={busy || !sendFrom} onClick={() => {
              void runBusy(async () => {
                const tail = await onPullOutput(sendFrom);
                setSendText(tail);
              });
            }}>최근 출력 불러오기</Button>
          </div>
          <textarea
            className="rd-link-textarea"
            rows={3}
            aria-label="전달할 텍스트 또는 명령"
            placeholder="대상 패인 터미널로 보낼 명령이나 내용을 입력하세요"
            value={sendText}
            onChange={(e) => setSendText(e.target.value)}
          />
          <div className="rd-link-send-foot">
            <label className="rd-link-check"><input type="checkbox" checked={sendSubmit} onChange={(e) => setSendSubmit(e.target.checked)} /> Enter 실행</label>
            <Button aria-label="전송" title="전송" iconOnly size="sm" variant="primary" disabled={busy || paused || !sendTo || sendText.trim() === ''} onClick={() => {
              void runBusy(async () => {
                await onSendPty(sendFrom || sendTo, sendTo, sendText, sendSubmit);
                setSendText('');
              });
            }}><Icon name="send" /></Button>
          </div>
        </div>
      </div>
    </details>}

    {(snapshot?.recentMessages.length ?? 0) > 0 && <section className="rd-link-section">
      <h3 className="rd-link-subtitle">최근 전달 기록</h3>
      <ul className="rd-link-log" aria-label="최근 전달 기록">
        {snapshot!.recentMessages.slice(-6).reverse().map((msg) => <li key={msg.id} className="rd-link-log-item">
          <span className="rd-link-log-route">{msg.fromAlias} → {msg.toAlias} ({msg.kind})</span>
          <span className="rd-link-log-body">{msg.body}</span>
        </li>)}
      </ul>
    </section>}
  </Dialog>;
}
