<script module lang="ts">
  // PickList: a list to pick one thing from, with a field that says what to look for (`.Root`,
  // `.Field`, `.List`). The first row is lit and Enter picks it; the arrows move. Groups with their
  // words (`.Group`), the row that adds and stays in view (`.Add`), nothing that matches (`.Empty`),
  // rows on their way (`.Loading`), rows that could not be read (`.Failed`). In a popover, in a
  // dialog's command bar (`size="bar"`, `inset`), or with nothing lit until an arrow asks
  // (`highlight="none"`). Here on a panel of its own; the popover's stories show it floating.
  import { defineMeta } from '@storybook/svelte-vite';
  import { cn } from '../../../src/base/utils';
  import { File, FilePlus, FolderPlus, Hash, MessageSquare } from '../../../src/icons';
  import { menuPanel } from '../../../src/menu/look';
  import * as PickList from '../../../src/pick-list-parts';
  import PickListRoot from '../../../src/PickListRoot.svelte';
  import Live from './parts/Live.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const FILES = [
    ['session.rs', 'crates/runtime/src'],
    ['resize.rs', 'crates/runtime/tests'],
    ['lib.rs', 'crates/pty/src'],
    ['report.html', 'docs'],
    ['README.md', ''],
    ['Cargo.toml', ''],
    ['build.rs', 'crates/runtime'],
    ['main.rs', 'crates/cli/src'],
    ['config.rs', 'crates/cli/src'],
    ['state.rs', 'crates/store/src'],
    ['paths.rs', 'crates/core/src'],
  ] as const;
  /** A panel as a popover draws it, standing on the page. */
  const PANEL = cn(menuPanel, 'flex flex-col');
  const nothing = () => undefined;
  /** Where the typed words stand in a name, for its weight. */
  const hit = (name: string, q: string) =>
    q && name.includes(q) ? [[name.indexOf(q), name.indexOf(q) + q.length] as const] : [];

  const { Story } = defineMeta({
    title: 'Kit/Overlays/PickList',
    component: PickListRoot,
    render: template,
    args: { label: 'Find a file', highlight: 'first' },
    argTypes: {
      highlight: { control: 'inline-radio', options: ['first', 'none'] },
      current: { control: 'text' },
    },
  });
</script>

