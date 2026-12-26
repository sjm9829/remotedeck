// Inter-pane agent relationship modal: configure pane aliases/roles, directed
// read/send/bidirectional edges, pause kill-switch, scoped env injection, and
// manual Send-to-Pane delivery.

import { useEffect, useState } from 'react';
import type { PaneLinkGroupSnapshot, PaneLinkPermission } from '@remotedeck/types';
import { Dialog } from './Dialog.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';
import { IconClose } from './icons.js';
import { defaultPaneAlias, edgePermissionBetween, type PaneLinkSlot } from './pane-link-ui.js';

export interface PaneLinkModalProps {
  open: boolean;
  slots: readonly PaneLinkSlot[];
  snapshot: PaneLinkGroupSnapshot | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onTogglePause: (paused: boolean) => void;
  onSaveMember: (sessionId: string, alias: string, role: string) => Promise<void>;
  onSetEdge: (fromSessionId: string, toSessionId: string, permission: PaneLinkPermission | null) => Promise<void>;
  onInjectEnv: (paneId: string, sessionId: string) => Promise<void>;
  onCopyMcp?: (sessionId: string) => Promise<void>;
  onSendPty: (fromSessionId: string, toSessionId: string, text: string, submit: boolean) => Promise<void>;
  onPullOutput: (sessionId: string) => Promise<string>;
  onClose: () => void;
}

const PERM_LABELS: Record<PaneLinkPermission, string> = {
  read: '읽기 (read)',
  send: '보내기 (send)',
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
  onSaveMember,
  onSetEdge,
  onInjectEnv,
  onCopyMcp,
  onSendPty,
  onPullOutput,
  onClose,
}: PaneLinkModalProps) {
  const [drafts, setDrafts] = useState<Record<string, { alias: string; role: string }>>({});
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

  useEffect(() => {
    if (!open) return;
    const nextDrafts: Record<string, { alias: string; role: string }> = {};
    slots.forEach((slot, idx) => {
      const m = members.find((item) => item.sessionId === slot.sessionId);
      nextDrafts[slot.sessionId] = {
        alias: m?.alias ?? defaultPaneAlias(slot.paneId, idx),
        role: m?.role ?? '',
      };
    });
    setDrafts(nextDrafts);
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

  // Poll for live agent status & message updates while the modal is open.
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

  return <Dialog light label="패인 관계 설정" onCancel={onClose}>
    <div className="rd-link-head">
      <h2 className="rd-preset-title">패인 관계 설정</h2>
      <div className="rd-link-head-actions">
        <Button size="sm" variant={paused ? 'primary' : 'ghost'} disabled={loading || busy} onClick={() => onTogglePause(!paused)}>
          {paused ? '일시정지됨 · 재개' : '통신 일시정지'}
        </Button>
        <Button size="sm" variant="ghost" disabled={loading || busy} onClick={onRefresh}>새로고침</Button>
        <Button iconOnly size="sm" variant="ghost" aria-label="닫기" title="닫기 (Esc)" onClick={onClose}><IconClose size={14} /></Button>
      </div>
    </div>
    {error && <p className="rd-preset-error" role="alert">{error}</p>}

    <section className="rd-link-section">
      <h3 className="rd-link-subtitle">패인 역할 및 환경 주입</h3>
      {slots.length < 2 && <p className="rd-preset-empty">2개 이상의 터미널 패인이 연결되면 패인 간 관계를 설정할 수 있습니다.</p>}
      <ul className="rd-preset-list" aria-label="연결된 터미널 패인">
        {slots.map((slot, idx) => {
          const member = members.find((m) => m.sessionId === slot.sessionId);
          const draft = drafts[slot.sessionId] ?? { alias: member?.alias ?? defaultPaneAlias(slot.paneId, idx), role: member?.role ?? '' };
          return <li key={slot.sessionId} className="rd-link-member">
            <span className="rd-link-member-host">{slot.hostName}</span>
            <input
              type="text"
              className="rd-link-input-alias"
              aria-label={`${slot.hostName} 별칭`}
              placeholder="별칭 (예: lead)"
              value={draft.alias}
              onChange={(e) => setDrafts((cur) => ({ ...cur, [slot.sessionId]: { ...draft, alias: e.target.value } }))}
            />
            <input
              type="text"
              className="rd-link-input-role"
              aria-label={`${slot.hostName} 역할`}
              placeholder="역할 (선택)"
              value={draft.role}
              onChange={(e) => setDrafts((cur) => ({ ...cur, [slot.sessionId]: { ...draft, role: e.target.value } }))}
            />
            {member && <span className="rd-link-status" data-status={member.status}>{STATUS_LABELS[member.status] ?? member.status}</span>}
            <Button size="sm" disabled={busy} onClick={() => { void runBusy(() => onSaveMember(slot.sessionId, draft.alias, draft.role)); }}>저장</Button>
            <Button size="sm" variant="ghost" disabled={busy || !member} title="이 패인에 스코프 링크 토큰 환경 변수를 주입합니다" onClick={() => { void runBusy(() => onInjectEnv(slot.paneId, slot.sessionId)); }}>환경 주입</Button>
            {onCopyMcp && <Button size="sm" variant="ghost" disabled={busy || !member} title="Claude Code·Codex·Gemini CLI용 MCP 서버 설정 JSON을 복사합니다" onClick={() => { void runBusy(() => onCopyMcp(slot.sessionId)); }}>MCP 복사</Button>}
          </li>;
        })}
      </ul>
    </section>

    {members.length >= 2 && <>
      <section className="rd-link-section">
        <h3 className="rd-link-subtitle">연결 권한 (A → B)</h3>
        <div className="rd-link-edge-form">
          <select aria-label="보내는 패인" value={edgeFrom} onChange={(e) => setEdgeFrom(e.target.value)}>
            {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
          </select>
          <span aria-hidden="true">→</span>
          <select aria-label="받는 패인" value={edgeTo} onChange={(e) => setEdgeTo(e.target.value)}>
            {members.map((m) => <option key={m.sessionId} value={m.sessionId}>{m.alias}</option>)}
          </select>
          <select aria-label="권한" value={edgePerm} onChange={(e) => setEdgePerm(e.target.value as PaneLinkPermission | '')}>
            <option value="">연결 안 함</option>
            <option value="read">읽기 (read)</option>
            <option value="send">보내기 (send)</option>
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
      </section>

      <section className="rd-link-section">
        <h3 className="rd-link-subtitle">다른 패인으로 바로 보내기</h3>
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
          <Button size="sm" variant="primary" disabled={busy || paused || !sendTo || sendText.trim() === ''} onClick={() => {
            void runBusy(async () => {
              await onSendPty(sendFrom || sendTo, sendTo, sendText, sendSubmit);
              setSendText('');
            });
          }}>전송</Button>
        </div>
      </section>
    </>}

    {(snapshot?.recentMessages.length ?? 0) > 0 && <section className="rd-link-section">
      <h3 className="rd-link-subtitle">최근 전달 기록</h3>
      <ul className="rd-link-log" aria-label="최근 전달 기록">
        {snapshot!.recentMessages.slice(-8).reverse().map((msg) => <li key={msg.id} className="rd-link-log-item">
          <span className="rd-link-log-route">{msg.fromAlias} → {msg.toAlias} ({msg.kind})</span>
          <span className="rd-link-log-body">{msg.body}</span>
        </li>)}
      </ul>
    </section>}
  </Dialog>;
}
