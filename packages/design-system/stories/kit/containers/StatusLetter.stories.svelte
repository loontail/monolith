<script module lang="ts">
  // StatusLetter: Git's letter for what happened to a file, in the colours of what changed. An
  // untracked file shows as the added one it will be; a conflict is an error. A renamed or copied
  // one says where it came from in its tooltip and description.
  import { defineMeta } from '@storybook/svelte-vite';
  import StatusLetter from '../../../src/StatusLetter.svelte';
  import type { FileStatus } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const STATUSES = ['M', 'T', 'A', '?', 'D', 'R', 'C', '!'] as const satisfies readonly FileStatus[];
  const NAMES: Record<FileStatus, string> = {
    M: 'modified',
    T: 'type changed',
    A: 'added',
    '?': 'untracked',
    D: 'deleted',
    R: 'renamed',
    C: 'copied',
    '!': 'conflict',
  };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StatusLetter',
    component: StatusLetter,
    args: { status: 'M' },
    argTypes: {
      status: { control: 'select', options: STATUSES },
      from: { control: 'text' },
      to: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="Every status" asChild>
  <Rows>
    {#each STATUSES as status (status)}
      <Row name="{status} {NAMES[status]}">
        <span class="flex items-center gap-icon">
          <StatusLetter {status} />
          <span>session.rs</span>
          <span class="text-muted">crates/runtime/src</span>
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Moved: with only `from`, that is the tooltip; with both, "from … to …". -->
<Story name="Renamed and copied" asChild>
  <Rows>
    <Row name="renamed">
      <StatusLetter status="R" from="crates/pty/src/old.rs" to="crates/pty/src/resize.rs" />
      <span>resize.rs</span>
    </Row>
    <Row name="copied">
      <StatusLetter status="C" from="docs/template.md" />
      <span>notes.md</span>
    </Row>
  </Rows>
</Story>
