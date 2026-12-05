<script lang="ts">
  // Every Copy button of the app. What it copies goes on the clipboard on the user's click, and the
  // button says what came of it where it is: its icon is a check for a moment, and a tooltip at it
  // says "Copied" (or that the clipboard could not be used) by itself, wherever the pointer is and
  // also after Enter or Space (`flashTip`); a screen reader hears it once. A value shown in its place
  // is words underlined under the pointer, or a quiet chip that is a plate then (`chip`). Menu rows that copy are no
  // buttons: `copyText` ($lib/workspace/external) says it with a notice.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import IconButton from './IconButton.svelte';
  import { Check, Copy } from './icons';
  import Pressable from './Pressable.svelte';
  import { flashTip, tipProps } from './tip';
  import type { CopyButtonProps } from './types';

  let {
    ref = $bindable(null),
    text,
    copy,
    label,
    size = 'md',
    corner,
    words,
    tip = 'bottom',
    mark = false,
    chip = false,
    class: className,
    children,
    ...rest
  }: CopyButtonProps = $props();

  const t = i18n.t;
  /** How long the check and "Copied" stay; a refusal, which says more, twice that. */
  const SHOWN_MS = 1500;

  let name = $derived(label ?? t('ui.copy'));
  /** The value's own: what a click does, as its description and its tooltip. */
  let described = $derived<Record<string, string>>({
    'aria-description': name,
    ...(tip === false ? {} : tipProps({ text: name, side: tip })),
  });
  let copied = $state(false);
  /** What a screen reader hears, once for each click (`n`). */
  let said = $state('');
  let n = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));

  /** Whether the clipboard took it; null: there was nothing to copy, and the caller says why. */
  async function take(): Promise<boolean | null> {
    try {
      // Asked at once, within the click: the clipboard takes only what the user's click gives it.
      if (copy) return await copy();
      const what = typeof text === 'function' ? await text() : (text ?? null);
      if (what === null) return null;
      await navigator.clipboard.writeText(what);
      return true;
    } catch {
      // The clipboard is another program's for now, or the window has no focus.
      return false;
    }
  }

  async function click(): Promise<void> {
    const ok = await take();
    const el = ref;
    if (ok === null || !el?.isConnected) return;
    const result = ok ? t('ui.copied') : t('ui.clipboardFailed');
    const ms = ok ? SHOWN_MS : SHOWN_MS * 2;
    copied = ok;
    said = result;
    n += 1;
    flashTip(el, result, ms, tip === false ? 'bottom' : tip);
    clearTimeout(timer);
    timer = setTimeout(() => {
      copied = false;
      said = '';
    }, ms);
  }
</script>

{#if children}
  <!-- The value is its name; what a click does is its tooltip and its description. -->
  <Pressable
    bind:ref
    {...described}
    {...rest}
    class={cn(
      'inline-flex max-w-full min-w-0 cursor-pointer items-center text-left',
      chip
        ? 'h-6 gap-1.5 rounded-sm px-1.5 text-muted transition-colors over:bg-hover over:text-fg down:veil-pressed glass-ghost'
        : 'gap-1.5 rounded-xs decoration-1 underline-offset-3 over:underline',
      className,
    )}
    onclick={() => void click()}
  >
    {@render children()}
    {#if mark}
      {@const Mark = copied ? Check : Copy}
      <Mark size={14} class={['shrink-0', chip ? 'text-faint' : 'text-muted']} aria-hidden="true" />
    {/if}
  </Pressable>
{:else if words}
  <Button
    bind:ref
    variant={words}
    size={size === 'md' ? 'md' : 'sm'}
    icon={copied ? Check : Copy}
    {...rest}
    class={className}
    onclick={() => void click()}
  >
    {name}
  </Button>
{:else}
  <IconButton
    bind:ref
    label={name}
    icon={copied ? Check : Copy}
    {size}
    {corner}
    {tip}
    {...rest}
    class={className}
    onclick={() => void click()}
  />
{/if}
<span class="sr-only" role="status">
  {#key n}{said}{/key}
</span>
