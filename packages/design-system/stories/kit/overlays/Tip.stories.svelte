<script module lang="ts">
  // Tip: gives an element a tooltip, which the page's one tooltip shows (TipLayer). What it says is
  // also the element's description, so it says more than the element's name; on an element that is
  // only a mark it is the name (`names`). A fainter word after the text (`note`), the keys that do the
  // same (`keys`), its side, its own line breaks (`lines`), none for now (`off`). Each story opens its
  // tooltip as Tab would; the pointer resting on another element opens that one's.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { GitCommitHorizontal, RotateCw } from '../../../src/icons';
  import StateMark from '../../../src/StateMark.svelte';
  import Tip from '../../../src/Tip.svelte';
  import type { TipProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import ShowTip from './parts/ShowTip.svelte';

  type Args = Omit<TipProps, 'children'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/Tip',
    component: Tip,
    render: template,
    args: { text: 'Commits the staged changes', keys: ['Ctrl', 'Enter'], side: 'bottom' },
    argTypes: {
      side: { control: 'inline-radio', options: ['bottom', 'top', 'right', 'left'] },
      keys: { control: 'object' },
      note: { control: 'text' },
    },
  });
</script>

<!-- The element in the middle of the room, so the tooltip has every side. -->
{#snippet template(args: Args)}
  <div class="grid h-[320px] place-items-center">
    <ShowTip>
      <Tip {...args}>
        {#snippet children({ props })}
          <Button {...props} variant="primary" icon={GitCommitHorizontal} data-show-tip>Commit</Button>
        {/snippet}
      </Tip>
    </ShowTip>
  </div>
{/snippet}

<Story name="Playground" />

<Story name="Above" args={{ side: 'top' }} />

<Story name="Beside" args={{ side: 'right', keys: undefined }} />

<!-- A fainter word after the text. -->
<Story name="Note" args={{ text: 'Needs you', note: '2 min', keys: undefined }} />

<!-- Its own line breaks, where the caller made the text. -->
<Story
  name="Lines"
  args={{ text: 'Staged: 3 files\nUnstaged: 12 files\nUntracked: 1 file', lines: true, keys: undefined }}
/>

<!-- Long words wrap at its widest, never a letter to a line; the keys keep their place. -->
<Story
  name="Long words"
  args={{
    text: 'Commits the staged changes of C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs and three more files',
  }}
/>

<!-- None for now: the element has no tooltip and no description. -->
<Story name="Off" args={{ off: true }} />

<!-- On a mark: the tooltip is its name, which its label says already (no description). -->
<Story name="Names a mark" asChild>
  <div class="grid h-[320px] place-items-center">
    <ShowTip>
      <Tip text="Reload" names keys={['F5']}>
        {#snippet children({ props })}
          <IconButton {...props} label="Reload" icon={RotateCw} tip={false} data-show-tip />
        {/snippet}
      </Tip>
    </ShowTip>
  </div>
</Story>

<!-- Every kind, closed: rest the pointer on one to open its tooltip. -->
<Story name="Rest the pointer" asChild>
  <Rows>
    <Row name="text">
      <Tip text="Commits the staged changes">
        {#snippet children({ props })}<Button {...props}>Commit</Button>{/snippet}
      </Tip>
    </Row>
    <Row name="keys">
      <Tip text="Commits the staged changes" keys={['Ctrl', 'Enter']}>
        {#snippet children({ props })}<Button {...props}>Commit</Button>{/snippet}
      </Tip>
    </Row>
    <Row name="note">
      <Tip text="Needs you" note="2 min">
        {#snippet children({ props })}<span {...props} class="inline-flex">
            <StateMark state="needsYou" />
          </span>{/snippet}
      </Tip>
    </Row>
    <Row name="sides">
      {#each ['top', 'right', 'bottom', 'left'] as const as side (side)}
        <Tip text="On the {side}" {side}>
          {#snippet children({ props })}<Button {...props} variant="ghost">{side}</Button>{/snippet}
        </Tip>
      {/each}
    </Row>
  </Rows>
</Story>
