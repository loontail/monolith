<script lang="ts">
  // The chat's checklist as one line above the composer: what is done now and how far it is. Opened it
  // shows the items. It stands there while something is open and the list moved in the turn that runs
  // or the one before it; never while the setting Checklist (Settings › General) is off.
  import { CardList, Pressable, ProgressBar, StateMark } from '$lib/components/ui';
  import { Check, ChevronDown, ChevronUp, List } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { settings } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  /** How long a finished list stays. */
  const DONE_MS = 1000;

  let open = $state(false);
  let todos = $derived(session.timeline.todos);
  let done = $derived(todos.filter((x) => x.status === 'completed').length);
  let all = $derived(done === todos.length);
  let now = $derived(
    todos.find((x) => x.status === 'in_progress') ??
      todos.find((x) => x.status === 'pending') ??
      todos.at(-1),
  );
  let fresh = $derived(todos.length > 0 && session.timeline.todosMoved);

  let late = $state(false);
  $effect(() => {
    late = false;
    if (!all) return;
    const timer = setTimeout(() => (late = true), DONE_MS);
    return () => clearTimeout(timer);
  });
  // A list that was done before it was seen was never here.
  let seen = $state(false);
  $effect(() => {
    if (fresh && !all) seen = true;
    else if (!fresh) seen = false;
  });
  let shown = $derived(settings.get('chat.checklist') && fresh && (!all || (seen && !late)));
</script>

{#if shown && now}
  <CardList data-todo-line>
    {#if open}
      <ol class="max-h-60 overflow-y-auto py-1.5" aria-label={t('todo.title')}>
        {#each todos as todo, i (i)}
          <li class="flex min-h-[30px] items-center gap-3 px-[13px]" data-todo-status={todo.status}>
            <span class="grid size-4 shrink-0 place-items-center">
              {#if todo.status === 'completed'}<Check size={14} class="text-ok" />{:else}<StateMark
                  state={todo.status === 'in_progress' ? 'working' : 'available'}
                />{/if}
            </span>
            <span class={['min-w-0 wrap-anywhere', todo.status === 'completed' && 'text-muted']}>
              <VisibleText text={todo.status === 'in_progress' ? todo.activeForm : todo.content} />
            </span>
          </li>
        {/each}
      </ol>
    {/if}
    <Pressable
      inset
      class="flex h-9 w-full items-center gap-3 px-[13px] text-left over:bg-hover"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      <List size={16} class="shrink-0 text-muted" />
      <span class="min-w-0 flex-1 truncate">
        <VisibleText text={now.status === 'in_progress' ? now.activeForm : now.content} />
      </span>
      <ProgressBar value={(100 * done) / todos.length} tone="muted" width={110} label={t('todo.title')} />
      {#if open}<ChevronDown size={14} class="shrink-0 text-muted" />{:else}<ChevronUp
          size={14}
          class="shrink-0 text-muted"
        />{/if}
    </Pressable>
  </CardList>
{/if}
