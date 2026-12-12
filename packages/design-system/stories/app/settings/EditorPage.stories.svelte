<script module lang="ts">
  // Settings > Editor and terminal (the app's EditorPage): the editor's switches, the language
  // servers (the app's LanguageRow), and the terminal's shell (the app's ShellRow). Over the dev
  // mocks: every state of a language server and of the shell the mocks reach (a server that crashes
  // or never starts shows only once a file of its language is open in a project).
  import { defineMeta } from '@storybook/svelte-vite';
  import EditorPage from '$lib/components/settings/editor/EditorPage.svelte';
  import Pane from './Pane.svelte';
  import { lsp } from '$lib/stores';
  import { CLICK, pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/EditorPage',
    component: EditorPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: [
        '$lib/components/settings/editor/LanguageRow.svelte',
        '$lib/components/settings/editor/ShellRow.svelte',
        '$lib/components/settings/editor/InstallDialog.svelte',
      ],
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

{#snippet page()}<Pane><EditorPage /></Pane>{/snippet}

<Story name="Editor and terminal" template={page} />
<Story name="Narrow window" asChild><Pane narrow><EditorPage /></Pane></Story>
<Story name="A server found, off" parameters={{ mocks: 'ref,lang-found' }} template={page} />
<Story name="An update" parameters={{ mocks: 'ref,lang-update' }} template={page} />
<Story name="A server switched off" parameters={{ mocks: 'ref,lang-off' }} template={page} />
<Story name="What a server needs is missing" parameters={{ mocks: 'ref,lang-needs' }} template={page} />
<Story name="Installing" parameters={installing(',lang-installing')} template={page} />
<Story name="An install that failed" parameters={installing(',lang-failed', true)} template={page} />
<Story name="Languages read for a while" parameters={{ mocks: 'ref,lang-slow' }} template={page} />
<Story name="Languages not read" parameters={{ mocks: 'ref,lang-unread' }} template={page} />
<Story name="The chosen shell is gone" parameters={{ mocks: 'ref,shell-gone' }} template={page} />
<Story name="Install asked" play={pressOn('[data-language-row="python"] button')} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
