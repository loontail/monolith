<script lang="ts">
  // What keeps the app from working as it should, over the content (shell.md 2.16): the problems of
  // the level `strip` (stores/problems). Each is a fact with one action, and closed for this run; a
  // setting that fails again with another reason shows again.
  import { SvelteSet } from 'svelte/reactivity';
  import { Button, Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, problems } from '$lib/stores';
  import { openLogs } from './actions';
  import { readAgain } from './start';

  const t = i18n.t;

  interface Shown {
    key: string;
    text: string;
    action: 'logs' | 'again' | null;
  }

  const closed = new SvelteSet<string>();

  let shown = $derived(
    problems
      .of('strip')
      .map((p): Shown => ({
        key: p.params.message === undefined ? p.id : `${p.id}:${p.params.message}`,
        text: t(p.text, p.params),
        action: p.id === 'unreachable' ? 'again' : p.action,
      }))
      .filter((p) => !closed.has(p.key)),
  );
</script>

{#each shown as problem (problem.key)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    onclose={() => closed.add(problem.key)}
    data-problem={problem.key}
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
