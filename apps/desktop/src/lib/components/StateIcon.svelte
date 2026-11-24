<script lang="ts">
  // A chat's state: a small icon plus its name for assistive tech and a tooltip; hue is
  // never the only cue (ui-v2 3). Working pulses; a new result is a solid dot; idle a ring.
  // W3-01b: `background` turns an idle chat whose background work runs on into "Background"
  // (a ring that breathes, in the working colour); every other state stays as it is.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CirclePause from '@lucide/svelte/icons/circle-pause';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import type { ChatState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    state,
    background = false,
    class: className,
  }: { state: ChatState; background?: boolean; class?: string } = $props();

  const label: Record<ChatState, MessageKey> = {
    working: 'chat.state.working',
    attention: 'chat.state.attention',
    error: 'chat.state.error',
    interrupted: 'chat.state.interrupted',
    result: 'chat.state.result',
    idle: 'chat.state.idle',
  };
  // A longer tooltip where the name alone does not say why.
  const hint: Partial<Record<ChatState, MessageKey>> = {
    interrupted: 'chat.state.interruptedHint',
    result: 'chat.state.resultHint',
  };
  let shown = $derived(background && state === 'idle');
  let name = $derived(i18n.t(shown ? 'activity.state.background' : label[state]));
  let tip = $derived(i18n.t(shown ? 'activity.state.background.hint' : (hint[state] ?? label[state])));
</script>

<span
  class={cn('inline-grid size-3.5 shrink-0 place-items-center', className)}
  role="img"
  aria-label={name}
  title={tip}
  data-state={shown ? 'background' : state}
>
  {#if shown}
    <span class="background size-2 rounded-full border-[1.5px] border-state-working"></span>
  {:else if state === 'working'}
    <span class="working size-2 rounded-full bg-state-working"></span>
  {:else if state === 'attention'}
    <CircleAlert class="size-3.5 text-state-attention" strokeWidth={2.25} />
  {:else if state === 'error'}
    <CircleX class="size-3.5 text-state-error" strokeWidth={2.25} />
  {:else if state === 'interrupted'}
    <CirclePause class="size-3.5 text-muted-foreground" strokeWidth={2.25} />
  {:else if state === 'result'}
    <span class="size-[7px] rounded-full bg-state-done"></span>
  {:else}
    <span class="size-2 rounded-full border-[1.5px] border-state-idle"></span>
  {/if}
</span>

<style>
  .working {
    animation: pulse 1.6s var(--ease) infinite;
  }
  .background {
    animation: breathe 2.4s var(--ease) infinite;
  }
  @keyframes breathe {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.4;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .background {
      animation: none;
    }
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--state-working) 35%, transparent);
    }
    50% {
      opacity: 0.55;
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--state-working) 0%, transparent);
    }
  }
</style>
