<script lang="ts">
  // A chat's state in the views from before the redesign: `StateMark`. An idle chat has no mark; one
  // whose agents still run (`background`, W3-01b) works; an interrupted one failed, and its name
  // says how. `data-state` keeps the state itself for tests and scenes.
  import type { ChatState } from '$lib/chats';
  import { StateMark, type MarkState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    state,
    background = false,
    class: className,
  }: { state: ChatState; background?: boolean; class?: string } = $props();

  const MARKS: Readonly<Record<ChatState, MarkState>> = {
    working: 'working',
    attention: 'needsYou',
    error: 'failed',
    interrupted: 'failed',
    result: 'result',
    idle: 'none',
  };
  let shown = $derived(background && state === 'idle');
  let label = $derived(
    shown
      ? i18n.t('activity.state.background')
      : state === 'interrupted'
        ? i18n.t('chat.state.interruptedHint')
        : undefined,
  );
</script>

<StateMark
  state={shown ? 'working' : MARKS[state]}
  {label}
  class={cn('size-3.5', className)}
  data-state={shown ? 'background' : state}
/>
