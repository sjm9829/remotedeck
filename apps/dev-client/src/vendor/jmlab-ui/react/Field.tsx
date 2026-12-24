import {forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes} from 'react';

const join = (base: string, extra?: string) => (extra ? `${base} ${extra}` : base);

export interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Accessible name; also the placeholder unless one is given. */
  label: string;
}

/** Search input: 36px on desktop, 44px on a phone, 8px corners. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  {label, placeholder = label, className, ...rest}, ref) {
  return <input ref={ref} type="search" aria-label={label} placeholder={placeholder}
    className={join('app-search', className)} {...rest} />;
});

/** Select with the search field's height, corners and surface. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  {className, ...rest}, ref) {
  return <select ref={ref} className={join('app-select', className)} {...rest} />;
});
