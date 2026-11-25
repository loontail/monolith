<script lang="ts">
  // What keeps the app from working as it should, over the content (shell.md 2.16) until SH-3 has the
  // whole list: the core or its database does not answer, or a setting is not kept. Each is a fact
  // with one action, and closed for this run.
  import { SvelteSet } from 'svelte/reactivity';
  import { Button, Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, problems } from '$lib/stores';
  import { openLogs } from './actions';
  import { readAgain } from './start';

  const t = i18n.t;

  const closed = new SvelteSet<string>();

  let shown = $derived(problems.of('strip').filter((problem) => !closed.has(problem.id)));
</script>

{#each shown as problem (problem.id)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    onclose={() => closed.add(problem.id)}
    data-problem={problem.id}
  >
    {t(problem.text, problem.params)}
    {#snippet actions()}
      {#if problem.action === 'logs'}
        <Button size="strip" variant="quiet" onclick={() => void openLogs()}>
          {t('shell.command.openLogs')}
        </Button>
      {:else if problem.id === 'unreachable'}
        <Button size="strip" variant="quiet" busy={app.loading} onclick={() => void readAgain()}>
          {t('ui.tryAgain')}
        </Button>
      {/if}
    {/snippet}
  </Strip>
{/each}
