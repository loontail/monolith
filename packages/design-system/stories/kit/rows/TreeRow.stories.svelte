<script module lang="ts">
  // TreeRow: a folder or a file of a tree (the Files panel, a commit's files as a tree). Its depth, a
  // folder open and shut, Git's status of each kind (on its name, or plain), unsaved edits, an ignored
  // file, a folder whose children are read, a drag over the tree, the name box in its place, and its
  // states: under the pointer, pressed, chosen, the tree's focus, the keys' ring; flush in a card;
  // names that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import { GitBranch } from '../../../src/icons';
  import TreeRow from '../../../src/TreeRow.svelte';
  import type { FileStatus, TreeRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const STATUSES = ['M', 'T', 'A', 'D', 'R', 'C', '?', '!'] as const satisfies readonly FileStatus[];
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/TreeRow',
    component: TreeRow,
    render: template,
    args: { depth: 1, kind: 'file', name: 'session.rs', status: 'M', onclick: keep },
    argTypes: {
      kind: { control: 'inline-radio', options: ['file', 'folder'] },
      status: { control: 'select', options: [null, ...STATUSES] },
      inset: { control: 'inline-radio', options: [8, 10] },
      drop: { control: 'select', options: [null, 'target', 'inside', 'moving'] },
      depth: { control: { type: 'number', min: 0, max: 8 } },
      icon: { control: false },
      edit: { control: false },
      trailing: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: TreeRowProps)}
  <div class="w-72" role="tree" aria-label="Files"><TreeRow {...args} /></div>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A tree as the Files panel draws it. -->
<Story name="A tree" asChild>
  <div class="grid w-72" role="tree" aria-label="Files">
    <TreeRow depth={0} kind="folder" name="crates" open status="M" onclick={keep} />
    <TreeRow depth={1} kind="folder" name="runtime" open status="M" onclick={keep} />
    <TreeRow depth={2} kind="folder" name="src" open status="A" onclick={keep} />
    <TreeRow depth={3} kind="file" name="session.rs" status="M" selected onclick={keep} />
    <TreeRow depth={3} kind="file" name="transcript.rs" status="A" onclick={keep} />
    <TreeRow depth={3} kind="file" name="old_store.rs" status="D" onclick={keep} />
    <TreeRow depth={3} kind="file" name="lib.rs" dirty onclick={keep} />
    <TreeRow depth={2} kind="folder" name="tests" onclick={keep} />
    <TreeRow depth={1} kind="folder" name="target" ignored onclick={keep} />
    <TreeRow depth={0} kind="folder" name="docs" busy open onclick={keep} />
    <TreeRow depth={0} kind="file" name="package.json" onclick={keep} />
    <TreeRow depth={0} kind="file" name="README.md" status="?" onclick={keep} />
  </div>
</Story>

