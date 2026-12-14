<script module lang="ts">
  // CardList: a label and a bordered list under it, what panels, pages and settings are made of. Its
  // densities (a panel's, a page's, Settings'), the label's tones, what stands in its head (an action,
  // a column's head, figures beside it, a mark, a spinner), a note under it, a label that folds the
  // card away (open, shut, under the pointer, the keys' focus), a card that fills its height and
  // scrolls, a section of a panel's body, a card that is a field, and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import FileRow from '../../../src/FileRow.svelte';
  import { Plus } from '../../../src/icons';
  import ItemRow from '../../../src/ItemRow.svelte';
  import SettingRow from '../../../src/SettingRow.svelte';
  import Switch from '../../../src/Switch.svelte';
  import type { CardListProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const DENSITIES = ['panel', 'page', 'settings'] as const;
  const keep = () => undefined;
  const FILES = Array.from({ length: 14 }, (_, i) => `file-${String(i + 1).padStart(2, '0')}.rs`);

  /** The story's own args: the props, and how many rows it holds. */
  type Args = Omit<CardListProps, 'children'> & { rows: number };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/CardList',
    component: CardList,
    render: template,
    args: { label: 'Agents', rows: 3, density: 'panel', fold: false, busy: false, section: false },
    argTypes: {
      rows: { control: { type: 'number', min: 0, max: 20 }, description: 'Rows inside (the `children`).' },
      density: { control: 'inline-radio', options: DENSITIES },
      labelTone: { control: 'select', options: [undefined, 'strong', 'plain'] },
      mark: { control: 'select', options: [undefined, 'working', 'needsYou', 'failed', 'done', 'none'] },
      hint: { control: 'text' },
      fill: { control: 'number' },
      action: { control: false },
      beside: { control: false },
      note: { control: false },
      onfold: { control: false },
    },
  });
</script>

