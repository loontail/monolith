<script module lang="ts">
  // RefPill: a branch or a tag at its commit, by its kind's colour: HEAD's branch (bold, a check), a
  // local one, one checked out in another worktree, a remote's alone, a tag. After the name, where
  // the branch is: here, on its remote, in another worktree. On the graph it takes its commit line's
  // colour (`lane`); off what Find keeps, a grey outline. With `onclick` it answers the pointer.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefPill from '../../../src/RefPill.svelte';
  import type { RefPillProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const KINDS = [
    'head',
    'local',
    'worktree',
    'remote',
    'tag',
  ] as const satisfies readonly RefPillProps['kind'][];
  /** Colours of the graph's lines, as the graph gives them. */
  const LANES = [0, 2, 5, 6, 9].map((n) => `var(--lane-${n})`);
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/RefPill',
    component: RefPill,
    args: {
      kind: 'head',
      name: 'main',
      current: true,
      places: { local: true, remote: true },
      tip: 'In sync with origin/main',
    },
    argTypes: {
      kind: { control: 'inline-radio', options: KINDS },
      name: { control: 'text' },
      places: { control: 'object' },
      lane: { control: 'object' },
      tip: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="Kinds" asChild>
  <Rows>
    {#each KINDS as kind (kind)}
      <Row name={kind}>
        <RefPill {kind} name={kind === 'tag' ? 'v0.4.0' : kind === 'remote' ? 'main' : 'task/usage-ring'} />
      </Row>
    {/each}
    <Row name="current">
      <RefPill kind="head" name="main" current />
    </Row>
    <Row name="detached">
      <RefPill kind="head" name="HEAD" detached tip="HEAD at 9f3c2a1, on no branch" />
    </Row>
  </Rows>
</Story>

<!-- Where the branch is, after its name: here, on its remote, in another worktree. -->
<Story name="Places" asChild>
  <Rows>
    <Row name="head">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        tip="In sync with origin/main"
      />
      <RefPill kind="head" name="main" current places={{ local: true }} tip="2 to push to origin/main" />
    </Row>
    <Row name="local">
      <RefPill kind="local" name="task/usage-ring" places={{ local: true, remote: true }} />
      <RefPill kind="local" name="fix/flake" places={{ local: true }} />
    </Row>
    <Row name="worktree">
      <RefPill kind="worktree" name="task/git-hunks" places={{ local: true, worktree: true }} />
      <RefPill kind="worktree" name="task/all" places={{ local: true, worktree: true, remote: true }} />
    </Row>
    <Row name="remote">
      <RefPill
        kind="remote"
        name="fix/flaky-migration"
        places={{ remote: true }}
        tip="origin/fix/flaky-migration"
      />
    </Row>
  </Rows>
</Story>

<!-- On the graph, in its line's colour; and off what Find keeps. -->
<Story name="On the graph" asChild>
  <Rows>
    {#each KINDS as kind, i (kind)}
      <Row name={kind}>
        <RefPill
          {kind}
          name={kind === 'tag' ? 'v0.4.0' : 'main'}
          current={kind === 'head'}
          places={kind === 'tag' ? undefined : { local: kind !== 'remote', remote: true }}
          lane={{ line: LANES[i] ?? 'var(--lane-0)' }}
        />
        <RefPill
          {kind}
          name={kind === 'tag' ? 'v0.4.0' : 'main'}
          current={kind === 'head'}
          places={kind === 'tag' ? undefined : { local: kind !== 'remote', remote: true }}
          lane="off"
        />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- One that does something when clicked: under the pointer, pressed. -->
<Story name="Clickable states" asChild>
  <Rows>
    {#each KINDS as kind (kind)}
      <Row name={kind}>
        <RefPill {kind} name="Rest" places={{ remote: true }} onclick={nothing} />
        <RefPill {kind} name="Hover" places={{ remote: true }} onclick={nothing} data-force="hover" />
        <RefPill
          {kind}
          name="Pressed"
          places={{ remote: true }}
          onclick={nothing}
          data-force="hover active"
        />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- What runs on it (`live`): a spinner where its check stands, in its cloud's place (what goes to
     or comes from its remote) or before a paler name (it goes away); with a percent it shades
     itself up to it, a line along its foot and the figure in its tail; × in the tail under the
     pointer where it can be stopped (`oncancel`). Done: one ring that spreads and goes, the commits a
     fetch brought in its tail for a moment. Failed: a red rim and an alert before its name. -->
<Story name="What runs on it" asChild>
  <Rows>
    <Row name="running">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'running', how: 'pill', percent: null, label: 'Committing' }}
      />
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'running', how: 'cloud', percent: null, label: 'Pushing to origin' }}
      />
      <RefPill
        kind="local"
        name="fix/flake"
        places={{ local: true }}
        live={{ state: 'running', how: 'leave', percent: null, label: 'Deleting' }}
      />
    </Row>
    <Row name="percent">
      {#each [12, 48, 90] as percent (percent)}
        <RefPill
          kind="head"
          name="main"
          current
          places={{ local: true, remote: true }}
          live={{ state: 'running', how: 'cloud', percent, label: 'Pushing to origin' }}
        />
      {/each}
    </Row>
    <Row name="stoppable">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'running', how: 'cloud', percent: 48, label: 'Pushing to origin' }}
        oncancel={nothing}
      />
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'running', how: 'cloud', percent: 48, label: 'Pushing to origin' }}
        oncancel={nothing}
        data-force="hover"
      />
    </Row>
    <Row name="done">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'done' }}
      />
      <RefPill
        kind="local"
        name="task/usage-ring"
        places={{ local: true, remote: true }}
        live={{ state: 'done', news: 2 }}
      />
    </Row>
    <Row name="failed">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        live={{ state: 'failed' }}
        onclick={nothing}
      />
      <RefPill
        kind="local"
        name="task/a-branch-with-a-long-name"
        live={{ state: 'failed' }}
        onclick={nothing}
      />
    </Row>
    <Row name="on the graph">
      <RefPill
        kind="head"
        name="main"
        current
        places={{ local: true, remote: true }}
        lane={{ line: LANES[0] ?? 'var(--lane-0)' }}
        live={{ state: 'running', how: 'cloud', percent: 48, label: 'Pushing to origin' }}
      />
      <RefPill
        kind="local"
        name="task/usage-ring"
        places={{ local: true, remote: true }}
        lane={{ line: LANES[2] ?? 'var(--lane-0)' }}
        live={{ state: 'failed' }}
        onclick={nothing}
      />
    </Row>
  </Rows>
</Story>

<!-- A name longer than its 124 px: cut, its whole the tooltip; the mark before it and the places
     after it keep their room. -->
<Story name="Long names" asChild>
  <Rows>
    <Row name="local">
      <RefPill kind="local" name="task/a-branch-with-a-long-name" />
      <RefPill kind="local" name="task/a-branch-with-a-long-name" places={{ local: true, remote: true }} />
    </Row>
    <Row name="head">
      <RefPill
        kind="head"
        name="feature/the-winter-release-of-2026"
        current
        places={{ local: true, worktree: true, remote: true }}
      />
    </Row>
    <Row name="tag">
      <RefPill kind="tag" name="v2026.12.11-release-candidate-3" />
    </Row>
    <Row name="narrow">
      <RefPill kind="head" name="main" current places={{ local: true, remote: true }} class="max-w-[48px]" />
      <RefPill kind="tag" name="v0.4.0" class="max-w-[36px]" />
    </Row>
  </Rows>
</Story>
