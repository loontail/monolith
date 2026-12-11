<script module lang="ts">
  // StateMark: what a chat, an agent or a tool is doing. A spinner works, amber needs the user, green
  // is a new result or done, red failed, a ring is known but idle, a filled grey dot is off, and
  // `none` draws nothing. Each has a name (its tooltip); a caller may give another one. Its sizes:
  // `md` in a row, `badge` on an avatar, `lg` alone.
  import { defineMeta } from '@storybook/svelte-vite';
  import StateMark from '../../../src/StateMark.svelte';
  import type { MarkState } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const STATES = [
    'working',
    'needsYou',
    'result',
    'done',
    'failed',
    'stopped',
    'available',
    'off',
    'none',
  ] as const satisfies readonly MarkState[];
  const SIZES = ['md', 'badge', 'lg'] as const;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StateMark',
    component: StateMark,
    args: { state: 'needsYou', size: 'md' },
    argTypes: {
      state: { control: 'select', options: STATES },
      size: { control: 'inline-radio', options: SIZES },
      label: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<!-- Every state in every size; the row's name is the state, its tooltip the mark's own name. -->
<Story name="States and sizes" asChild>
  <Rows>
    {#each STATES as state (state)}
      <Row name={state}>
        {#each SIZES as size (size)}
          <span class="grid size-6 place-items-center"><StateMark {state} {size} /></span>
        {/each}
      </Row>
    {/each}
  </Rows>
</Story>

<!-- In a row before its words, as a list has it; one named otherwise than its state. -->
<Story name="In rows" asChild>
  <div class="grid w-[320px] gap-1">
    {#each [['working', 'Trace how a session starts'], ['needsYou', 'Run cargo test -p bridge?'], ['done', 'Draft the fix'], ['failed', 'Check resize callers'], ['stopped', 'Nightly audit'], ['available', 'code-review'], ['off', 'deploy']] as const as [state, title] (title)}
      <span class="flex h-row items-center gap-icon">
        <StateMark {state} />
        <span class="min-w-0 truncate">{title}</span>
      </span>
    {/each}
    <span class="flex h-row items-center gap-icon">
      <StateMark state="failed" label="Interrupted: Monolith closed during its turn" />
      <span class="min-w-0 truncate">A chat that was cut off</span>
    </span>
  </div>
</Story>
