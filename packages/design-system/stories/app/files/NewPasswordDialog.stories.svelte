<script module lang="ts">
  // A new password for an archive, typed twice in Monolith's own dialog (the app's NewPasswordDialog):
  // Compress with a password (a zip or a 7z, each with the name the new archive gets; a 7z can hide
  // its names too), an archive's password set or changed, and two passwords that differ.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import NewPasswordDialog from '$lib/components/files/NewPasswordDialog.svelte';
  import { click, find, pause, type } from './play';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/NewPasswordDialog',
    component: NewPasswordDialog,
    args: {
      open: true,
      title: 'Compress runtime with a password',
      formats: [
        { format: 'zip', name: 'runtime.zip' },
        { format: 'sevenZ', name: 'runtime.7z' },
      ],
      confirm: 'Compress',
      onsubmit: fn(),
      oncancel: fn(),
    },
    parameters: { mocks: 'ref', start: false },
  });
</script>

<Story name="Compress" />

<Story
  name="Compress as 7z"
  play={async () => {
    await click(
      await find('[data-new-password] [role="radio"]:nth-of-type(2), [data-new-password] [value="sevenZ"]'),
    );
    await pause(300);
  }}
/>

<Story
  name="Set a password"
  args={{
    title: 'Set a password for source.zip',
    formats: undefined,
    format: 'zip',
    confirm: 'Set password',
  }}
/>

<Story
  name="Change a 7z's password"
  args={{
    title: 'Change the password of backup.7z',
    formats: undefined,
    format: 'sevenZ',
    names: false,
    confirm: 'Change password',
  }}
/>

<Story
  name="They differ"
  args={{
    title: 'Set a password for source.zip',
    formats: undefined,
    format: 'zip',
    confirm: 'Set password',
  }}
  play={async () => {
    await type('[data-new-password-field]', 'correct horse');
    await type('[data-new-password-again]', 'correct hors');
    await click('[data-new-password] button[type="submit"]');
    await pause(300);
  }}
/>
