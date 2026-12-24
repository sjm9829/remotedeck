// Welcome-screen section listing server sessions that can be resumed (detached or
// writer-free shells) or closed from the server.

import type { Host } from '@remotedeck/types';
import { relativeTimeKo, type ResumableSession } from './session-history.js';
import { Button } from './vendor/jmlab-ui/react/Button.js';

export function ResumeSessions({ items, now, busyId = null, onResume, onClose }: {
  items: ResumableSession<Host>[];
  now: number;
  busyId?: string | null;
  onResume: (item: ResumableSession<Host>) => void;
  onClose: (item: ResumableSession<Host>) => void;
}) {
  if (items.length === 0) return null;
  return <section className="rd-resume" aria-label="이어서 열 수 있는 세션">
    <h2>이어서 열 수 있는 세션</h2>
    <p className="rd-resume-note">연결이 끊긴 셸이 서버에 남아 있습니다. 이어서 열면 이전 화면부터 다시 보여 줍니다.</p>
    <ul>
      {items.map(({ session, host }) => {
        const detached = session.state === 'detached';
        return <li className="rd-resume-row" key={session.id}>
          <span className={`rd-host-led rd-host-led--${detached ? 'connecting' : 'connected'}`} aria-hidden="true" />
          <span className="rd-resume-copy"><strong>{host.name}</strong><small>{host.username}@{host.hostname}:{host.port}</small></span>
          <span className="rd-resume-when">{detached ? '끊김' : '열린 화면 없음'} · {relativeTimeKo(Date.parse(session.updatedAt), now)}</span>
          <Button variant="primary" size="sm" aria-label={`${host.name} 세션 이어서 열기`} disabled={busyId === session.id} onClick={() => onResume({ session, host })}>이어서 열기</Button>
          <Button size="sm" aria-label={`${host.name} 세션 종료`} disabled={busyId === session.id} onClick={() => onClose({ session, host })}>종료</Button>
        </li>;
      })}
    </ul>
  </section>;
}
