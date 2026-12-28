// Host LED status shared by the sidebar host rows, the welcome cards and the
// Quick Connect palette (DOM-free). One rule, one wording, everywhere.

import type { Host } from '@remotedeck/types';
import type { TabLiveStatus } from './host-order.js';

export type HostLedStatus = TabLiveStatus | 'reachable' | 'unreachable';

export interface HostReachability {
  alive: boolean;
  code: string;
}

/**
 * Which LED a host shows: an open tab's live status wins, otherwise the
 * KEX-only reachability probe (reachable / unreachable), otherwise idle.
 */
export function hostLedStatus(live: TabLiveStatus | undefined, reach: HostReachability | undefined): HostLedStatus {
  if (live && live !== 'idle') return live;
  if (reach) return reach.alive ? 'reachable' : 'unreachable';
  return 'idle';
}

/** Host key trust is SSH-only: VNC/RDP hosts never verify an SSH host key. */
export function needsHostKeyWarning(host: Pick<Host, 'protocol' | 'hostKeyTrusted'>): boolean {
  return host.protocol === 'ssh' && !host.hostKeyTrusted;
}

/** The human label for a LED status; `reach.code` names why a probe failed. */
export function hostLedLabel(status: HostLedStatus, reach?: HostReachability): string {
  if (status === 'connected') return '연결됨';
  if (status === 'connecting') return '연결 중';
  if (status === 'error') return '연결 오류';
  if (status === 'reachable') return '서버 도달 가능 (세션 없음)';
  if (status === 'unreachable') return `서버 도달 불가${reach && reach.code !== 'ok' && reach.code !== 'error' ? ` · ${reach.code}` : ''}`;
  return '연결 안 됨';
}
