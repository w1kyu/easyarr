import logoUrl from '~/assets/logo.svg';
import { cn } from '@/lib/utils';

export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      alt="" // the app name stands next to it
      className={cn('shrink-0 rounded-[22%] shadow-lg shadow-black/30', className)}
    />
  );
}
