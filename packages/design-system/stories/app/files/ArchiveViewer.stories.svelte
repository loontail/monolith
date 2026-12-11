<script module lang="ts">
  // An archive's Preview (the app's ArchiveViewer) in its file's tab, over the dev mocks' `previews`:
  // its overview (ArchiveOverview), an entry in its own viewer (ArchiveEntryView: text as read-only
  // code, ReadOnlyCode; Markdown; a picture; a workbook), a 7z, a signed package that takes no files,
  // the rows' menu (ArchiveTreeMenu), Rename in place (NameBox), Extract all with its question
  // (ArchiveQuestion), a password set from the header's menu (NewPasswordDialog), and the password a
  // 7z asks for as it opens (ArchivePasswordDialog). What a question's answer runs takes the user's
  // own click (a click of a story's `play` is not one), so the card of how it went has its own story
  // (ArchiveCard).
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ArchivePasswordDialog from '$lib/components/files/ArchivePasswordDialog.svelte';
  import { choose, click, find, nth, pause, rightClick, type } from './play';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ArchiveViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: [
        '$lib/components/viewers/ArchiveViewer.svelte',
        '$lib/components/viewers/ArchiveOverview.svelte',
        '$lib/components/viewers/ArchiveEntryView.svelte',
        '$lib/components/viewers/ReadOnlyCode.svelte',
        '$lib/components/files/ArchiveTreeMenu.svelte',
      ],
    },
  });

  /** Opens the folders of an entry of the archive's tree and picks it; waits for `wait`. */
  const pick = (path: string, wait: string) => async () => {
    await find('[data-archive-entry]');
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const folder = await find(`[data-archive-entry="${parts.slice(0, i).join('/')}"]`);
      if (folder.getAttribute('aria-expanded') !== 'true') await click(folder);
      await pause(150);
    }
    await click(`[data-archive-entry="${path}"]`);
    await find(wait);
    await pause(300);
  };

  /** The menu beside Extract all in the file's header. */
  const headMenu = async () => {
    await click(await nth('[data-file-head-action] button', 1));
    await pause(300);
  };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ArchivePasswordDialog />
{/snippet}

<Story name="Overview" parameters={{ setup: preview('source.zip') }} />

<Story
  name="A text entry"
  parameters={{ setup: preview('source.zip') }}
  play={pick('src/main.rs', '[data-archive-entry-view="text"] [data-read-only-code] .cm-content')}
/>

<Story
  name="A Markdown entry"
  parameters={{ setup: preview('source.zip') }}
  play={pick('README.md', '[data-archive-entry-view="markdown"] article')}
/>

<Story
  name="A picture entry"
  parameters={{ setup: preview('source.zip') }}
  play={pick('assets/logo.svg', '[data-archive-entry-view="svg"] img')}
/>

<Story
  name="A workbook entry"
  parameters={{ setup: preview('source.zip') }}
  play={pick('docs/report.xlsx', '[data-archive-entry-view="data"] [role="gridcell"]')}
/>

<Story
  name="A 7z"
  parameters={{ setup: preview('backup.7z') }}
  play={pick('backup/src/main.rs', '[data-archive-entry-view="text"] [data-read-only-code] .cm-content')}
/>

<!-- Read-only in the header, a note at the bottom, no place to drop files. -->
<Story name="Signed package" parameters={{ setup: preview('tool.jar') }} />

<Story
  name="Rows' menu"
  parameters={{ setup: preview('source.zip') }}
  play={async () => {
    await rightClick('[data-archive-entry="src"]');
    await find('[role="menuitem"]');
    await pause(300);
  }}
/>

<Story
  name="Rename in place"
  parameters={{ setup: preview('source.zip') }}
  play={async () => {
    await rightClick('[data-archive-entry="README.md"]');
    await choose('Rename');
    await find('[data-name-box] input');
    await pause(400);
  }}
/>

<Story
  name="Extract all asks"
  parameters={{ setup: preview('source.zip') }}
  play={async () => {
    await click('[data-file-head-action] button');
    await find('[data-clash-dialog]');
    await pause(300);
  }}
/>

<Story
  name="Set a password"
  parameters={{ setup: preview('source.zip') }}
  play={async () => {
    await find('[data-archive-entry]');
    await headMenu();
    await click('[data-archive-lock="set"]');
    await type('[data-new-password-field]', 'correct horse');
    await type('[data-new-password-again]', 'correct hors');
    await click('[data-new-password] button[type="submit"]');
    await pause(300);
  }}
/>

<Story
  name="Password asked"
  parameters={{ setup: preview('vault.7z') }}
  play={async () => {
    await type('[data-archive-password-field]', 'wrong{Enter}');
    await pause(500);
  }}
/>

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('source.zip') }} />
