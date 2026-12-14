<script module lang="ts">
  // IconBadge: an icon in a round frame of the line's colour, 28 px, between two things it relates
  // (the arrow from one account to the other in a move). It only shows; with a `label` it is read
  // out, without one it is decoration.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import IconBadge from '../../../src/IconBadge.svelte';
  import { ArrowDown, ArrowRight, Check, Link, Lock, Plus } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const ICONS = { ArrowRight, ArrowDown, Link, Plus, Check, Lock };

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/IconBadge',
    component: IconBadge,
    args: { icon: ArrowRight, label: 'Continues in' },
    argTypes: {
      icon: { control: 'select', options: Object.keys(ICONS), mapping: ICONS },
      label: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="Icons" asChild>
  <Rows>
    <Row name="icons">
      {#each Object.entries(ICONS) as [name, icon] (name)}<IconBadge {icon} label={name} />{/each}
    </Row>
    <Row name="on a card">
      <span class="flex items-center gap-2 rounded-md surface-card p-3">
        <IconBadge icon={ArrowRight} /><IconBadge icon={Link} />
      </span>
    </Row>
  </Rows>
</Story>

<!-- Between the two it relates: a chat moving from one account to another. -->
<Story name="Between two" asChild>
  <Rows>
    <Row name="a move">
      <AccountAvatar letter="W" color={AVATAR_COLORS[1] ?? ''} size={34} label="Work" />
      <IconBadge icon={ArrowRight} label="Continues in" />
      <AccountAvatar letter="P" color={AVATAR_COLORS[0] ?? ''} size={34} label="Personal" />
    </Row>
  </Rows>
</Story>
