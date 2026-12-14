<script module lang="ts">
  // The project's tree in the Files panel (the app's FileTree) over the dev mocks of the approved
  // picture (`atlas`): folders open with the tab's file selected, the keys' focus on a row, the rows'
  // menu (TreeMenu) with Compress, a new file's name in place with what is wrong with it (NameBox),
  // Delete asking first, a password for a new archive (NewPasswordDialog), a low panel that scrolls,
  // and macOS.
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { choose, click, find, keys, pause, rightClick, type } from './play';
  import Pane from './Pane.svelte';

  const PANEL = '[data-files-panel]';
  const row = (path: string) => `${PANEL} [data-file-row="${path}"]`;

  /** Opens these folders of the tree, top first. */
  const unfold = async (dirs: readonly string[]) => {
    for (const dir of dirs) {
      const at = await find(row(dir));
      if (at.getAttribute('aria-expanded') !== 'true') await click(at);
      await pause(150);
    }
  };
  const OPEN = ['crates', 'crates/runtime', 'crates/runtime/src'];

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FileTree',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      covers: [
        '$lib/components/files/FileTree.svelte',
        '$lib/components/files/TreeMenu.svelte',
        '$lib/components/files/ArchiveQuestion.svelte',
      ],
    },
  });
</script>

{#snippet template(args: { width?: number; height?: number })}
  <Pane width={args.width} height={args.height}>
    <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
  </Pane>
{/snippet}

<Story
  name="Folders open"
  play={async () => {
    await unfold(OPEN);
    await click(row('crates/runtime/src/session.rs'));
    await pause(300);
  }}
/>

<Story
  name="Keys' focus"
  play={async () => {
    await unfold(['crates']);
    await click(row('Cargo.toml'));
    await keys('{ArrowUp}{ArrowUp}');
    await pause(300);
  }}
/>

<Story
  name="Rows' menu"
  play={async () => {
    await unfold(OPEN);
    await rightClick(row('crates/runtime/src/session.rs'));
    await find('[data-overlay="menu"]');
    await pause(400);
  }}
/>

<Story
  name="Compress"
  play={async () => {
    await unfold(['crates']);
    await rightClick(row('crates/runtime'));
    await choose('Compress');
    await find('[data-compress="zip"]');
    await pause(400);
  }}
/>

<Story
  name="Compress with a password"
  play={async () => {
    await unfold(['crates']);
    await rightClick(row('crates/runtime'));
    await choose('Compress');
    await click('[data-compress="locked"]');
    await type('[data-new-password-field]', 'correct horse');
    await type('[data-new-password-again]', 'correct horse');
    await pause(400);
  }}
/>

<Story
  name="A new file's name"
  play={async () => {
    await unfold(['crates']);
    await rightClick(row('crates/bridge'));
    await choose('New file');
    await find('[data-name-box] input');
    await pause(300);
    await keys('what?{Enter}');
    await pause(400);
  }}
/>

<Story
  name="Delete asks"
  play={async () => {
    await click(row('README.md'));
    await keys('{Delete}');
    await find('[role="alertdialog"], [role="dialog"]');
    await pause(400);
  }}
/>

<Story
  name="Low panel"
  args={{ height: 320 }}
  play={async () => {
    await unfold(OPEN);
    await pause(300);
  }}
/>

<Story name="Narrow" args={{ width: 240 }} play={() => unfold(OPEN)} />

<Story
  name="macOS"
  globals={{ os: 'macos' }}
  parameters={{ mocks: 'ref,os-mac' }}
  play={async () => {
    await unfold(OPEN);
    await rightClick(row('crates/runtime/src/session.rs'));
    await find('[data-overlay="menu"]');
    await pause(400);
  }}
/>
