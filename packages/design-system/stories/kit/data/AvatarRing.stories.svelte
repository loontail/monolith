<script module lang="ts">
  // AvatarRing: a 16 px avatar in the ring of what goes on with it (a chat's account, at the head of
  // its tab strip). A spinner turns round it while it works, amber is news for the user, red failed;
  // at rest it stands alone. The box is 24 px in every state, so nothing after it moves.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import AvatarRing from '../../../src/AvatarRing.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import type { AvatarRingProps, AvatarRingState } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { SURFACES } from './samples';

  const STATES = ['none', 'working', 'needsYou', 'failed'] as const satisfies readonly AvatarRingState[];
  const WORDS: Record<AvatarRingState, string> = {
    none: 'At rest',
    working: 'Working',
    needsYou: 'Needs you',
    failed: 'Failed',
  };
  type Args = Omit<AvatarRingProps, 'children'> & { letter: string };

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/AvatarRing',
    component: AvatarRing,
    render: template,
    args: { state: 'working', label: 'Working', letter: 'W' },
    argTypes: {
      state: { control: 'inline-radio', options: STATES },
      label: { control: 'text' },
      letter: { control: 'text', description: 'The avatar’s letter (the `children` snippet).' },
    },
  });
</script>

{#snippet template({ letter, ...args }: Args)}
  <AvatarRing {...args}><AccountAvatar {letter} color={AVATAR_COLORS[1] ?? ''} size={16} /></AvatarRing>
{/snippet}

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    {#each STATES as state, i (state)}
      <Row name={state}>
        <AvatarRing {state} label={WORDS[state]}>
          <AccountAvatar letter="W" color={AVATAR_COLORS[i] ?? ''} size={16} />
        </AvatarRing>
        <AvatarRing {state} label={WORDS[state]}>
          <AccountAvatar letter="P" emoji="fox" color={AVATAR_COLORS[i + 4] ?? ''} size={16} />
        </AvatarRing>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- At the head of a tab strip, on every ground: the box is the same in every state, the words
     after it do not move. -->
<Story name="Beside a name" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="grid gap-1 rounded-sm p-2 {surface.cls}">
          {#each STATES as state (state)}
            <span class="flex items-center gap-1 text-label">
              <AvatarRing {state}>
                <AccountAvatar letter="W" color={AVATAR_COLORS[1] ?? ''} size={16} />
              </AvatarRing>
              Work · {WORDS[state]}
            </span>
          {/each}
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
