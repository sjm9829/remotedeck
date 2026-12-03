// Host modal draft model, including the remote-desktop fields (protocol +
// options). Pure so tests cover the protocol switch and request-body pieces
// without a DOM.

import type { DesktopOptions, Host, HostProtocol } from '@remotedeck/types';
import { folderOf, visibleTags } from './host-folders.js';

export type HostDraft = {
  name: string;
  hostname: string;
  port: string;
  username: string;
  credentialId: string;
  tags: string;
  folder: string;
  protocol: HostProtocol;
  domain: string;
  security: 'any' | 'nla' | 'tls' | 'rdp';
  ignoreCert: boolean;
  clipboard: boolean;
};

export const PROTOCOL_DEFAULT_PORTS: Record<HostProtocol, number> = { ssh: 22, rdp: 3389, vnc: 5900 };

export function hostDraft(host: Host | null): HostDraft {
  if (!host) {
    return { name: '', hostname: '', port: String(PROTOCOL_DEFAULT_PORTS.ssh), username: '', credentialId: '', tags: '', folder: '', protocol: 'ssh', domain: '', security: 'any', ignoreCert: true, clipboard: true };
  }
  return {
    name: host.name,
    hostname: host.hostname,
    port: String(host.port),
    username: host.username,
    credentialId: host.credentialId ?? '',
    tags: visibleTags(host.tags).join(', '),
    folder: folderOf(host),
    protocol: host.protocol,
    domain: host.options.domain ?? '',
    security: host.options.security ?? 'any',
    ignoreCert: host.options.ignoreCert ?? false,
    clipboard: host.options.clipboard ?? true,
  };
}

/**
 * Port after switching the connection method: when the user never picked their
 * own port (empty, or one of the known defaults 22/3389/5900) follow the new
 * method's default; otherwise keep the user's port untouched.
 */
export function portAfterProtocolSwitch(currentPort: string, next: HostProtocol): string {
  const port = currentPort.trim();
  const isUnchanged = port === '' || Object.values(PROTOCOL_DEFAULT_PORTS).some((value) => String(value) === port);
  return isUnchanged ? String(PROTOCOL_DEFAULT_PORTS[next]) : currentPort;
}

/** REST `options` body for the draft (rdp/vnc only; ssh sends an empty object). */
export function desktopOptions(draft: Pick<HostDraft, 'protocol' | 'domain' | 'security' | 'ignoreCert' | 'clipboard'>): DesktopOptions {
  if (draft.protocol === 'rdp') {
    const domain = draft.domain.trim();
    return { ...(domain ? { domain } : {}), security: draft.security, ignoreCert: draft.ignoreCert, clipboard: draft.clipboard };
  }
  if (draft.protocol === 'vnc') return { clipboard: draft.clipboard };
  return {};
}
