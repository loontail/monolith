<script lang="ts">
  // What keeps the app from working as it should, over the content (shell.md 2.16) until SH-3 has the
  // whole list: the core or its database does not answer, or a setting is not kept. Each is a fact
  // with one action, and closed for this run.
  import { SvelteSet } from 'svelte/reactivity';
  import { Button, Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, cli, settings, ui } from '$lib/stores';
  import { openLogs } from './actions';
  import { readAgain } from './start';

  const t = i18n.t;

  interface Problem {
    id: string;
    text: string;
    action: 'logs' | 'again' | null;
  }

  const closed = new SvelteSet<string>();

  let problems = $derived.by((): Problem[] => {
    const list: Problem[] = [];
    const codes = new Set(app.warnings.map((w) => w.code));
    if (app.unreachable)
      list.push({ id: 'unreachable', text: t('warning.backendUnavailable'), action: 'again' });
    if (codes.has('storageFailed'))
      list.push({ id: 'storage', text: t('warning.storageFailed'), action: 'logs' });
    else if (cli.runtime?.warnings.some((w) => w.code === 'databaseUnavailable'))
      list.push({ id: 'database', text: t('warning.runtime.databaseUnavailable'), action: 'logs' });
    else if (codes.has('settingsNotSaved'))
      list.push({ id: 'memory', text: t('warning.settingsNotSaved'), action: null });
    // Settings, while it is open, says it on the row itself.
    const reason = ui.settings.open ? undefined : [...settings.failed.values()].at(-1);
    if (reason !== undefined)
      list.push({
        id: `setting:${reason}`,
        text: t('warning.saveFailed', { message: reason }),
        action: null,
      });
    return list.filter((problem) => !closed.has(problem.id));
  });
</script>

{#each problems as problem (problem.id)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    onclose={() => closed.add(problem.id)}
    data-problem={problem.id}
  >
    {problem.text}
    {#snippet actions()}
      {#if problem.action === 'logs'}
        <Button size="strip" variant="quiet" onclick={() => void openLogs()}>
          {t('shell.command.openLogs')}
        </Button>
      {:else if problem.action === 'again'}
        <Button size="strip" variant="quiet" busy={app.loading} onclick={() => void readAgain()}>
          {t('ui.tryAgain')}
        </Button>
      {/if}
    {/snippet}
  </Strip>
{/each}
