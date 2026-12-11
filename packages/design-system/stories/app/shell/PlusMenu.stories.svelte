<script module lang="ts">
  // The + after the last tab (the app's PlusMenu): a file (FilePicker, the project's files by their
  // names), the project's Git (a step of its repositories where it has several), an empty browser tab;
  // the projects first where none is in view. The picker alone too, on an island.
  import { defineMeta } from '@storybook/svelte-vite';
  import FilePicker from '$lib/components/shell/FilePicker.svelte';
  import PlusMenu from '$lib/components/shell/PlusMenu.svelte';
  import { ui } from '$lib/stores';
  import type { PlusStep } from '$lib/stores/ui.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/PlusMenu',
    component: PlusMenu,
    parameters: { frame: 'frame', mocks: 'ref,open:done' },
  });

  /** The menu, open at a step, with these words in its field. */
  const at = (step: PlusStep, query = '') => asInWindow(() => ui.openPlus(step, null, query));
</script>

{#snippet plus()}
  <div class="flex h-[520px] items-start"><PlusMenu /></div>
{/snippet}

<Story name="Closed" parameters={{ setup: asInWindow() }} template={plus} />

<Story name="Open" parameters={{ setup: at('root') }} template={plus} />

<Story name="A file" parameters={{ setup: at('file') }} template={plus} />

<Story name="A file by its name" parameters={{ setup: at('file', 'session') }} template={plus} />

<Story
  name="No file has the name"
  parameters={{ setup: at('file', 'nothing-is-called-this.rs') }}
  template={plus}
/>

<Story name="A project first" parameters={{ setup: at('project') }} template={plus} />

<Story
  name="Git of several repositories"
  parameters={{ mocks: 'ref,open:done,git-repos', setup: at('git') }}
  template={plus}
/>

<Story name="The picker alone" parameters={{ frame: 'island', setup: asInWindow() }}>
  {#snippet template()}
    <div class="w-[330px]">
      <FilePicker
        projectId="atlas"
        onpick={() => undefined}
        onnew={() => undefined}
        onback={() => undefined}
      />
    </div>
  {/snippet}
</Story>

<Story
  name="The picker, slow folders"
  parameters={{ frame: 'island', mocks: 'ref,open:done,files-slow', setup: asInWindow() }}
>
  {#snippet template()}
    <div class="w-[330px]">
      <FilePicker projectId="atlas" query="lib" onpick={() => undefined} onback={() => undefined} />
    </div>
  {/snippet}
</Story>
