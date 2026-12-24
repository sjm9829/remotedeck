import {createContext, useContext, type ReactNode, type Ref} from 'react';
import {HelpPopover} from './HelpPopover.tsx';

/** 2026-12-06: the shown page's own menu home, supplied by the signed-in shell.
 *  A page name outside that shell stays plain text. */
export const ToolShellHomeContext = createContext<(() => void) | null>(null);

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
  /** 2026-12-06: the page name is the app's own initial screen. */
  onTitleClick?: () => void;
  /** 2026-12-16: optional left slot (Inkwell folder toggle). */
  leading?: ReactNode;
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
  onTitleClick,
  leading,
  hidden = false,
  bodyRef,
  children,
}: Props) {
  const contextTitleClick = useContext(ToolShellHomeContext);
  const titleClick = onTitleClick ?? contextTitleClick;
  return (
    <section className={`tool-shell ${className}`.trim()} aria-label={label ?? title}
      hidden={hidden} style={hidden ? {display: 'none'} : undefined}>
      <header className="pane-header tool-shell-head">
        {leading ? <div className="tool-shell-leading">{leading}</div> : null}
        <div className="tool-shell-title">
          <h2>
            {titleClick ? (
              <button type="button" className="title-button page-home"
                aria-label={`${title} 메뉴의 초기화면으로 이동`} title="이 메뉴의 초기화면으로"
                onClick={titleClick}>{title}</button>
            ) : title}
          </h2>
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
