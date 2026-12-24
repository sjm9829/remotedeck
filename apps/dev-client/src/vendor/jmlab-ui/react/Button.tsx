import {forwardRef, type ButtonHTMLAttributes} from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid' | 'link';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `danger` is a quiet destructive action, `danger-solid` the final confirmation. */
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  /** Square, for a button whose only content is an icon. Needs an aria-label. */
  iconOnly?: boolean;
  /** Draws the toggled state. Set aria-pressed or aria-expanded yourself. */
  active?: boolean;
}

export function buttonClass({variant = 'secondary', size = 'md', iconOnly = false, active = false, className = ''}:
  Pick<ButtonProps, 'variant' | 'size' | 'iconOnly' | 'active' | 'className'> = {}): string {
  return ['ui-btn', `ui-btn--${variant}`, size === 'sm' && 'ui-btn--sm', iconOnly && 'ui-btn--icon',
    active && 'is-active', className].filter(Boolean).join(' ');
}

/** The dependency-free button for embedded apps; css/controls.css paints it like the Workbench's UiButton. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {variant, size, iconOnly, active, className, type = 'button', ...rest}, ref) {
  return <button ref={ref} type={type} className={buttonClass({variant, size, iconOnly, active, className})} {...rest} />;
});
