<script module lang="ts">
  // A file's tab (the app's FileTab) over the dev mocks of the approved picture (`ref`): the header
  // (FileHeader) with the file's name, its folders and the pills of its modes; under it the text in
  // Edit (FileEdit, the editor CodeEditor, the status line FileStatus), Blame (FileBlame), History
  // (FileLog), a Diff (FileDiff) and a Markdown file's Preview (FilePreview). Then the strips
  // (FileStrip) a file can have, an unsaved new file, a narrow tab, and macOS. The popover of the
  // name, the text's menu, the find bar and Compare have stories of their own.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import { layout } from '$lib/stores';
  import Sheet from './Sheet.svelte';
  import { openSetup, save, typeAtEnd, type TabContext } from './tabs';
  import { find, pause } from './play';

  /** The Rust file of the picture, and other files of its projects. */
  const SESSION = 'atlas/crates/runtime/src/session.rs';
  const SVELTE = 'web-admin/src/lib/UsagePane.svelte';
  const CRLF = 'web-admin/scripts/deploy.ps1';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FileTab',
    component: FileTab,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      covers: [
        '$lib/components/file/FileHeader.svelte',
        '$lib/components/file/FileStrip.svelte',
        '$lib/components/file/FileEdit.svelte',
        '$lib/components/file/CodeEditor.svelte',
        '$lib/components/file/FileStatus.svelte',
        '$lib/components/file/FileBlame.svelte',
        '$lib/components/file/FileLog.svelte',
        '$lib/components/file/FileDiff.svelte',
        '$lib/components/file/FilePreview.svelte',
      ],
    },
  });

  /** The text is on screen. */
  const text = async () => {
    await find('[data-file-tab] .cm-content');
    await pause(300);
  };
  /** The strip `id` is on screen. */
  const strip = (id: string) => async () => {
    await find(`[data-file-strip="${id}"]`);
    await pause(300);
  };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Edit" parameters={{ setup: openSetup(SESSION, 'edit') }} play={text} />

<Story name="Edit, a Svelte file" parameters={{ setup: openSetup(SVELTE, 'edit') }} play={text} />

<Story name="Edit, Windows line breaks" parameters={{ setup: openSetup(CRLF, 'edit') }} play={text} />

<Story
  name="Blame"
  parameters={{ setup: openSetup(SESSION, 'blame') }}
  play={async () => {
    await find('[data-file-tab] [data-git-blame-who]');
    await pause(300);
  }}
/>

<Story
  name="History"
  parameters={{ setup: openSetup(SESSION, 'history') }}
  play={async () => {
    await find('[data-file-history] [data-git-history-row]');
    await pause(300);
  }}
/>

<Story
  name="Diff"
  parameters={{ setup: openSetup(SESSION, 'diff') }}
  play={async () => {
    await find('[data-file-tab] [data-git-diff]');
    await pause(400);
  }}
/>

<Story
  name="Preview of Markdown"
  parameters={{ setup: openSetup('atlas/README.md') }}
  play={async () => {
    await find('[data-file-preview="markdown"]');
    await pause(300);
  }}
/>

<!-- Git tracks nothing here: neither Blame nor History. -->
<Story
  name="No repository"
  parameters={{ mocks: 'ref,git-none', setup: openSetup(SESSION, 'edit') }}
  play={text}
/>

<Story
  name="Language server starting"
  parameters={{ mocks: 'ref,lang-starting', setup: openSetup(SESSION, 'edit') }}
  play={text}
/>

<Story
  name="Language server failed"
  parameters={{ mocks: 'ref,lang-crashed', setup: openSetup(SESSION, 'edit') }}
  play={text}
/>

<Story
  name="Strip: not read whole"
  parameters={{ mocks: 'ref,file-lossy', setup: openSetup(SESSION, 'edit') }}
  play={strip('lossy')}
/>

<Story
  name="Strip: agents read it"
  parameters={{ mocks: 'ref,mcp-file', setup: openSetup('atlas/.mcp.json', 'edit') }}
  play={strip('guarded')}
/>

<Story
  name="Strip: a link"
  parameters={{ mocks: 'ref,file-linked', setup: openSetup(SESSION, 'edit') }}
  play={strip('linked')}
/>

<Story
  name="Strip: too large"
  parameters={{ mocks: 'ref,file-large', setup: openSetup(SESSION) }}
  play={strip('large')}
/>

<Story
  name="Strip: edits from last time"
  parameters={{ mocks: `ref,draft:${SESSION}`, setup: openSetup(SESSION, 'edit') }}
  play={strip('restored')}
/>

<Story
  name="Strip: changed on disk"
  parameters={{ mocks: `ref,draft:${SESSION},draft-stale`, setup: openSetup(SESSION, 'edit') }}
  play={strip('changed')}
/>

<Story
  name="Strip: deleted on disk"
  parameters={{ mocks: 'ref,file-deleted', setup: openSetup(SESSION, 'edit') }}
  play={async () => {
    await typeAtEnd();
    await strip('deleted')();
  }}
/>

<Story
  name="Strip: read-only"
  parameters={{ mocks: 'ref,file-readonly', setup: openSetup(SESSION, 'edit') }}
  play={async () => {
    await typeAtEnd();
    await save();
    await strip('readOnly')();
  }}
/>

<Story
  name="Strip: not saved"
  parameters={{ mocks: 'ref,write-fails', setup: openSetup(SESSION, 'edit') }}
  play={async () => {
    await typeAtEnd();
    await save();
    await strip('notSaved')();
  }}
/>

<Story
  name="Cannot be read"
  parameters={{ mocks: 'ref,file-unreadable', setup: openSetup(SESSION, 'edit') }}
  play={async () => {
    await find('[data-file-edit="failed"] [data-cannot-show]');
    await pause(300);
  }}
/>

<Story
  name="Unsaved new file"
  parameters={{
    setup: async () => ({ tab: layout.openUntitled('atlas') }),
  }}
  play={text}
/>

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: openSetup(SESSION, 'edit') }} play={text} />

<Story
  name="Narrowest"
  args={{ width: 300 }}
  parameters={{ setup: openSetup(SESSION, 'edit') }}
  play={text}
/>

<Story
  name="macOS"
  globals={{ os: 'macos' }}
  parameters={{ mocks: 'ref,os-mac', setup: openSetup(SESSION, 'edit') }}
  play={text}
/>
