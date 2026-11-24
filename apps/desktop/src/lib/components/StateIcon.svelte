<script lang="ts">
  // A chat's state: a small icon plus its name for assistive tech and a tooltip; hue is
  // never the only cue (ui-v2 3). Working pulses; a new result is a solid dot; idle a ring.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CirclePause from '@lucide/svelte/icons/circle-pause';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import type { ChatState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { state, class: className }: { state: ChatState; class?: string } = $props();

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
  let name = $derived(i18n.t(label[state]));
  let tip = $derived(i18n.t(hint[state] ?? label[state]));
</script>

<span
  class={cn('inline-grid size-3.5 shrink-0 place-items-center', className)}
  role="img"
  aria-label={name}
  title={tip}
  data-state={state}
>
  {#if state === 'working'}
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
