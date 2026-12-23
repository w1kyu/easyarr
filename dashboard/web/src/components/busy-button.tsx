import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * A button that can't be used while its own action runs. Not `disabled`: the browser takes the
 * keyboard focus off a disabled button, and the user has to start again at the top of the page.
 */
export function BusyButton({
  busy,
  className,
  onClick,
  ...props
}: ButtonProps & { busy: boolean }) {
  return (
    <Button
      {...props}
      aria-disabled={busy || undefined}
      className={cn(className, 'aria-disabled:pointer-events-none aria-disabled:opacity-50')}
      // Also stops the submit, by click or by Enter in a field.
      onClick={(e) => (busy ? e.preventDefault() : onClick?.(e))}
    />
  );
}