<!-- Git's status of each kind: on the name, plain (the letter alone), on a folder a dot. -->
<Story name="Status" asChild>
  <Rows>
    <Row name="on the name">
      <div class="grid w-56" role="tree" aria-label="Status">
        {#each STATUSES as status (status)}
          <TreeRow depth={0} kind="file" name="file-{status}.ts" {status} onclick={keep} />
        {/each}
      </div>
    </Row>
    <Row name="plain">
      <div class="grid w-56" role="tree" aria-label="Plain">
        {#each STATUSES as status (status)}
          <TreeRow depth={0} kind="file" name="file-{status}.ts" {status} plain onclick={keep} />
        {/each}
      </div>
    </Row>
    <Row name="folders">
      <div class="grid w-56" role="tree" aria-label="Folders">
        <TreeRow depth={0} kind="folder" name="changed" status="M" onclick={keep} />
        <TreeRow depth={0} kind="folder" name="added" status="A" onclick={keep} />
        <TreeRow depth={0} kind="folder" name="unsaved" dirty onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Each state, the pointer's and the keys' forced. -->
<Story name="States" asChild>
  <div class="grid w-72" role="tree" aria-label="States">
    <TreeRow depth={0} kind="file" name="Rest.ts" onclick={keep} />
    <TreeRow depth={0} kind="file" name="Hover.ts" onclick={keep} data-force="hover" />
    <TreeRow depth={0} kind="file" name="Pressed.ts" onclick={keep} data-force="hover active" />
    <TreeRow depth={0} kind="file" name="Keys.ts" onclick={keep} data-force="focus-visible" />
    <TreeRow depth={0} kind="file" name="Chosen.ts" selected onclick={keep} />
    <TreeRow depth={0} kind="file" name="Chosen, hover.ts" selected onclick={keep} data-force="hover" />
    <TreeRow depth={0} kind="file" name="Tree's focus.ts" focused onclick={keep} />
    <TreeRow depth={0} kind="file" name="Ignored.ts" ignored onclick={keep} />
    <TreeRow depth={0} kind="file" name="Ignored, chosen.ts" ignored selected onclick={keep} />
    <TreeRow depth={0} kind="folder" name="Reading" busy onclick={keep} />
    <TreeRow depth={0} kind="folder" name="Own icon" icon={GitBranch} onclick={keep} />
  </div>
</Story>

<!-- Something dragged over the tree: the folder it drops into ringed, what is in it tinted, what is
     dragged dimmed. -->
<Story name="Drag and drop" asChild>
  <div class="grid w-72" role="tree" aria-label="Drop">
    <TreeRow depth={0} kind="folder" name="src" open drop="target" onclick={keep} />
    <TreeRow depth={1} kind="file" name="main.ts" drop="inside" onclick={keep} />
    <TreeRow depth={1} kind="file" name="lib.ts" drop="inside" onclick={keep} />
    <TreeRow depth={0} kind="file" name="moved.ts" drop="moving" onclick={keep} />
  </div>
</Story>

<!-- Named anew: the name box stands in its place, over the rows after it. -->
<Story name="Naming" asChild>
  <div class="grid w-72" role="tree" aria-label="Naming">
    <TreeRow depth={0} kind="file" name="new.ts" onclick={keep}>
      {#snippet edit()}
        <input
          class="h-6 min-w-0 flex-1 rounded-xs border border-edge-focus surface-card px-1.5 text-row"
          value="new-name.ts"
          aria-label="Name"
        />
      {/snippet}
    </TreeRow>
    <TreeRow depth={0} kind="file" name="after.ts" onclick={keep} />
  </div>
</Story>

<!-- In a card: flush with it, the chosen one a band across it; inset 10 for the Files panel. -->
<Story name="Flush and inset" asChild>
  <Rows>
    <Row name="flush">
      <Card width={280}>
        <div role="tree" aria-label="Flush">
          <TreeRow depth={0} kind="folder" name="src" open flush onclick={keep} />
          <TreeRow depth={1} kind="file" name="main.ts" status="M" flush selected onclick={keep} />
          <TreeRow depth={1} kind="file" name="lib.ts" flush onclick={keep} />
        </div>
      </Card>
    </Row>
    <Row name="inset 10">
      <div class="grid w-72" role="tree" aria-label="Inset">
        <TreeRow depth={0} kind="folder" name="src" open inset={10} onclick={keep} />
        <TreeRow depth={1} kind="file" name="main.ts" status="M" inset={10} selected onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Names that do not fit, deep in a narrow tree. -->
<Story name="Long names" asChild>
  <div class="grid w-48" role="tree" aria-label="Long">
    <TreeRow depth={0} kind="folder" name="a-folder-with-a-long-name" open onclick={keep} />
    <TreeRow
      depth={4}
      kind="file"
      name="a-file-deep-in-the-tree-with-a-long-name.ts"
      status="M"
      onclick={keep}
    />
    <TreeRow depth={1} kind="file" name="unsaved-and-long-named-file.ts" dirty onclick={keep} />
  </div>
</Story>
