<script module lang="ts">
  // PickList.Item: a row of a pick list, drawn as a menu's row. What it holds: an icon, a file's own
  // icon, a mark, what matches in weight 600, a hint, a detail, a folder, a second line (words, parts
  // that look apart, a snippet), something at its right, a next step, a box where several are
  // picked, a switch at its end (`on`), the label in the mono face. Its states: lit (the first, or the one the arrows are at),
  // pressed, no match (`muted`), off; what a name hides shows as a token; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import { cn } from '../../../src/base/utils';
  import CutText from '../../../src/CutText.svelte';
  import { File, GitBranch, Search, Terminal } from '../../../src/icons';
  import Keys from '../../../src/Keys.svelte';
  import { menuPanel } from '../../../src/menu/look';
  import * as PickList from '../../../src/pick-list-parts';
  import PickListItem from '../../../src/PickListItem.svelte';
  import type { PickItemProps } from '../../../src/types';
  import Force from './parts/Force.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  /** Names that hide something: a right-to-left override, a zero-width space (made, not written here). */
  const HIDES = `invoice${String.fromCodePoint(0x202e)}txt.exe`;
  const ZERO_WIDTH = `a${String.fromCodePoint(0x200b)}b`;
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/PickListItem',
    component: PickListItem,
    render: template,
    args: {
      value: 'session.rs',
      label: 'session.rs',
      path: 'crates/runtime/src',
      icon: File,
      onselect: nothing,
    },
    argTypes: {
      hint: { control: 'text' },
      detail: { control: 'text' },
      path: { control: 'text' },
      sub: { control: 'text' },
      icon: { control: false },
      file: { control: false },
      leading: { control: false },
      right: { control: false },
      match: { control: false },
      onselect: { control: false },
    },
  });
</script>

<!-- The row after one that is lit, so it shows at rest. -->
{#snippet template(args: PickItemProps)}
  <div class={cn(menuPanel, 'w-[360px]')}>
    <PickList.Root label="Files">
      <PickList.List>
        <PickList.Item value="first" label="The first row, lit" icon={File} onselect={nothing} />
        <PickListItem {...args} />
      </PickList.List>
    </PickList.Root>
  </div>
{/snippet}

<Story name="Playground" />

<Story
  name="Second line"
  args={{ label: 'Fix the resize', sub: 'Matches: resize_callers in session.rs', path: undefined }}
/>

<Story name="Off" args={{ disabled: true }} />

<Story name="A switch" args={{ label: 'Only matches', path: undefined, on: true }} />

<!-- What a row holds. -->
<Story name="What it holds" asChild>
  <div class={cn(menuPanel, 'w-[420px]')}>
    <PickList.Root label="Kinds" highlight="none">
      <PickList.List max={null}>
        <PickList.Item value="1" label="Words alone" onselect={nothing} />
        <PickList.Item value="2" label="An icon" icon={Terminal} onselect={nothing} />
        <PickList.Item
          value="3"
          label="session.rs"
          file={{ name: 'session.rs' }}
          path="crates/runtime/src"
          onselect={nothing}
        />
        <PickList.Item value="4" label="crates" file={{ name: 'crates', folder: true }} onselect={nothing} />
        <PickList.Item value="5" label="Work" detail="Team" onselect={nothing}>
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
        </PickList.Item>
        <PickList.Item
          value="6"
          label="resize.rs"
          match={[[0, 3]]}
          path="crates/runtime/tests"
          file={{ name: 'resize.rs' }}
          onselect={nothing}
        />
        <PickList.Item
          value="7"
          label="/review"
          hint="[branch]"
          detail="Reviews a branch"
          onselect={nothing}
        />
        <PickList.Item value="8" label="main" icon={GitBranch} detail="2 ahead" onselect={nothing}>
          {#snippet right()}<Keys keys={['Ctrl', '1']} size="xs" />{/snippet}
        </PickList.Item>
        <PickList.Item value="9" label="Git" icon={GitBranch} more onselect={nothing} />
        <PickList.Item value="10" label="git log --oneline" mono icon={Terminal} onselect={nothing} />
        <PickList.Item
          value="11"
          label="Fix the resize"
          icon={Search}
          sub={[
            { text: 'callers of ' },
            { text: 'resize', class: 'font-semibold text-fg' },
            { text: ' in session.rs' },
          ]}
          onselect={nothing}
        />
        <PickList.Item value="12" label="A snippet second line" icon={Search} onselect={nothing}>
          {#snippet sub()}<CutText text="Drawn by the caller, cut by itself" tip />{/snippet}
        </PickList.Item>
        <PickList.Item value="13" label="Picked" checked onselect={nothing} />
        <PickList.Item value="14" label="Not picked" checked={false} onselect={nothing} />
        <PickList.Item value="15" label="A switch, on" icon={Search} on onselect={nothing} />
        <PickList.Item value="16" label="A switch, off" icon={Search} on={false} onselect={nothing} />
      </PickList.List>
    </PickList.Root>
  </div>
</Story>

<!-- Lit as the first (Enter picks it), pressed, a match among no matches (`muted`), off; the current
     choice lit in place of the first; in a list that lights nothing until asked, under the pointer. -->
<Story name="States" asChild>
  <Force rows={{ Pressed: ['active'], Hover: ['hover'] }}>
    <div class="flex flex-wrap items-start gap-6">
      <div class={cn(menuPanel, 'w-[300px]')}>
        <PickList.Root label="States">
          <PickList.List max={null}>
            <PickList.Item value="lit" label="Lit, first" icon={File} onselect={nothing} />
            <PickList.Item value="rest" label="Rest" icon={File} onselect={nothing} />
            <PickList.Item value="pressed" label="Pressed" icon={File} onselect={nothing} />
            <PickList.Item value="muted" label="Show 40 more" muted onselect={nothing} />
            <PickList.Item value="off" label="Off" icon={File} disabled onselect={nothing} />
          </PickList.List>
        </PickList.Root>
      </div>
      <div class={cn(menuPanel, 'w-[300px]')}>
        <PickList.Root label="Current" current="b">
          <PickList.List max={null}>
            <PickList.Item value="a" label="Rest" onselect={nothing} />
            <PickList.Item value="b" label="Current, lit" onselect={nothing} />
          </PickList.List>
        </PickList.Root>
      </div>
      <div class={cn(menuPanel, 'w-[300px]')}>
        <PickList.Root label="Nothing lit" highlight="none">
          <PickList.List max={null}>
            <PickList.Item value="a" label="Nothing lit until asked" onselect={nothing} />
            <PickList.Item value="c" label="Hover" onselect={nothing} />
          </PickList.List>
        </PickList.Root>
      </div>
    </div>
  </Force>
</Story>

<!-- What a name hides shows as a token; words that do not fit are cut, a folder from its start. -->
<Story name="Long words and hidden characters" asChild>
  <div class={cn(menuPanel, 'w-[280px]')}>
    <PickList.Root label="Long" highlight="none">
      <PickList.List max={null}>
        <PickList.Item
          value="a"
          label={LONG}
          path={LONG}
          file={{ name: 'lifecycle.rs' }}
          onselect={nothing}
        />
        <PickList.Item value="b" label={LONG} sub={LONG} icon={File} onselect={nothing} />
        <PickList.Item value="c" label={HIDES} detail={ZERO_WIDTH} icon={File} onselect={nothing} />
      </PickList.List>
    </PickList.Root>
  </div>
</Story>
