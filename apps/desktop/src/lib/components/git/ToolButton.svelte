<script lang="ts">
  // A tool of the Git toolbar: an icon over its name. While its
  // operation runs a spinner stands in the icon's place and a click stops it. A count (Find's
  // conditions) stands at the icon's corner.
  import { Pressable, Spinner, Tip, type IconComponent } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    ref?: HTMLButtonElement | null;
    id: string;
    icon: IconComponent;
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    /** There is something for it to do. */
    hot?: boolean;
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** A count at the icon's corner; none at 0. */
    badge?: number;
    /** What it opens is open: it is pressed. */
    on?: boolean;
    onclick: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
    /** It can be stopped. */
    oncancel?: () => void;
  }

  let {
    ref = $bindable(null),
    id,
    icon: Icon,
    label,
    tip,
    keys,
    hot = false,
    why,
    disabled = false,
    running = false,
    badge = 0,
    on,
    onclick,
    oncancel,
  }: Props = $props();

  const t = i18n.t;
  let cancels = $derived(running && oncancel !== undefined);

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

<Tip
  text={cancels ? t('git.cancel') : tip}
  keys={cancels ? undefined : keys}
  off={why !== undefined && !running}
>
  {#snippet children({ props })}
    <Pressable
      bind:ref
      {...props}
      disabled={disabled && !running}
      why={running ? undefined : why}
      busy={running && !cancels}
      pressed={on}
      aria-label={cancels ? `${label}: ${t('git.cancel')}` : label}
      class={cn(
        'tool grid min-w-[50px] justify-items-center gap-[2px] rounded-sm px-[9px] py-1.5 text-caption over:bg-hover over:text-fg disabled:opacity-[0.38] data-why:opacity-[0.38] @max-[700px]/content:h-[30px] @max-[700px]/content:min-w-[34px] @max-[700px]/content:place-content-center @max-[700px]/content:px-2 @max-[700px]/content:py-0',
        hot || on ? 'text-fg' : 'text-muted',
        on && 'bg-selected over:bg-selected',
      )}
      onclick={press}
      data-git-tool={id}
      data-hot={hot ? '' : undefined}
      data-measure="git-tool"
    >
      <span class="relative grid size-[18px] place-items-center">
        {#if running}<Spinner />{:else}<Icon size={18} class={cn(hot && 'text-ok')} />{/if}
        {#if badge > 0}<span class="badge text-caption tabular-nums" aria-hidden="true" data-git-tool-badge>
            {badge}
          </span>{/if}
      </span>
      <span class="@max-[700px]/content:hidden">{label}</span>
    </Pressable>
  {/snippet}
</Tip>

<style>
  :global(.tool) {
    line-height: 1.2;
  }
  .badge {
    position: absolute;
    top: -6px;
    right: -9px;
    min-width: 15px;
    height: 15px;
    padding: 0 3px;
    border-radius: 8px;
    background: var(--fg);
    color: var(--ground);
    font-weight: 600;
    line-height: 15px;
    text-align: center;
  }
  @media (forced-colors: active) {
    .badge {
      outline: 1px solid CanvasText;
    }
  }
</style>