<!-- Type into the field: the rows narrow, what matches in weight 600; New file stays in view. -->
{#snippet template(args: { label: string; highlight?: 'first' | 'none'; current?: string })}
  <Live value={{ query: '' }}>
    {#snippet children(s)}
      <div class={PANEL} style="width: 330px">
        <PickList.Root {...args} bind:value={s.query}>
          <PickList.Field placeholder="Find a file" />
          <PickList.List max={PickList.listPx({ rows: 8, adds: 1 })}>
            {#each FILES.filter(([name]) => name.includes(s.query)) as [name, folder] (name)}
              <PickList.Item
                value={name}
                label={name}
                match={hit(name, s.query)}
                path={folder}
                file={{ name }}
                onselect={nothing}
              />
            {/each}
            <PickList.Empty text="No file matches" />
            {#snippet adds()}<PickList.Add label="New file" onselect={nothing} />{/snippet}
          </PickList.List>
        </PickList.Root>
      </div>
    {/snippet}
  </Live>
{/snippet}

<Story name="Playground" />

<!-- The current choice is lit in place of the first, and in sight, while nothing is typed. -->
<Story name="Current" args={{ current: 'lib.rs' }} />

<!-- Nothing lit until an arrow asks: Enter stays the field's. -->
<Story name="Nothing lit" args={{ highlight: 'none' }} />

<!-- Groups, each under its words, one with something at its right. -->
<Story name="Groups" asChild>
  <div class={PANEL} style="width: 360px">
    <PickList.Root label="Search">
      <PickList.Field placeholder="Search chats and files" />
      <PickList.List max={PickList.listPx({ rows: 7, labels: 2 })}>
        <PickList.Group label="Chats">
          <PickList.Item
            value="c1"
            label="Fix the resize of the terminal"
            icon={MessageSquare}
            detail="atlas"
            onselect={nothing}
          />
          <PickList.Item
            value="c2"
            label="Review the usage ring"
            icon={MessageSquare}
            detail="atlas"
            onselect={nothing}
          />
        </PickList.Group>
        <PickList.Group label="Files">
          {#snippet right()}<span class="text-caption text-faint">6 of 120</span>{/snippet}
          {#each FILES.slice(0, 6) as [name, folder] (name)}
            <PickList.Item value={name} label={name} path={folder} file={{ name }} onselect={nothing} />
          {/each}
        </PickList.Group>
      </PickList.List>
    </PickList.Root>
  </div>
</Story>

<!-- Nothing matches: it says so and stays; the rows that add stay too. -->
<Story name="Empty" asChild>
  <div class="flex flex-wrap items-start gap-6">
    <div class={PANEL} style="width: 300px">
      <PickList.Root label="Find a file" value="zzz">
        <PickList.Field placeholder="Find a file" />
        <PickList.List>
          <PickList.Empty />
        </PickList.List>
      </PickList.Root>
    </div>
    <div class={PANEL} style="width: 300px">
      <PickList.Root label="Find a file" value="zzz">
        <PickList.Field placeholder="Find a file" />
        <PickList.List>
          <PickList.Empty text="No file matches" />
          {#snippet adds()}
            <PickList.Add label="New file" icon={FilePlus} onselect={nothing} />
            <PickList.Add value="add-folder" label="New folder" icon={FolderPlus} onselect={nothing} />
          {/snippet}
        </PickList.List>
      </PickList.Root>
    </div>
  </div>
</Story>

<!-- Rows on their way: a spinner after a moment; words where the list does not tell what comes. -->
<Story name="Loading" asChild>
  <div class="flex flex-wrap items-start gap-6">
    <div class={PANEL} style="width: 300px">
      <PickList.Root label="Branches">
        <PickList.Field placeholder="Find a branch" />
        <PickList.List>
          <PickList.Loading />
          <PickList.Empty />
        </PickList.List>
      </PickList.Root>
    </div>
    <div class={PANEL} style="width: 300px">
      <PickList.Root label="Branches">
        <PickList.List>
          <PickList.Item value="main" label="main" onselect={nothing} />
          <PickList.Loading text="Reading the remote branches" />
        </PickList.List>
      </PickList.Root>
    </div>
  </div>
</Story>

<!-- The rows could not be read: the reason, and a row that reads them again. -->
<Story name="Failed" asChild>
  <div class={PANEL} style="width: 300px">
    <PickList.Root label="Branches">
      <PickList.Field placeholder="Find a branch" />
      <PickList.List>
        <PickList.Item value="main" label="main" onselect={nothing} />
        <PickList.Failed
          text="The remote branches could not be read: the host did not answer"
          onretry={nothing}
        />
      </PickList.List>
    </PickList.Root>
  </div>
</Story>

<!-- The rows that add: under the rows, in view while they scroll; one off with its reason; beside
     marks of 20 its icon stands in as much room (`lead`). -->
<Story name="Add" asChild>
  <div class={PANEL} style="width: 300px">
    <PickList.Root label="Projects">
      <PickList.List max={PickList.listPx({ rows: 4, adds: 3 })}>
        {#each FILES as [name] (name)}
          <PickList.Item value={name} label={name} icon={Hash} onselect={nothing} />
        {/each}
        {#snippet adds()}
          <PickList.Add label="New file" onselect={nothing} />
          <PickList.Add
            value="add-folder"
            label="New folder"
            icon={FolderPlus}
            lead={20}
            onselect={nothing}
          />
          <PickList.Add
            value="add-clone"
            label="Clone a repository"
            disabled
            why="Git is not installed"
            onselect={nothing}
          />
        {/snippet}
      </PickList.List>
    </PickList.Root>
  </div>
</Story>

<!-- The command bar's: a field of its own size over a list that takes the dialog's padding. -->
<Story name="Command bar" asChild>
  <div
    class="flex max-h-[420px] w-[560px] flex-col rounded-float border border-line surface-card shadow-window"
  >
    <PickList.Root label="Search" class="flex-1">
      <PickList.Field placeholder="Search chats, files, commands and settings" size="bar" />
      <PickList.List max={null} inset>
        <PickList.Group label="Files">
          {#each FILES.slice(0, 6) as [name, folder] (name)}
            <PickList.Item value={name} label={name} path={folder} icon={File} onselect={nothing} />
          {/each}
        </PickList.Group>
        <PickList.Empty />
      </PickList.List>
    </PickList.Root>
  </div>
</Story>

<!-- Words without a place to break: cut with their tooltip; the reason of a failure wraps. -->
<Story name="Long words" asChild>
  <div class={PANEL} style="width: 260px">
    <PickList.Root label="Long" value="C:/work">
      <PickList.Field placeholder="Find a file" />
      <PickList.List>
        <PickList.Group label={LONG}>
          <PickList.Item
            value="a"
            label={LONG}
            match={[[0, 7]]}
            path={LONG}
            file={{ name: 'lifecycle.rs' }}
            onselect={nothing}
          />
          <PickList.Item value="b" label={LONG} sub={LONG} icon={File} onselect={nothing} />
        </PickList.Group>
        <PickList.Failed text={LONG} onretry={nothing} />
        {#snippet adds()}<PickList.Add label={LONG} onselect={nothing} />{/snippet}
      </PickList.List>
    </PickList.Root>
  </div>
</Story>
