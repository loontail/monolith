<script module lang="ts">
  // How many commits a branch has to push (↑) or to pull (↓), quiet and in no colour of its own; the
  // arrow alone for a branch to publish. As the branch rows and menus have it, beside a name.
  import { defineMeta } from '@storybook/svelte-vite';
  import SyncCount from '$lib/components/git/SyncCount.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/SyncCount',
    component: SyncCount,
    args: { way: 'push', n: 5 },
    argTypes: { way: { control: 'inline-radio', options: ['push', 'pull'] }, n: { control: 'number' } },
  });
</script>

<Story name="Playground" />

<Story name="Every count" asChild>
  <Rows>
    <Row name="to push">
      <SyncCount way="push" n={1} />
      <SyncCount way="push" n={5} />
      <SyncCount way="push" n={917} />
    </Row>
    <Row name="to pull">
      <SyncCount way="pull" n={3} />
      <SyncCount way="pull" n={12345} />
    </Row>
    <Row name="both">
      <span class="flex gap-2"><SyncCount way="push" n={2} /><SyncCount way="pull" n={917} /></span>
    </Row>
    <Row name="to publish">
      <SyncCount way="push" />
    </Row>
    <Row name="by a name">
      <span class="flex items-center gap-2 text-base">task/git-hunks <SyncCount way="push" n={2} /></span>
    </Row>
  </Rows>
</Story>
