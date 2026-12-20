import { forwardRef } from 'react';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { LoaderCircle } from 'lucide-react';
import { cx } from './cx';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';
type Common = { variant?: Variant; size?: Size; icon?: LucideIcon; iconRight?: LucideIcon; loading?: boolean; full?: boolean; children?: ReactNode };

const classes = ({ variant = 'secondary', size = 'md', full }: Common, className?: string) =>
  cx('ui-button', 'ui-button-' + variant, 'ui-button-' + size, full && 'ui-button-full', className);
const content = ({ icon: Icon, iconRight: IconRight, loading, children, size = 'md' }: Common) => {
  const iconSize = size === 'sm' ? 15 : 16;
  return <>{loading ? <LoaderCircle size={iconSize} className="spin" aria-hidden="true" /> : Icon && <Icon size={iconSize} aria-hidden="true" />}{children}{IconRight && <IconRight size={iconSize} aria-hidden="true" />}</>;
};

/** The one button of the design system. `variant="primary"` is always the Waresens blue. */
export const Button = forwardRef<HTMLButtonElement, Common & ButtonHTMLAttributes<HTMLButtonElement>>(function Button(
  { variant, size, icon, iconRight, loading, full, className, children, type = 'button', disabled, ...rest }, ref) {
  const props = { variant, size, icon, iconRight, loading, full, children };
  return <button ref={ref} type={type} className={classes(props, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{content(props)}</button>;
});

/** Same look as Button for navigation links. */
export function ButtonLink({ variant, size, icon, iconRight, full, className, children, ...rest }: Common & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const props = { variant, size, icon, iconRight, full, children };
  return <a className={classes(props, className)} {...rest}>{content(props)}</a>;
}

/** Square icon-only button; `label` is required for accessibility. */
export const IconButton = forwardRef<HTMLButtonElement, { icon: LucideIcon; label: string; size?: 'sm' | 'md' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>>(function IconButton(
  { icon: Icon, label, size = 'md', className, type = 'button', ...rest }, ref) {
  return <button ref={ref} type={type} className={cx('ui-icon-button', 'ui-icon-button-' + size, className)} aria-label={label} {...rest}><Icon size={size === 'sm' ? 15 : 17} aria-hidden="true" /></button>;
});
