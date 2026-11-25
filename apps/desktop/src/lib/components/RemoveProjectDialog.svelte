<script lang="ts">
  // "Remove atlas?" (docs/design/redesign/accounts-settings.md 2.7): the folder stays, its chats go
  // from Monolith when the dialog says so. While one of them works there is nothing to remove.
  import { chatMark } from '$lib/attention/marks';
  import { Button, Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects, sessions } from '$lib/stores';

  const t = i18n.t;
  const id = $props.id();

  let project = $derived(projects.removing ? app.project(projects.removing) : undefined);
  let chats = $derived(app.sessions.filter((c) => c.session.projectId === project?.id));
  let running = $derived(
    chats.filter((c) => {
      const mark = chatMark(c, sessions.get(c.session.id), false);
      return mark === 'working' || mark === 'needsYou';
    }).length,
  );
  let busy = $state(false);
  let failed = $state<string | null>(null);

  function close(): void {
    if (busy) return;
    failed = null;
    projects.removing = null;
  }

  async function remove(): Promise<void> {
    if (!project || busy) return;
    const gone = chats.map((c) => c.session.id);
    busy = true;
    failed = await projects.remove(project.id, gone.length > 0);
    busy = false;
    if (failed !== null) return;
    for (const chat of gone) sessions.forget(chat);
    projects.removing = null;
  }
</script>

<Dialog
  open={project !== undefined}
  title={t('settings.projects.remove.title', { name: project?.name ?? '' })}
  initialFocus="safe"
  {busy}
  onclose={close}
  aria-describedby="{id}-text"
  data-remove-project
>
  <div id="{id}-text" class="grid gap-1 text-muted">
    {#if running > 0}
      <p>
        {running === 1
          ? t('settings.projects.remove.runningOne')
          : t('settings.projects.remove.running', { count: running })}
      </p>
    {:else}
      <p>{t('settings.projects.remove.stays')}</p>
      {#if chats.length > 0}
        <p>
          {chats.length === 1
            ? t('settings.projects.remove.chatsOne')
            : t('settings.projects.remove.chats', { count: chats.length })}
        </p>
      {/if}
    {/if}
  </div>
  {#if failed !== null}
    <p class="text-error wrap-anywhere select-text" role="alert">{failed}</p>
  {/if}
  {#snippet actions()}
    {#if running > 0}
      <Button variant="ghost" data-safe onclick={close}>{t('ui.close')}</Button>
    {:else}
      <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('ui.cancel')}</Button>
      <Button variant="danger" {busy} onclick={() => void remove()}>
        {failed === null ? t('settings.projects.remove') : t('ui.tryAgain')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