{#snippet template({ rows, ...args }: Args)}
  <div class="w-96">
    <CardList {...args}>
      {#each Array.from({ length: rows }, (_, i) => i) as i (i)}
        <ItemRow mark={i === 0 ? 'working' : 'done'} title="Agent {i + 1}" value="{i + 1}m" />
      {/each}
    </CardList>
  </div>
{/snippet}

{#snippet add()}<Button variant="ghost" size="sm" icon={Plus}>Add</Button>{/snippet}
{#snippet figures()}<span>6</span><span class="text-change-add">+114</span><span class="text-change-del">
    −10
  </span>{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A panel's, a page's and Settings' card, each with an action at its head's end. -->
<Story name="Densities" asChild>
  <Rows>
    {#each DENSITIES as density (density)}
      <Row name={density}>
        <div class="w-96">
          <CardList label="Remotes" {density} action={add}>
            {#if density === 'settings'}
              <SettingRow label="origin" value="github.com/atlas">
                <Switch checked onchange={keep} />
              </SettingRow>
              <SettingRow label="upstream" value="github.com/team" />
            {:else}
              <ItemRow title="origin" detail="github.com/atlas" />
              <ItemRow title="upstream" detail="github.com/team" />
            {/if}
          </CardList>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- What stands in its head: the label in each tone, a column's head, figures, a mark, a spinner,
     a note under it; no label at all. -->
<Story name="Head" asChild>
  <Rows>
    <Row name="strong, plain">
      <div class="grid w-96 gap-4">
        <CardList label="Strong" labelTone="strong"><ItemRow title="A row" /></CardList>
        <CardList label="Plain" labelTone="plain"><ItemRow title="A row" /></CardList>
      </div>
    </Row>
    <Row name="hint">
      <div class="w-96">
        <CardList label="Memory" hint="tokens"><ItemRow title="CLAUDE.md" value="6.8k" /></CardList>
      </div>
    </Row>
    <Row name="beside, mark">
      <div class="w-96">
        <CardList label="Changes" beside={figures} mark="needsYou">
          <FileRow status="M" name="session.rs" path="src" added={42} removed={7} onclick={keep} />
        </CardList>
      </div>
    </Row>
    <Row name="busy">
      <div class="w-96">
        <CardList label="Servers" busy action={add}>
          <ItemRow title="rust-analyzer" mark="working" />
        </CardList>
      </div>
    </Row>
    <Row name="note">
      <div class="w-96">
        <CardList label="Rules">
          {#snippet note()}<p class="text-label text-muted">
              Rules of this project, then of every project.
            </p>{/snippet}
          <ItemRow title="Allow Bash(git status)" />
        </CardList>
      </div>
    </Row>
    <Row name="no label">
      <div class="w-96"><CardList><ItemRow title="A card alone" /></CardList></div>
    </Row>
  </Rows>
</Story>

<!-- A label that folds the card away: open, shut, under the pointer, the keys' focus. -->
<Story name="Fold" asChild>
  <Rows>
    <Row name="open">
      <div class="w-96">
        <CardList label="Staged" fold beside={figures}><ItemRow title="session.rs" /></CardList>
      </div>
    </Row>
    <Row name="shut">
      <div class="w-96">
        <CardList label="Staged" fold open={false} beside={figures}><ItemRow title="session.rs" /></CardList>
      </div>
    </Row>
    {#each ['hover', 'focus-visible'] as force (force)}
      <Row name={force}>
        <div class="w-96" data-force={force} data-force-on="[aria-expanded]">
          <CardList label="Staged" fold open={false}><ItemRow title="session.rs" /></CardList>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A section of a panel's body: its head over its rows on the island's ground, no card; folded. -->
<Story name="Section" asChild>
  <div class="grid w-96 gap-2">
    <CardList label="Running" section action={add}>
      <ItemRow mark="working" title="Review the session store" value="3m" />
      <ItemRow mark="needsYou" title="Rename the store" value="12s" selected onclick={keep} />
    </CardList>
    <CardList label="Done" section fold open={false} beside={figures}>
      <ItemRow mark="done" title="Explore" value="48s" />
    </CardList>
  </div>
</Story>

<!-- It fills the height it is given: its rows scroll in their scroller, a line at its top once they
     scrolled; it does not shrink past its head and `fill` px of its rows. -->
<Story name="Fill" asChild>
  <Rows>
    {#each [false, true] as section (section)}
      <Row name={section ? 'section' : 'card'}>
        <div class="flex h-[260px] w-96 flex-col">
          <CardList label="Changes" fill={108} {section} class="flex-1" beside={figures}>
            <div class="min-h-0 overflow-y-auto" data-fill>
              {#each FILES as name (name)}
                <FileRow status="M" {name} path="crates/runtime/src" added={3} onclick={keep} />
              {/each}
            </div>
          </CardList>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A card that holds a bare text area is that field: its edge, and the focus's. -->
<Story name="Field" asChild>
  <div class="w-96">
    <CardList label="Message" section={false}>
      <textarea
        data-bare
        class="block min-h-20 w-full resize-none bg-transparent px-card-in py-2 text-row outline-none"
        aria-label="Message"
        placeholder="Describe the change">Clamp the width of the side panel</textarea
      >
    </CardList>
  </div>
</Story>

<!-- Empty, and words that do not fit in a narrow card. -->
<Story name="Empty and long" asChild>
  <Rows>
    <Row name="empty">
      <div class="w-96">
        <CardList label="Agents">
          <p class="px-card-in py-3 text-row text-muted">No agents run in this chat.</p>
        </CardList>
      </div>
    </Row>
    <Row name="240 px">
      <div class="w-60">
        <CardList label="A label far longer than its card is wide" action={add} beside={figures}>
          <ItemRow title="A row with a long title in a narrow card" value="12m" />
        </CardList>
      </div>
    </Row>
  </Rows>
</Story>
