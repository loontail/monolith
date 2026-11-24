<script lang="ts" module>
  import { type VariantProps, tv } from 'tailwind-variants';
  import { cn, type WithElementRef } from '$lib/utils.js';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  // Monolith has no in-app navigation, so buttons are always <button> (no href variant):
  // external links go through the confirm dialog (ExternalLink).
  export const buttonVariants = tv({
    base: "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-medium select-none transition-[background-color,color,border-color,opacity] duration-150 ease-standard disabled:pointer-events-none disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/88 active:bg-primary/80',
        outline: 'border-border-strong bg-transparent text-foreground hover:bg-hover aria-expanded:bg-hover',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-selected aria-expanded:bg-selected',
        ghost:
          'text-muted-foreground hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground',
        destructive: 'bg-destructive/12 text-destructive hover:bg-destructive/20',
        link: 'h-auto px-0 text-foreground underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-8 px-3 text-[13px]',
        sm: 'h-7 gap-1 px-2.5 text-[12.5px]',
        lg: 'h-9 px-4 text-[13.5px]',
        icon: 'size-8',
        'icon-sm': 'size-7 rounded-md',
        'icon-xs': "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  });

  export type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
  export type ButtonSize = VariantProps<typeof buttonVariants>['size'];

  export type ButtonProps = WithElementRef<HTMLButtonAttributes> & {
    variant?: ButtonVariant;
    size?: ButtonSize;
  };
</script>

<script lang="ts">
  let {
    class: className,
    variant = 'default',
    size = 'default',
    ref = $bindable(null),
    type = 'button',
    disabled,
    children,
    ...restProps
  }: ButtonProps = $props();
</script>

<button
  bind:this={ref}
  data-slot="button"
  class={cn(buttonVariants({ variant, size }), className)}
  {type}
  {disabled}
  {...restProps}
>
  {@render children?.()}
</button>
