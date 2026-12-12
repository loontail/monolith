<script module lang="ts">
  // A language's server in Settings > Editor and terminal (the app's LanguageRow): its switch, Install
  // or Update, its download, what it needs, and an install that failed. The rows as the page makes
  // them of the dev mocks' languages, in every state the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import LanguageRow from '$lib/components/settings/editor/LanguageRow.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lsp } from '$lib/stores';
  import { languageOrder, languageRows } from '$lib/workspace/lsp/rows';
  import Card from './Card.svelte';
  import { CLICK } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/LanguageRow',
    component: LanguageRow,
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await lsp.load();
        return {};
      },
    },
  });

  /** Python's server installed, as Install in its dialog starts it; `wait`: until it ends. */
  const installing = (flags: string, wait = false) => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await lsp.load();
      const done = lsp.install('python', CLICK);
      if (wait) await done;
      return {};
    },
  });
</script>

{#snippet list()}
  {@const overview = lsp.overview}
  <Card label="Languages">
    {#if overview}
      {@const rows = languageRows(i18n.t, overview, languageOrder(overview), {
        progress: lsp.progress,
        failures: lsp.failures,
        switching: lsp.switching,
        health: () => null,
      })}
      {#each rows as row (row.id)}<LanguageRow {row} oninstall={() => {}} />{/each}
    {/if}
  </Card>
{/snippet}

<Story name="Languages" template={list} />
<Story name="Found, off" parameters={{ mocks: 'ref,lang-found' }} template={list} />
<Story name="An update" parameters={{ mocks: 'ref,lang-update' }} template={list} />
<Story name="Switched off" parameters={{ mocks: 'ref,lang-off' }} template={list} />
<Story name="What it needs is missing" parameters={{ mocks: 'ref,lang-needs' }} template={list} />
<Story name="Installing" parameters={installing(',lang-installing')} template={list} />
<Story name="An install that failed" parameters={installing(',lang-failed', true)} template={list} />
