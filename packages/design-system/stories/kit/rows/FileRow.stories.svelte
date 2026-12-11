<script module lang="ts">
  // FileRow: a changed file of a commit or of the working tree. Git's letter of each kind (a rename
  // with where it came from), its type's icon, its name and folder, the lines it gained and lost (or
  // binary), one action and the extra ones that show over its end under the pointer or the keys; a
  // grid's row; compact; its states (under the pointer, pressed, the keys' focus, chosen, an action
  // running or off with a reason); names and folders that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileRow from '../../../src/FileRow.svelte';
  import { Minus, Pencil, Plus, Undo2 } from '../../../src/icons';
  import type { FileRowProps, FileStatus } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const STATUSES = ['M', 'T', 'A', 'D', 'R', 'C', '?', '!'] as const satisfies readonly FileStatus[];
  const keep = () => undefined;
  const STAGE = { label: 'Stage', icon: Plus, onclick: keep };
  const UNSTAGE = { label: 'Unstage', icon: Minus, onclick: keep };
  const EXTRA = [
    { label: 'Edit', icon: Pencil, onclick: keep },
    { label: 'Discard', icon: Undo2, onclick: keep },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/FileRow',
    component: FileRow,
    render: template,
    args: {
      status: 'M',
      name: 'session.rs',
      path: 'crates/runtime/src',
      added: 42,
      removed: 7,
      action: STAGE,
      extra: EXTRA,
      onclick: keep,
    },
    argTypes: {
      status: { control: 'select', options: STATUSES },
      action: { control: 'object' },
      extra: { control: 'object' },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: FileRowProps)}
  <div class="w-96"><FileRow {...args} /></div>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Git's letter of each kind; a rename says where it came from. -->
<Story name="Status" asChild>
  <div class="grid w-96">
    {#each STATUSES as status (status)}
      <FileRow
        {status}
        from={status === 'R' || status === 'C' ? 'crates/runtime/src/old_session.rs' : undefined}
        name="file-{status}.ts"
        path="ui/src/lib"
        added={status === 'D' ? null : 12}
        removed={status === 'A' || status === '?' ? null : 3}
        action={STAGE}
        onclick={keep}
      />
    {/each}
  </div>
</Story>

<!-- What it counts: lines gained and lost, only one of them, none, a binary file. -->
<Story name="Counts" asChild>
  <div class="grid w-96">
    <FileRow status="M" name="both.rs" path="src" added={128} removed={64} onclick={keep} />
    <FileRow status="A" name="gained.rs" path="src" added={12} onclick={keep} />
    <FileRow status="D" name="lost.rs" path="src" removed={40} onclick={keep} />
    <FileRow status="M" name="mode-only.sh" path="scripts" onclick={keep} />
    <FileRow status="M" name="icon.png" path="static" binary added={1} removed={1} onclick={keep} />
  </div>
</Story>

<!-- Its states, the pointer's and the keys' forced: the extra actions show over the end then. -->
<Story name="States" asChild>
  <div class="grid w-96">
    <FileRow status="M" name="rest.rs" path="src" added={4} action={STAGE} extra={EXTRA} onclick={keep} />
    <FileRow
      status="M"
      name="hover.rs"
      path="src"
      added={4}
      action={STAGE}
      extra={EXTRA}
      onclick={keep}
      data-force="hover"
    />
    <FileRow
      status="M"
      name="pressed.rs"
      path="src"
      added={4}
      action={STAGE}
      onclick={keep}
      data-force="hover active"
    />
    <FileRow
      status="M"
      name="keys.rs"
      path="src"
      added={4}
      action={STAGE}
      onclick={keep}
      data-force-on="[data-row-open]"
      data-force="focus-visible"
    />
    <FileRow status="M" name="chosen.rs" path="src" added={4} action={UNSTAGE} selected onclick={keep} />
    <FileRow
      status="M"
      name="staging.rs"
      path="src"
      added={4}
      action={{ ...STAGE, busy: true }}
      onclick={keep}
    />
    <FileRow
      status="M"
      name="locked.rs"
      path="src"
      added={4}
      action={{ ...STAGE, why: 'A merge is in progress' }}
      onclick={keep}
    />
  </div>
</Story>

<!-- Without an action, with extra ones alone; compact, as a tree's rows. -->
<Story name="Actions and compact" asChild>
  <Rows>
    <Row name="no action">
      <div class="grid w-96">
        <FileRow status="M" name="lib.rs" path="src" added={3} removed={1} onclick={keep} />
        <FileRow
          status="M"
          name="main.rs"
          path="src"
          added={3}
          extra={EXTRA}
          onclick={keep}
          data-force="hover"
        />
      </div>
    </Row>
    <Row name="compact">
      <div class="grid w-96">
        <FileRow status="M" name="lib.rs" path="src" added={3} removed={1} compact onclick={keep} />
        <FileRow status="A" name="new.rs" path="src" added={30} compact selected onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- A grid whose rows are selected: each row a `row`, its button and actions `gridcell`s. -->
<Story name="Grid" asChild>
  <div role="grid" aria-label="Changes" aria-multiselectable="true" class="grid w-96">
    <FileRow
      grid
      tab={-1}
      status="M"
      name="session.rs"
      path="crates/runtime/src"
      added={42}
      removed={7}
      label="session.rs, crates/runtime/src, modified, 42 added, 7 removed"
      action={STAGE}
      extra={EXTRA}
      selected
      onclick={keep}
    />
    <FileRow
      grid
      tab={-1}
      status="A"
      name="transcript.rs"
      path="crates/runtime/src"
      added={120}
      label="transcript.rs, crates/runtime/src, added, 120 added"
      action={STAGE}
      onclick={keep}
    />
  </div>
</Story>

<!-- In a card (its sides a card's), and where the room is short: the folder gives way first, from its
     start, then the name. -->
<Story name="Long names and narrow" asChild>
  <Rows>
    <Row name="in a card">
      <Card>
        <FileRow status="M" name="session.rs" path="crates/runtime/src" added={4} onclick={keep} />
        <FileRow status="A" name="transcript.rs" path="crates/runtime/src" added={9} onclick={keep} />
      </Card>
    </Row>
    <Row name="300 px">
      <div class="grid w-[300px]">
        <FileRow
          status="M"
          name="session.rs"
          path="crates/runtime/src/some/very/deep/folder/inside"
          added={42}
          removed={7}
          action={STAGE}
          onclick={keep}
        />
        <FileRow
          status="M"
          name="a-file-with-a-name-far-too-long-for-its-row.ts"
          path="ui/src/lib/components"
          added={1234}
          removed={567}
          action={STAGE}
          extra={EXTRA}
          onclick={keep}
          data-force="hover"
        />
      </div>
    </Row>
  </Rows>
</Story>
