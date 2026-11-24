<script lang="ts">
  // The Activity tab's Checklist section (W3-01c): Claude's latest checklist, with the task
  // tools' ids ("#1 Fix the bug") and its progress. Claude Code offers the task tools on
  // Opus 5.5 only with an opt-in, which Monolith sets only while the account's "Show
  // Claude's checklist" switch is on (D7 (3), L17; Settings › Accounts). So an empty list is
  // normal (amendments HOOK-89): with the switch off the section says where to turn it on;
  // with it on but the process started before, that it applies when the chat starts next.
  // TodoWrite lists (older models) show here too, without ids.
  import Settings from '@lucide/svelte/icons/settings';
  import type { Todo } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import TodoCard from '../chat/TodoCard.svelte';

  let { session, todos }: { session: LiveSession; todos: readonly Todo[] } = $props();
  const t = i18n.t;

  let done = $derived(todos.filter((x) => x.status === 'completed').length);
  let profileId = $derived(app.chat(session.id)?.session.profileId ?? null);
  let switchOn = $derived(profileId ? (accounts.view(profileId)?.features.checklist ?? null) : null);
  let hint = $derived.by((): 'off' | 'nextStart' | null => {
    if (todos.length > 0 || switchOn === null) return null;
    if (!switchOn) return 'off';
    // On for the account, but the running process started without the task tools.
    return session.running && session.parts.activity.taskTools === false ? 'nextStart' : null;
  });
</script>

{#if todos.length > 0 || hint}
  <section aria-labelledby="activity-checklist" data-activity-checklist={hint ?? 'list'}>
    <h3
      id="activity-checklist"
      class="flex items-baseline gap-1.5 px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
    >
      {t('activity.checklist')}
      {#if todos.length > 0}
        <span class="font-normal tracking-normal normal-case tabular-nums" data-checklist-progress>
          {t('activity.checklist.progress', { done, total: todos.length })}
        </span>
      {/if}
    </h3>
    {#if todos.length > 0}
      <div class="px-4 pt-0.5 pb-1">
        <TodoCard todos={[...todos]} collapsible={false} />
      </div>
    {:else if hint}
      <div class="flex items-start gap-2 px-4 pt-0.5 text-[12px] leading-[18px] text-muted-foreground">
        <p class="min-w-0 flex-1" data-checklist-hint={hint}>
          {t(hint === 'off' ? 'activity.checklist.off' : 'activity.checklist.nextStart')}
        </p>
        {#if hint === 'off'}
          <button
            type="button"
            class="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-strong px-1.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
            data-checklist-settings
            onclick={() => ui.openSettings('accounts')}
          >
            <Settings class="size-3" />{t('activity.checklist.openSettings')}
          </button>
        {/if}
      </div>
    {/if}
  </section>
{/if}
