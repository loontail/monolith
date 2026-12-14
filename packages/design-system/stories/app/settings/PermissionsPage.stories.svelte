<script module lang="ts">
  // Settings > Permissions (the app's PermissionsPage): an account's permission rules by what they do
  // (allow, ask, deny), each a row with where it is written (the app's RuleRow). Over the dev mocks:
  // every state of the rules the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import PermissionsPage from '$lib/components/settings/permissions/PermissionsPage.svelte';
  import { rules } from '$lib/stores';
  import Pane from './Pane.svelte';
  import { CLICK, until } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/PermissionsPage',
    component: PermissionsPage,
    parameters: { frame: 'frame', mocks: 'ref' },
  });

  /** The first rule's cross clicked, once the page read the rules (it reads them anew as it opens). */
  const removeFirst = async (): Promise<void> => {
    await until(() => rules.ready && rules.items.length > 0);
    const first = rules.items[0];
    if (first) await rules.remove(first.key, CLICK);
  };
</script>

{#snippet page()}<Pane><PermissionsPage /></Pane>{/snippet}

<Story name="Rules" template={page} />
<Story name="Narrow window" asChild><Pane narrow><PermissionsPage /></Pane></Story>
<Story name="No rules" parameters={{ mocks: 'ref,rules-none' }} template={page} />
<Story name="Read for a while" parameters={{ mocks: 'ref,rules-slow' }} template={page} />
<Story name="Not read" parameters={{ mocks: 'ref,rules-refused' }} template={page} />
<Story name="Files that cannot be read" parameters={{ mocks: 'ref,rules-problem' }} template={page} />
<Story name="The organization's rules only" parameters={{ mocks: 'ref,rules-managed' }} template={page} />
<Story name="Every form of rule" parameters={{ mocks: 'ref,rules-hidden' }} template={page} />
<Story name="More rules than are listed" parameters={{ mocks: 'ref,rules-many' }} template={page} />
<Story name="A rule removed, with Undo" play={removeFirst} template={page} />
<Story
  name="A file marked read-only"
  parameters={{ mocks: 'ref,rules-read-only' }}
  play={removeFirst}
  template={page}
/>
<Story
  name="A file changed meanwhile"
  parameters={{ mocks: 'ref,rules-changed' }}
  play={removeFirst}
  template={page}
/>
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
