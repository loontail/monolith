<script module lang="ts">
  // Crumb: a step of a head's path. Its separator (`/` between a view and what it shows, `›` between
  // a path's steps, none for the first), plain words or a quiet link, the step the path stands on
  // (`current`), an icon, a chevron where it opens a picker, its icon alone short of room (`bare`);
  // a link's states (under the pointer, pressed, open, the keys' focus) and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Crumb from '../../../src/Crumb.svelte';
  import Crumbs from '../../../src/Crumbs.svelte';
  import { Folder, FolderGit2, GitBranch } from '../../../src/icons';
  import type { CrumbProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const keep = () => undefined;

  /** The story's own args: the props, and whether it is a link. */
  type Args = CrumbProps & { link: boolean };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/Crumb',
    component: Crumb,
    render: template,
    args: { text: 'Loaded', sep: '/', link: true, current: false, chevron: false, bare: false },
    argTypes: {
      sep: { control: 'select', options: [undefined, '/', '›'] },
      link: { control: 'boolean', description: 'It has an `onclick`: a quiet link.' },
      icon: { control: false },
      ref: { control: false },
    },
  });
</script>

{#snippet template({ link, ...args }: Args)}
  <Crumbs class="text-title">
    <Crumb text="Context" onclick={keep} />
    <Crumb {...args} onclick={link ? keep : undefined} />
  </Crumbs>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Its kinds: words, a link, the current step, an icon, a picker's chevron, the icon alone. -->
<Story name="Kinds" asChild>
  <Rows>
    <Row name="words">
      <Crumbs class="text-title"><Crumb text="Context" /><Crumb sep="/" text="Loaded" current /></Crumbs>
    </Row>
    <Row name="link">
      <Crumbs class="text-title">
        <Crumb text="Context" onclick={keep} /><Crumb sep="/" text="Loaded" />
      </Crumbs>
    </Row>
    <Row name="current link">
      <Crumbs class="text-title">
        <Crumb text="atlas" icon={Folder} onclick={keep} />
        <Crumb sep="›" text="main" icon={GitBranch} current chevron onclick={keep} />
      </Crumbs>
    </Row>
    <Row name="chevron">
      <Crumbs class="text-title"><Crumb text="atlas" chevron onclick={keep} /></Crumbs>
    </Row>
    <Row name="bare">
      <Crumbs class="text-title">
        <Crumb text="Worktree" icon={FolderGit2} bare chevron onclick={keep} aria-label="Worktree" />
        <Crumb sep="›" text="main" current />
      </Crumbs>
    </Row>
  </Rows>
</Story>

<!-- A link in each state; one that opens a picker is lit while it is open. -->
<Story name="States" asChild>
  <Rows>
    {#each ['', 'hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name={force || 'rest'}>
        <Crumbs class="text-title">
          <Crumb text="Context" onclick={keep} data-force={force || undefined} />
          <Crumb sep="/" text="Loaded" current />
        </Crumbs>
      </Row>
    {/each}
    <Row name="open">
      <Crumbs class="text-title">
        <Crumb text="main" icon={GitBranch} chevron onclick={keep} aria-expanded="true" />
      </Crumbs>
    </Row>
    <Row name="current, hover">
      <Crumbs class="text-title">
        <Crumb text="main" current chevron onclick={keep} data-force="hover" />
      </Crumbs>
    </Row>
  </Rows>
</Story>

<!-- Its words cut at their end where the row is short of room. -->
<Story name="Long words" asChild>
  <div class="w-60">
    <Crumbs class="text-title">
      <Crumb text="A project with a long name" onclick={keep} />
      <Crumb sep="›" text="task/a-branch-name-that-does-not-fit" current chevron onclick={keep} />
    </Crumbs>
  </div>
</Story>
