<script lang="ts">
  // A chat's state: a small icon plus its name for assistive tech; hue is never the only cue.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import type { ChatState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { state, class: className }: { state: ChatState; class?: string } = $props();

  const label: Record<ChatState, MessageKey> = {
    working: 'chat.state.working',
    attention: 'chat.state.attention',
    error: 'chat.state.error',
    done: 'chat.state.done',
    idle: 'chat.state.idle',
  };
</script>

<span
  class={cn('inline-grid size-3.5 shrink-0 place-items-center', className)}
  role="img"
  aria-label={i18n.t(label[state])}
>
  {#if state === 'working'}
    <span class="working size-2 rounded-full bg-state-working"></span>
  {:else if state === 'attention'}
    <CircleAlert class="size-3.5 text-state-attention" strokeWidth={2.25} />
  {:else if state === 'error'}
    <CircleX class="size-3.5 text-state-error" strokeWidth={2.25} />
  {:else if state === 'done'}
    <CircleCheck class="size-3.5 text-state-done" strokeWidth={2.25} />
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
