<script module lang="ts">
  // The password of an encrypted archive (the app's ArchivePasswordDialog), asked as a 7z with an
  // encrypted header opens and as an encrypted entry of a zip is opened, over the dev mocks'
  // `previews` (any password but `wrong` opens them): asked, and a wrong one.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ArchivePasswordDialog from '$lib/components/files/ArchivePasswordDialog.svelte';
  import { click, find, pause, type } from './play';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ArchivePasswordDialog',
    component: ArchivePasswordDialog,
    render: template,
    parameters: { frame: 'bare', mocks: 'previews' },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ArchivePasswordDialog />
{/snippet}

<Story
  name="Asked"
  parameters={{ setup: preview('vault.7z') }}
  play={async () => {
    await find('[data-archive-password-field]');
    await pause(300);
  }}
/>

<Story
  name="Wrong password"
  parameters={{ setup: preview('vault.7z') }}
  play={async () => {
    await type('[data-archive-password-field]', 'wrong{Enter}');
    await pause(500);
  }}
/>

<Story
  name="An entry of a zip"
  parameters={{ setup: preview('secret.zip') }}
  play={async () => {
    await click('[data-archive-entry="README.md"]');
    await find('[data-archive-password-field]');
    await pause(300);
  }}
/>
