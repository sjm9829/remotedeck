// Small stroke icons for the file browser (inline SVG, inherit currentColor).
import type { ReactNode } from 'react';
import type { HostProtocol } from '@remotedeck/types';

function Svg({ children, size = 16, className }: { children: ReactNode; size?: number; className?: string }) {
  return <svg className={className} width={size ?? 16} height={size ?? 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
}

type IconSize = { size?: number };

export const IconRefresh = () => <Svg><path d="M20 6v5h-5" /><path d="M19 11a8 8 0 1 0 1.2 5" /></Svg>;
export const IconFolderPlus = () => <Svg><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 11v5M9.5 13.5h5" /></Svg>;
export const IconUpload = () => <Svg><path d="M12 16V5" /><path d="M7.5 9.5 12 5l4.5 4.5" /><path d="M4 19h16" /></Svg>;
export const IconUp = () => <Svg><path d="M12 19V6" /><path d="M6.5 11.5 12 6l5.5 5.5" /></Svg>;
export const IconColumns = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></Svg>;
export const IconDockRight = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 4v16" /></Svg>;
export const IconDockLeft = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M10 4v16" /></Svg>;
export const IconDockBottom = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 14h18" /></Svg>;
export const IconChevronDown = () => <Svg><path d="m6 9 6 6 6-6" /></Svg>;
export const IconSearch = ({ size }: IconSize) => <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="m20.5 20.5-4.6-4.6" /></Svg>;
export const IconPlus = ({ size }: IconSize) => <Svg size={size}><path d="M12 5v14" /><path d="M5 12h14" /></Svg>;
export const IconEdit = ({ size }: IconSize) => <Svg size={size}><path d="m4.5 19.5 1-4L16.6 4.4a2.1 2.1 0 0 1 3 3L8.5 18.5l-4 1z" /><path d="m14.5 6.5 3 3" /></Svg>;
export const IconMenu = ({ size }: IconSize) => <Svg size={size}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Svg>;
export const IconClose = ({ size }: IconSize) => <Svg size={size}><path d="m6 6 12 12" /><path d="M18 6 6 18" /></Svg>;
export const IconChevronRight = ({ size }: IconSize) => <Svg size={size}><path d="m9 6 6 6-6 6" /></Svg>;
export const IconWarning = ({ size }: IconSize) => <Svg size={size}><path d="M10.3 4 2.6 17.6a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z" /><path d="M12 9.5V14" /><path d="M12 17.3h.01" /></Svg>;
export const IconTerminal = ({ size }: IconSize) => <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3.5 3L7 15" /><path d="M13 15h4" /></Svg>;
export const IconVnc = ({ size }: IconSize) => <Svg size={size}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8" /><path d="M12 16v4" /></Svg>;
export const IconRdp = ({ size }: IconSize) => <Svg size={size}><rect x="2.5" y="4" width="14" height="11" rx="2" /><path d="M16.5 9h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-3" /></Svg>;

export const PROTOCOL_LABELS: Record<HostProtocol, string> = { ssh: 'SSH', vnc: 'VNC', rdp: 'RDP' };

export function HostProtocolIcon({ protocol, size = 13 }: { protocol: HostProtocol; size?: number }) {
  const label = PROTOCOL_LABELS[protocol];
  const icon = protocol === 'ssh' ? <IconTerminal size={size} /> : protocol === 'vnc' ? <IconVnc size={size} /> : <IconRdp size={size} />;
  return <span className={`rd-protocol-icon rd-protocol-icon--${protocol}`} role="img" aria-label={label} title={label}>{icon}</span>;
}
export const IconBolt = ({ size }: IconSize) => <Svg size={size}><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></Svg>;
export const IconMore = () => <Svg><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></Svg>;
export const IconEye = ({ size }: IconSize) => <Svg size={size}><path d="M2.5 12S6 6.2 12 6.2 21.5 12 21.5 12 18 17.8 12 17.8 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.6" /></Svg>;
export const IconEyeOff = ({ size }: IconSize) => <Svg size={size}><path d="m4 4 16 16" /><path d="M10.5 5.3A9.9 9.9 0 0 1 12 5.2c6 0 9.5 6.8 9.5 6.8a17.6 17.6 0 0 1-2.5 3.3M6.7 6.7A16.6 16.6 0 0 0 2.5 12s3.5 6.8 9.5 6.8a9.6 9.6 0 0 0 3.9-.9" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></Svg>;
export const IconHome = ({ size }: IconSize) => <Svg size={size}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /><path d="M9.5 20v-6h5v6" /></Svg>;
export const IconCopy = ({ size }: IconSize) => <Svg size={size}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Svg>;
export const IconPaste = ({ size }: IconSize) => <Svg size={size}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /></Svg>;
export const IconSplitH = ({ size }: IconSize) => <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></Svg>;
export const IconSplitV = ({ size }: IconSize) => <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 12h18" /></Svg>;
export const IconGrid = ({ size }: IconSize) => <Svg size={size}><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></Svg>;
export const IconMaximize = ({ size }: IconSize) => <Svg size={size}><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></Svg>;
export const IconLink = ({ size }: IconSize) => <Svg size={size}><path d="M10 13a5 5 0 0 0 7.54.54l2.46-2.46a5 5 0 0 0-7.07-7.07l-1.42 1.42" /><path d="M14 11a5 5 0 0 0-7.54-.54L4 12.92a5 5 0 0 0 7.07 7.07l1.42-1.42" /></Svg>;
export const IconFolder = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#d9a441" /></svg>;
export const IconFile = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" fill="#3a4a60" /><path d="M14 3v5h5" fill="#52667f" /></svg>;
