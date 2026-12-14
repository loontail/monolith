<script module lang="ts">
  // What the language servers show over a file: the code actions at the caret (CodeActionMenu), the
  // preview of an edit before Apply (EditPreviewDialog), a server's own output (OutputDialog), its
  // hover text (HoverCard), and "Start rust-analyzer?" for a server whose program lies in the folder
  // (ServerReview, from the file's strip in the window).
  import { defineMeta } from '@storybook/svelte-vite';
  import { userEvent } from 'storybook/test';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import CodeActionMenu from '$lib/components/workspace/lsp/CodeActionMenu.svelte';
  import EditPreviewDialog from '$lib/components/workspace/lsp/EditPreviewDialog.svelte';
  import HoverCard from '$lib/components/workspace/lsp/HoverCard.svelte';
  import OutputDialog from '$lib/components/workspace/lsp/OutputDialog.svelte';
  import type { EditPlan, PlannedFile } from '$lib/workspace/lsp/edits';
  import type { CodeAction } from '$lib/workspace/lsp/protocol';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';
  import { find, withLook } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/LanguageServers',
    component: EditPreviewDialog,
    parameters: { frame: 'bare', mocks: 'ref', start: false },
  });

  const ACTIONS: CodeAction[] = [
    { title: 'Replace `expect` with `?`', isPreferred: true },
    { title: 'Import `std::io::Result`' },
    { title: 'Extract into a function' },
    { title: 'Inline the variable', disabled: { reason: 'The variable is used more than once' } },
    { title: 'Convert to a match expression with every arm the enum has, in the order it declares them' },
  ];

  /** A file of the plan: its lines before and after. */
  function file(display: string, rows: [number, string, string][], more = 0): PlannedFile {
    const edit = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '' };
    return {
      uri: `file:///C:/src/atlas/${display}`,
      resolved: {
        target: { scope: { kind: 'project', id: 'atlas' }, base: 'C:\\src\\atlas', path: display },
        rootId: 'atlas',
        display,
      },
      edits: Array.from({ length: rows.length + more }, () => edit),
      preview: rows.map(([line, before, after]) => ({ line, before, after })),
      source: { kind: 'disk' } as PlannedFile['source'],
    };
  }

  const RENAME: EditPlan = {
    label: 'Rename to clamp_size',
    count: 4,
    files: [
      file('crates/runtime/src/session.rs', [
        [42, '    let size = size_for(cols, rows);', '    let size = clamp_size(cols, rows);'],
        [88, 'fn size_for(cols: u16, rows: u16) -> Size {', 'fn clamp_size(cols: u16, rows: u16) -> Size {'],
      ]),
      file('crates/runtime/tests/resize.rs', [
        [
          12,
          '    assert_eq!(size_for(2000, 10).cols, 1000);',
          '    assert_eq!(clamp_size(2000, 10).cols, 1000);',
        ],
        [
          19,
          '    assert_eq!(size_for(10, 900).rows, 500);',
          '    assert_eq!(clamp_size(10, 900).rows, 500);',
        ],
      ]),
    ],
  };
  const ONE: EditPlan = {
    label: 'Replace `expect` with `?`',
    count: 1,
    files: [
      file('crates/runtime/src/session.rs', [
        [57, '    let pty = open().expect("pty");', '    let pty = open()?;'],
      ]),
    ],
  };

  const HOVER = [
    '```rust',
    'pub fn clamp_size(cols: u16, rows: u16) -> Size',
    '```',
    '',
    'The size the pseudo console takes: at most **1000 × 500**. See [the host](https://example.com/conpty).',
    '',
    '<b>Raw HTML stays text.</b>',
  ].join('\n');

  const OUTPUT = [
    '[ERROR rust_analyzer::reload] failed to load workspace: cargo metadata exited with an error',
    '    Updating crates.io index',
    'error: failed to get `serde` as a dependency of package `runtime v0.4.0`',
  ].join('\n');
</script>

<Story
  name="Code actions at the caret"
  parameters={{
    setup: async () => {
      void lspUi.pick({ x: 240, y: 160 }, ACTIONS);
      return {};
    },
  }}
>
  {#snippet template()}
    <div class="h-screen"><CodeActionMenu /></div>
  {/snippet}
</Story>

<Story
  name="The preview of a rename"
  parameters={{
    setup: async () => {
      void lspUi.ask(RENAME);
      return {};
    },
  }}
>
  {#snippet template()}
    <div class="h-screen"><EditPreviewDialog /></div>
  {/snippet}
</Story>

<Story
  name="The preview of one change"
  parameters={{
    setup: async () => {
      void lspUi.ask(ONE);
      return {};
    },
  }}
>
  {#snippet template()}
    <div class="h-screen"><EditPreviewDialog /></div>
  {/snippet}
</Story>

<Story
  name="A server's output"
  parameters={{
    setup: async () => {
      lspUi.output = {
        name: 'rust-analyzer',
        text: OUTPUT,
        messages: [
          { type: 1, text: 'rust-analyzer failed to load workspace' },
          { type: 2, text: 'Proc-macro server is not available' },
        ],
      };
      return {};
    },
  }}
>
  {#snippet template()}
    <div class="h-screen"><OutputDialog /></div>
  {/snippet}
</Story>

<Story
  name="A server's output, empty"
  parameters={{
    setup: async () => {
      lspUi.output = { name: 'basedpyright', text: '', messages: [] };
      return {};
    },
  }}
>
  {#snippet template()}
    <div class="h-screen"><OutputDialog /></div>
  {/snippet}
</Story>

<Story name="Hover text" parameters={{ frame: 'island' }}>
  {#snippet template()}
    <div class="w-[480px] rounded-lg border border-line p-3"><HoverCard markdown={HOVER} /></div>
  {/snippet}
</Story>

<Story
  name="Start a server of the folder?"
  parameters={{
    mocks: 'ref,open:working,tabs:file=atlas/crates/runtime/src/session.rs,lang-local',
    setup: withLook(),
    covers: ['$lib/components/workspace/lsp/ServerReview.svelte'],
  }}
  play={async () => {
    await userEvent.click(await find('[data-strip-do="review"]', 15_000));
    await find('[data-lsp-review] [data-lsp-program]');
  }}
>
  {#snippet template()}
    <AppShell />
  {/snippet}
</Story>
