<script lang="ts">
  // The checklist a call set, in its step's details.
  import { StateMark } from '@monolith/design-system';
  import { Check } from '@monolith/design-system/icons';
  import { todosOf } from '$lib/chat/events';
  import type { Value } from '$lib/ipc/client';
  import VisibleText from '../../../cards/VisibleText.svelte';

  let { input }: { input: Value } = $props();

  let todos = $derived(
    todosOf(input !== null && typeof input === 'object' && !Array.isArray(input) ? input.todos : null),
  );
</script>

{#if todos.length > 0}
  <ul class="grid gap-1.5 text-row">
    {#each todos as todo, i (i)}
      <li class="flex items-center gap-2">
        <span class="grid size-4 shrink-0 place-items-center">
          {#if todo.status === 'completed'}<Check size={14} class="text-ok" />{:else}<StateMark
              state={todo.status === 'in_progress' ? 'working' : 'available'}
            />{/if}
        </span>
        <span class={['min-w-0 wrap-anywhere', todo.status === 'completed' && 'text-muted']}>
          <VisibleText text={todo.content} />
        </span>
      </li>
    {/each}
  </ul>
{/if}
