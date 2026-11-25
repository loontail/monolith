<script lang="ts">
  // What keeps the app from working as it should (shell.md 2.16, stores/problems): over the content,
  // each a fact with one action, closed for this run. A core that did not answer at all is the
  // centre's own state (`noCore`).
  import { Button, Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, problems, settings } from '$lib/stores';
  import type { Problem } from '$lib/stores/problems.svelte';
  import { openLogs } from './actions';
  import { noCore, readAgain } from './start';

  const t = i18n.t;

  let saving = $state(false);
  let shown = $derived(problems.shown.filter((problem) => problem.id !== 'unreachable' || !noCore()));

  $effect(() => problems.follow());

  async function again(problem: Problem): Promise<void> {
    if (problem.id === 'unreachable') return readAgain();
    saving = true;
    await settings.retry();
    saving = false;
  }
</script>

{#each shown as problem (problem.id)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    onclose={() => problems.close(problem.id)}
    data-problem={problem.id}
    data-measure="problem-strip"
  >
    {t(problem.text, problem.params)}
    {#snippet actions()}
      {#if problem.action === 'logs'}
        <Button size="strip" variant="quiet" onclick={() => void openLogs()}>
          {t('shell.command.openLogs')}
        </Button>
      {:else if problem.action === 'again'}
        <Button
          size="strip"
          variant="quiet"
          busy={problem.id === 'unreachable' ? app.loading : saving}
          onclick={() => void again(problem)}
        >
          {t('ui.tryAgain')}
        </Button>
      {/if}
    {/snippet}
  </Strip>
{/each}
