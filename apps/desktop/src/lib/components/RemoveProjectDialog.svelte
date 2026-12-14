<script lang="ts">
  // "Remove atlas?": the folder stays, its chats go
  // from Monolith when the dialog says so. While one of them runs there is nothing to remove: what
  // runs is the core's notion (a turn, a card, a background task, a watcher, a schedule), read when
  // the dialog opens and again when a removal is refused for it.
  import { chatMark } from '$lib/attention/marks';
  import { Button, Dialog } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { app, projects, sessions } from '$lib/stores';

  const t = i18n.t;

  let project = $derived(projects.removing ? app.project(projects.removing) : undefined);
  let chats = $derived(app.sessions.filter((c) => c.session.projectId === project?.id));
  /** Those the side bar shows working or waiting for the user: seen at once, before the core says. */
  let working = $derived(
    chats.filter((c) => {
      const mark = chatMark(c, sessions.get(c.session.id), false);
      return mark === 'working' || mark === 'needsYou';
    }).length,
  );
  /** What the core counts. */
  let held = $state(0);
  let running = $derived(Math.max(working, held));
  /** Under the title: what runs, else that the folder stays and what goes with the project. */
  let said = $derived(
    running > 0
      ? running === 1
        ? t('settings.projects.remove.runningOne')
        : t('settings.projects.remove.running', { count: running })
      : [
          t('settings.projects.remove.stays'),
          ...(chats.length === 0
            ? []
            : [
                chats.length === 1
                  ? t('settings.projects.remove.chatsOne')
                  : t('settings.projects.remove.chats', { count: chats.length }),
              ]),
        ].join(' '),
  );
  let busy = $state(false);
  let failed = $state<string | null>(null);

  async function count(of: ProjectId, least = 0): Promise<void> {
    const n = await projects.running(of);
    if (projects.removing === of) held = Math.max(n ?? 0, least);
  }

  // Asked anew when the dialog opens, and when a chat starts or stops working.
  $effect(() => {
    const of = project?.id;
    void working;
    if (of) void count(of);
    else held = 0;
  });

  function close(): void {
    if (busy) return;
    failed = null;
    projects.removing = null;
  }

  async function remove(): Promise<void> {
    if (!project || busy) return;
    const of = project.id;
    const gone = chats.map((c) => c.session.id);
    busy = true;
    const not = await projects.remove(of, gone.length > 0);
    if (not?.running) await count(of, 1);
    busy = false;
    failed = not && !not.running ? not.reason : null;
    if (not) return;
    for (const chat of gone) sessions.forget(chat);
    projects.removing = null;
  }
</script>

<Dialog
  open={project !== undefined}
  title={t('settings.projects.remove.title', { name: project?.name ?? '' })}
  description={said}
  size="sm"
  initialFocus="safe"
  {busy}
  onclose={close}
  data-remove-project
>
  {#if failed !== null && running === 0}
    <p class="text-error wrap-anywhere select-text" role="alert">
      {t('settings.projects.notRemoved', { reason: failed })}
    </p>
  {/if}
  {#snippet actions()}
    {#if running > 0}
      <Button variant="ghost" data-safe onclick={close}>{t('ui.close')}</Button>
    {:else}
      <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('ui.cancel')}</Button>
      <Button variant="softDanger" {busy} onclick={() => void remove()}>
        {failed === null ? t('settings.projects.remove') : t('ui.tryAgain')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
