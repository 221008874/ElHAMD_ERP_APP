import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  // No base `shrink-0` (audit B13): a row of buttons could then only ever
  // overflow its container, never reflow, which is what pushed header and
  // dialog-footer actions off-screen between 640 and 1000px. Rows that hold
  // buttons carry `flex-wrap`. `whitespace-nowrap` stays — an Arabic label must
  // not break mid-word.
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-warm font-warm-label text-warm-label-lg transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-light-primary/50 dark:focus-visible:ring-dark-primary/50 aria-invalid:ring-light-error/20 dark:aria-invalid:ring-dark-error/40 aria-invalid:border-light-error dark:aria-invalid:border-dark-error",
  {
    variants: {
      variant: {
        default:
          'bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container active:translate-y-px dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container',
        destructive:
          'bg-light-error text-light-on-error shadow-sm hover:bg-light-error/90 active:translate-y-px dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90',
        outline:
          'border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface shadow-xs hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
        secondary: 'bg-light-surface-container text-light-on-surface shadow-xs hover:bg-light-surface-container-high dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:hover:bg-dark-surface-container-highest',
        ghost: 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
        link: 'text-light-primary underline-offset-4 hover:underline dark:text-dark-primary',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        sm: 'h-8 rounded-warm gap-1.5 px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-warm px-6 has-[>svg]:px-4',
        icon: 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
  );
}

export { Button, buttonVariants };
