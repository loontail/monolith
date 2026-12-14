<script module lang="ts">
  // ItemRow: a thing in a card. Its sizes (two lines, one, compact, a popover's), what stands before
  // its words (a mark, an icon, a file's type, a leading snippet, a radio), what ends it (a value with
  // its note, a status, a chevron, trailing controls), its states (under the pointer, pressed, the
  // keys' focus, chosen, off, off with a reason, running) and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import IconButton from '../../../src/IconButton.svelte';
  import { Bot, Clock, Ellipsis, Globe, Terminal } from '../../../src/icons';
  import ItemRow from '../../../src/ItemRow.svelte';
  import RadioGroup from '../../../src/RadioGroup.svelte';
  import type { ItemRowProps, MarkState } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const SIZES = ['two', 'one', 'compact', 'popover'] as const;
  const MARKS = [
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
  const TONES = ['muted', 'fg', 'attention', 'ok', 'error', 'info'] as const;
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/ItemRow',
    component: ItemRow,
    render: template,
    args: {
      title: 'Review the session store',
      detail: 'Reads crates/runtime/src/session.rs',
      value: '2m 14s',
      valueNote: '12.4k tokens',
      mark: 'working',
      onclick: keep,
    },
    argTypes: {
      size: { control: 'select', options: [undefined, ...SIZES] },
      mark: { control: 'select', options: [undefined, ...MARKS] },
      detailTone: { control: 'select', options: TONES },
      detailLines: { control: 'inline-radio', options: [1, 2] },
      chevron: { control: 'select', options: [undefined, 'right', 'down'] },
      title: { control: 'text' },
      detail: { control: 'text' },
      why: { control: 'text' },
      icon: { control: false },
      leading: { control: false },
      trailing: { control: false },
      file: { control: 'object' },
      status: { control: 'object' },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: ItemRowProps)}
  <Card><ItemRow {...args} /></Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Each size: two lines (56), one (44), compact (rows without a second line), a popover's. -->
<Story name="Sizes" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name={size}>
        <Card>
          <ItemRow
            {size}
            icon={Terminal}
            title="cargo test --workspace"
            detail={size === 'two' ? 'Ran 412 tests' : undefined}
            value="41s"
            onclick={keep}
          />
          <ItemRow {size} icon={Globe} title="localhost:5173" value="Open" onclick={keep} />
        </Card>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- What stands before its words. -->
<Story name="Before the words" asChild>
  <Rows>
    <Row name="marks">
      <Card>
        {#each MARKS as mark (mark)}
          <ItemRow {mark} title="Agent {mark}" value="1m 02s" />
        {/each}
      </Card>
    </Row>
    <Row name="icon">
      <Card><ItemRow icon={Clock} title="Every morning at 9" value="Tomorrow 09:00" /></Card>
    </Row>
    <Row name="file">
      <Card>
        <ItemRow file={{ name: 'session.rs' }} title="session.rs" source="crates/runtime/src" mono />
        <ItemRow file={{ name: 'runtime', folder: true }} title="runtime" detail="14 files" />
      </Card>
    </Row>
    <Row name="leading">
      <Card>
        <ItemRow title="Work" detail="Team">
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={24} />{/snippet}
        </ItemRow>
      </Card>
    </Row>
    <Row name="radio">
      <RadioGroup label="Model" value="sonnet" onchange={keep}>
        <Card>
          <ItemRow option="opus" title="Opus" detail="The most capable" />
          <ItemRow option="sonnet" title="Sonnet" detail="Balanced" />
          <ItemRow option="haiku" title="Haiku" detail="Off for this account" why="Not on this plan" />
        </Card>
      </RadioGroup>
    </Row>
  </Rows>
</Story>

<!-- What ends it. -->
<Story name="At the end" asChild>
  <Rows>
    <Row name="value, note">
      <Card>
        <ItemRow mark="done" title="Explore the tree" detail="Found 4 places" value="48s" valueNote="9.1k" />
        <ItemRow mark="done" title="Explore the tree" value="48s" valueNote="9.1k" />
      </Card>
    </Row>
    <Row name="status">
      <Card>
        {#each TONES as tone (tone)}
          <ItemRow icon={Bot} title="Status in {tone}" status={{ text: tone, tone }} />
        {/each}
      </Card>
    </Row>
    <Row name="chevron">
      <Card>
        <ItemRow icon={Terminal} title="Opens a page" chevron="right" onclick={keep} />
        <ItemRow icon={Terminal} title="Opens under it" chevron="down" onclick={keep} />
      </Card>
    </Row>
    <Row name="trailing">
      <Card>
        <ItemRow icon={Globe} title="localhost:5173" detail="vite dev server">
          {#snippet trailing()}<IconButton label="More" icon={Ellipsis} />{/snippet}
        </ItemRow>
      </Card>
    </Row>
    <Row name="detail tones">
      <Card>
        {#each TONES as tone (tone)}
          <ItemRow mark="done" title="Second line" detail="Said in {tone}" detailTone={tone} />
        {/each}
      </Card>
    </Row>
  </Rows>
</Story>

<!-- A row that does something, in every state. -->
<Story name="States" asChild>
  <Card>
    <ItemRow mark="done" title="Rest" value="1m" onclick={keep} />
    <ItemRow mark="done" title="Hover" value="1m" onclick={keep} data-force="hover" />
    <ItemRow mark="done" title="Pressed" value="1m" onclick={keep} data-force="hover active" />
    <ItemRow mark="done" title="Keys' focus" value="1m" onclick={keep} data-force="focus-visible" />
    <ItemRow mark="done" title="Chosen" value="1m" onclick={keep} selected />
    <ItemRow mark="done" title="Chosen, hover" value="1m" onclick={keep} selected data-force="hover" />
    <ItemRow mark="done" title="Off" value="1m" onclick={keep} disabled />
    <ItemRow mark="done" title="Off with a reason" value="1m" onclick={keep} why="Stopped by policy" />
    <ItemRow mark="working" title="Running, at its mark" value="1m" onclick={keep} busy />
    <ItemRow title="Running, at its end" value="1m" onclick={keep} busy />
  </Card>
</Story>

<!-- Children hang off it: the line to them starts under its mark. -->
<Story name="With kids" args={{ hasKids: true, detail: undefined }} />

<!-- Words that do not fit: each cut with its ellipsis against them; a second line of two. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="380 px">
      <Card>
        <ItemRow
          mark="working"
          title="Review every change of the session store and the transcript writer before the release"
          detail="Reads crates/runtime/src/session.rs, crates/runtime/src/transcript.rs and their tests"
          value="12m 41s"
          valueNote="128.6k tokens"
        />
        <ItemRow
          title="a-file-with-a-very-long-name-that-goes-on.rs"
          source="crates/runtime/src/some/deep/folder"
          file={{ name: 'a.rs' }}
          mono
        />
        <ItemRow
          icon={Globe}
          title="A search result"
          detailLines={2}
          detail="A description of the result that runs over two lines and is cut at the end of the second one, where it still has more to say."
        />
      </Card>
    </Row>
    <Row name="240 px">
      <Card width={240}>
        <ItemRow
          mark="done"
          title="Review the session store"
          detail="Found 4 places"
          value="48s"
          valueNote="9.1k"
        />
        <ItemRow icon={Bot} title="A long title" status={{ text: 'Needs your answer', tone: 'attention' }} />
      </Card>
    </Row>
  </Rows>
</Story>
