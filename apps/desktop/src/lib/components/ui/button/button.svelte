<script lang="ts" module>
  import { tv, type VariantProps } from '$lib/components/ui/tv';
  import { cn, type WithElementRef } from '$lib/utils.js';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  // Monolith has no in-app navigation, so buttons are always <button> (no href variant):
  // external links go through the confirm dialog (ExternalLink).
  export const buttonVariants = tv({
    base: "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-medium select-none transition-[background-color,color,border-color,opacity] disabled:pointer-events-none disabled:opacity-45 aria-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    variants: {
      variant: {
        default: 'bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-hover',
        outline:
          'border-line-strong bg-transparent text-fg hover:bg-hover active:bg-pressed aria-expanded:bg-hover',
        secondary: 'bg-selected text-fg hover:veil-hover active:veil-pressed aria-expanded:veil-hover',
        ghost:
          'text-muted hover:bg-hover hover:text-fg active:bg-pressed aria-expanded:bg-hover aria-expanded:text-fg',
        destructive: 'border-line-strong text-error hover:bg-error/10 active:bg-error/15',
        link: 'h-auto px-0 text-fg underline-offset-3 hover:underline',
      },
      size: {
        default: 'h-8 px-3 text-base',
        sm: 'h-7 gap-1 px-2.5 text-label',
        lg: 'h-9 px-4 text-base',
        icon: 'size-8',
        'icon-sm': 'size-7 rounded-sm',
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
