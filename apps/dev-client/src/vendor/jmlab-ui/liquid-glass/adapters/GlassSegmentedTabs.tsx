// GlassSegmentedTabs — a drop-in replacement for jmlab-ui/react/SegmentedTabs
// whose selection travels as a liquid glass lens (GlassLens). Same TabOption<T>
// and Props<T> contract; the container is the glass host and each selected tab
// carries the flat highlight the lens settles into. Without WebGL2 the lens
// simply stays a flat surface-2 highlight.

import {handleTabListKeyDown} from '../../react/tabs.ts';
import {GlassLens} from '../glass-lens';

export type {TabOption} from '../../react/SegmentedTabs.tsx';
import type {TabOption} from '../../react/SegmentedTabs.tsx';

interface Props<T extends string> {
  label: string;
  value: T;
  tabs: readonly TabOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}

export function GlassSegmentedTabs<T extends string>({label, value, tabs, onChange, className = ''}: Props<T>) {
  return (
    <div
      className={`segmented-tabs relative isolate ${className}`.trim()}
      role="tablist"
      aria-label={label}
      data-glass-host
      onKeyDown={handleTabListKeyDown}
    >
      <GlassLens value={value} />
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          data-glass-host={undefined}
          className="relative"
          onClick={() => onChange(tab.id)}
        >
          {value === tab.id ? (
            <span
              data-glass-highlight
              className="pointer-events-none absolute inset-0 rounded-full [[data-glass-moving]_&]:opacity-0"
              aria-hidden="true"
            />
          ) : null}
          <span className="relative z-20 inline-flex items-center gap-1.5">
            <span>{tab.label}</span>
            {tab.count !== undefined ? <span className="count">{tab.count}</span> : null}
            {tab.badge}
          </span>
        </button>
      ))}
    </div>
  );
}

export default GlassSegmentedTabs;
