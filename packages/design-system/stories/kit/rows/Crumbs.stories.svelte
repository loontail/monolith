<script module lang="ts">
  // Crumbs: a head's path of names on one line and one baseline, of the head's size: a view's name and
  // what it shows ("Context / Loaded"), the steps of a path ("crates › runtime › src"). Between two
  // steps only the separator, as far from the ink of one as of the other. In the sizes of the heads
  // it stands in, a long path, and narrow, where the steps are cut.
  import { defineMeta } from '@storybook/svelte-vite';
  import Crumb from '../../../src/Crumb.svelte';
  import Crumbs from '../../../src/Crumbs.svelte';
  import { Folder, GitBranch } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const keep = () => undefined;
  const PATH = ['crates', 'runtime', 'src', 'session'];

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/Crumbs',
    component: Crumbs,
  });
</script>

<!-- A view and what it shows, and a path. -->
<Story name="Kinds" asChild>
  <Rows>
    <Row name="view / page">
      <Crumbs class="text-title">
        <Crumb text="Context" onclick={keep} />
        <Crumb sep="/" text="Loaded" current />
      </Crumbs>
    </Row>
    <Row name="path">
      <Crumbs class="text-row">
        {#each PATH as step, i (step)}
          <Crumb sep={i === 0 ? undefined : '›'} text={step} current={i === PATH.length - 1} onclick={keep} />
        {/each}
      </Crumbs>
    </Row>
    <Row name="Git's head">
      <Crumbs class="text-title">
        <Crumb text="atlas" icon={Folder} onclick={keep} />
        <Crumb sep="›" text="main" icon={GitBranch} current chevron onclick={keep} />
      </Crumbs>
    </Row>
  </Rows>
</Story>

<!-- The sizes of the heads it stands in: the separators stay even on each. -->
<Story name="Sizes" asChild>
  <Rows>
    {#each ['text-caption', 'text-label', 'text-row', 'text-base', 'text-title'] as size (size)}
      <Row name={size}>
        <Crumbs class={size}>
          <Crumb text="Context" onclick={keep} />
          <Crumb sep="/" text="Loaded" />
          <Crumb sep="›" text="CLAUDE.md" current />
        </Crumbs>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A long path in a narrow head: each step cut at its end. -->
<Story name="Narrow" asChild>
  <Rows>
    {#each [320, 200] as width (width)}
      <Row name="{width} px">
        <div style:width="{width}px">
          <Crumbs class="text-row">
            {#each ['packages', 'design-system', 'src', 'menu', 'look'] as step, i (step)}
              <Crumb sep={i === 0 ? undefined : '›'} text={step} current={i === 4} onclick={keep} />
            {/each}
          </Crumbs>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>
