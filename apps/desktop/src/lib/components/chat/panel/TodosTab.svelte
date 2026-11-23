<script lang="ts">
  // The panel's Todos tab: the latest todo list of the chat.
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import { i18n } from '$lib/i18n/index.svelte';
  import TodoCard from '../TodoCard.svelte';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  let todos = $derived(session?.timeline.todos ?? []);
</script>

{#if todos.length === 0}
  <PanelEmpty icon={ListTodo} text={t('panel.todos.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
    <TodoCard {todos} collapsible={false} />
  </div>
{/if}
