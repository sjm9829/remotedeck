import type {ReactNode, Ref} from 'react';
import {HelpPopover} from './HelpPopover.tsx';

export type ShellWidth = 'reading' | 'workspace' | 'full';

interface Props {
  title: string;
  subtitle?: string;
  label?: string;
  className?: string;
  bodyClassName?: string;
  width?: ShellWidth;
  help?: ReactNode;
  helpLabel?: string;
  actions?: ReactNode;
  /** 2026-11-30: the page stays mounted but out of sight while another opens. */
  hidden?: boolean;
  /** The scrolling body, so a page kept mounted can keep its scroll place. */
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

/** Standard tool page shell with a consistent header, optional `?` help popover, and standardized body width. */
export function ToolShell({
  title,
  subtitle,
  label,
  className = '',
  bodyClassName = '',
  width = 'workspace',
  help,
  helpLabel,
  actions,
  hidden = false,
  bodyRef,
  children,
}: Props) {
  return (
    <section className={`tool-shell ${className}`.trim()} aria-label={label ?? title}
      hidden={hidden} style={hidden ? {display: 'none'} : undefined}>
      <header className="pane-header tool-shell-head">
        <div className="tool-shell-title">
          <h2>{title}</h2>
          {subtitle ? <span className="tool-shell-subtitle">{subtitle}</span> : null}
        </div>
        {(help || actions) ? (
          <div className="tool-shell-actions">
            {help ? <HelpPopover label={helpLabel}>{help}</HelpPopover> : null}
            {actions}
          </div>
        ) : null}
      </header>
      <div className={`tool-body width-${width} ${bodyClassName}`.trim()} ref={bodyRef}>
        {children}
      </div>
    </section>
  );
}
