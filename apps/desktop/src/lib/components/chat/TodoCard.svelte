<script lang="ts">
  // The latest checklist (TodoWrite, or Claude's task tools with their ids, W3-01c): in the
  // Activity tab, the activity line's checklist chip and the Todos tab. W3-01c replaced the
  // sticky card above the composer with that chip (ux-audit P2-2).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import type { Todo, TodoStatus } from '$lib/chat/events';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    todos,
    collapsible = true,
    open = $bindable(true),
  }: { todos: Todo[]; collapsible?: boolean; open?: boolean } = $props();
  const t = i18n.t;
  const statusLabel: Record<TodoStatus, MessageKey> = {
    pending: 'todos.status.pending',
    in_progress: 'todos.status.in_progress',
    completed: 'todos.status.completed',
  };

  let done = $derived(todos.filter((x) => x.status === 'completed').length);
  let current = $derived(todos.find((x) => x.status === 'in_progress') ?? null);
</script>

<section
  class={cn(collapsible && 'overflow-hidden rounded-2xl border border-border bg-card/95 backdrop-blur')}
  aria-label={t('todos.title')}
  data-todo-card
>
  {#if collapsible}
    <button
      type="button"
      class="flex h-10 w-full items-center gap-2.5 px-3.5 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      <ListTodo class="size-4 shrink-0 text-muted-foreground" />
      <span class="shrink-0 font-medium text-foreground">{t('todos.title')}</span>
      <span class="shrink-0 text-faint tabular-nums">
        {t('todos.progress', { done, total: todos.length })}
      </span>
      {#if current && !open}
        <span class="min-w-0 truncate text-muted-foreground">
          · <span class="shimmer">{current.activeForm}</span>
        </span>
      {/if}
      <span class="flex-1"></span>
      <ChevronDown
        class={cn('size-3.5 text-faint transition-transform duration-150', !open && '-rotate-90')}
      />
    </button>
  {/if}
  {#if open || !collapsible}
    <ol
      class={cn('flex flex-col gap-0.5 text-[13px]', collapsible && 'max-h-56 overflow-y-auto px-3.5 pb-3')}
    >
      {#each todos as todo, i (i)}
        <li
          class="flex items-start gap-2.5 py-[3px]"
          data-todo-id={todo.id ?? undefined}
          data-todo-status={todo.status}
        >
          <span
            class={cn(
              'mt-[3px] grid size-[14px] shrink-0 place-items-center rounded-full border',
              todo.status === 'completed' && 'border-transparent bg-state-done/85 text-black',
              todo.status === 'in_progress' && 'border-foreground',
              todo.status === 'pending' && 'border-border-strong',
            )}
            aria-hidden="true"
          >
            {#if todo.status === 'completed'}
              <svg viewBox="0 0 12 12" class="size-[9px]">
                <path
                  d="M2.5 6.2 5 8.6l4.5-5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            {:else if todo.status === 'in_progress'}
              <span class="size-1.5 rounded-full bg-foreground"></span>
            {/if}
          </span>
          <span
            class={cn(
              'min-w-0 flex-1 leading-5 select-text',
              todo.status === 'completed' && 'text-faint line-through decoration-faint/60',
              todo.status === 'in_progress' && 'font-medium text-foreground',
              todo.status === 'pending' && 'text-body',
            )}
          >
            {#if todo.id}<span
                class="mr-1.5 font-mono text-[11.5px] font-normal text-faint tabular-nums no-underline"
                data-todo-ref
              >
                #{todo.id}
              </span>{/if}{todo.status === 'in_progress' ? todo.activeForm : todo.content}
            <span class="sr-only">({t(statusLabel[todo.status])})</span>
          </span>
        </li>
      {/each}
    </ol>
  {/if}
</section>
