<script module lang="ts">
  // A file's name and its folders as a header shows them (the app's FileCrumbs): the name stays
  // whole while the folders give way, the first ones first, to "…", then "…" too; only with no folder
  // left is the name cut. A file whose folder is no steps shows it as one text, cut on the left.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import FileCrumbs from '$lib/components/file/FileCrumbs.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const CRUMBS = [
    { name: 'crates', path: 'crates' },
    { name: 'runtime', path: 'crates/runtime' },
    { name: 'src', path: 'crates/runtime/src' },
  ];
  const DEEP = [
    { name: 'packages', path: 'packages' },
    { name: 'design-system', path: 'packages/design-system' },
    { name: 'stories', path: 'packages/design-system/stories' },
    { name: 'app', path: 'packages/design-system/stories/app' },
    { name: 'files', path: 'packages/design-system/stories/app/files' },
  ];
  const WIDTHS = [520, 360, 260, 200, 150, 110];

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FileCrumbs',
    component: FileCrumbs,
    render: template,
    args: { text: 'session.rs', crumbs: CRUMBS, folder: '', onreveal: fn() },
    argTypes: { crumbs: { control: 'object' } },
  });
</script>

{#snippet template(args: {
  text: string;
  crumbs: typeof CRUMBS;
  folder: string;
  onreveal: (path: string) => void;
})}
  <div class="flex h-control-md min-w-0 items-center" style:width="520px">
    <FileCrumbs {...args}>
      {#snippet title()}<span class="font-semibold">{args.text}</span>{/snippet}
    </FileCrumbs>
  </div>
{/snippet}

<Story name="Playground" />

<!-- As the header narrows: the first folders give way, then "…", then the name is cut. -->
<Story name="Narrowing" asChild>
  <Rows>
    {#each WIDTHS as width (width)}
      <Row name={`${width} px`}>
        <div class="flex h-control-md min-w-0 items-center" style:width="{width}px">
          <FileCrumbs text="Messages.stories.svelte" crumbs={DEEP} folder="" onreveal={() => {}}>
            {#snippet title()}<span class="font-semibold">Messages.stories.svelte</span>{/snippet}
          </FileCrumbs>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="States" asChild>
  <Rows>
    <Row name="At the root">
      <FileCrumbs text="README.md" crumbs={[]} folder="" onreveal={() => {}}>
        {#snippet title()}<span class="font-semibold">README.md</span>{/snippet}
      </FileCrumbs>
    </Row>
    <Row name="A picked file">
      <div class="flex h-control-md min-w-0 items-center" style:width="320px">
        <FileCrumbs
          text="notes.txt"
          crumbs={[]}
          folder="C:\Users\<user>\Documents\Projects\Archive\2026\notes"
          onreveal={() => {}}
        >
          {#snippet title()}<span class="font-semibold">notes.txt</span>{/snippet}
        </FileCrumbs>
      </div>
    </Row>
    <Row name="Hover">
      <FileCrumbs
        text="session.rs"
        crumbs={CRUMBS}
        folder=""
        onreveal={() => {}}
        data-force="hover"
        data-force-on="[data-file-crumb='crates/runtime']"
      >
        {#snippet title()}<span class="font-semibold">session.rs</span>{/snippet}
      </FileCrumbs>
    </Row>
    <Row name="Focus">
      <FileCrumbs
        text="session.rs"
        crumbs={CRUMBS}
        folder=""
        onreveal={() => {}}
        data-force="focus-visible"
        data-force-on="[data-file-crumb='crates/runtime']"
      >
        {#snippet title()}<span class="font-semibold">session.rs</span>{/snippet}
      </FileCrumbs>
    </Row>
  </Rows>
</Story>
