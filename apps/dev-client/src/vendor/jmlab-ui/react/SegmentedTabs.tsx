import type {ReactNode} from 'react';
import {handleTabListKeyDown} from './tabs.ts';

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  badge?: ReactNode;
}

interface Props<T extends string> {
  label: string;
  value: T;
  tabs: readonly TabOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}

/** Keyboard-navigable segmented pill tabs aligned with Design Master spacing and surfaces. */
export function SegmentedTabs<T extends string>({label, value, tabs, onChange, className = ''}: Props<T>) {
  return (
    <div className={`segmented-tabs ${className}`.trim()} role="tablist" aria-label={label} onKeyDown={handleTabListKeyDown}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
        >
          <span>{tab.label}</span>
          {tab.count !== undefined ? <span className="count">{tab.count}</span> : null}
          {tab.badge}
        </button>
      ))}
    </div>
  );
}
