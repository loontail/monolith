<script lang="ts">
  // A Git tool of the graph's head: its icon alone, 32 square, a ghost (a veil under the pointer, the
  // chosen plate while what it opens shows); its name, what it will do and its keys in its tooltip,
  // the reason there while it cannot run. It carries no count, dot or other mark of a state over its
  // icon: what there is to send, bring or filter is said by its tooltip. While its operation runs a
  // spinner stands in the icon's place and a click stops it.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { iconButton, Pressable, Spinner, Tip, type IconComponent } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props extends Omit<HTMLButtonAttributes, 'id' | 'onclick' | 'disabled' | 'children'> {
    ref?: HTMLButtonElement | null;
    /** The tool (`data-git-tool`). */
    id: string;
    icon: IconComponent;
    /** Its name. */
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** What it opens shows: it is latched on. */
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
    why,
    disabled = false,
    running = false,
    on,
    onclick,
    oncancel,
    class: className,
    ...rest
  }: Props = $props();

  const t = i18n.t;
  let cancels = $derived(running && oncancel !== undefined);
  /**
   * The tooltip: what it will do where that names it ("Fetch from origin"); else its name, and what
   * it will do after it, quieter ("Push  2 commits to push to origin/main").
   */
  let says = $derived.by((): { text: string; note?: string } => {
    if (cancels) return { text: t('git.cancel') };
    if (tip === '' || tip.toLowerCase().startsWith(label.toLowerCase())) return { text: tip || label };
    return { text: label, note: tip };
  });

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

<Tip text={says.text} note={says.note} keys={cancels ? undefined : keys} off={why !== undefined && !running}>
  {#snippet children({ props })}
    <Pressable
      bind:ref
      {...rest}
      {...props}
      disabled={disabled && !running}
      why={running ? undefined : why}
      busy={running && !cancels}
      pressed={on}
      aria-label={cancels ? `${label}: ${t('git.cancel')}` : label}
      class={cn(
        iconButton({ size: 'lg', variant: 'ghost', corner: 'nested' }),
        'relative aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:over:bg-selected',
        className,
      )}
      onclick={press}
      data-git-tool={id}
      data-measure="git-tool"
    >
      {#if running}<Spinner />{:else}<Icon size={16} />{/if}
    </Pressable>
  {/snippet}
</Tip>
