<script module lang="ts">
  // ProfileRing: a Git profile, or an author. A ring of its colour round the picture its e-mail makes
  // (`picture`), or round its initials on a tint of the colour; an account's photo (`photo`, a
  // `data:` address) in the made picture's place. An author who is none of the user's profiles
  // (`author`) takes the hue of their address. Without a colour: the neutral ring of a repository's
  // own identity. Up to 20 px one letter in a thinner ring, from 24 px two.
  import { defineMeta } from '@storybook/svelte-vite';
  import { RING_COLORS } from '../../../src/base/identity';
  import ProfileRing from '../../../src/ProfileRing.svelte';
  import type { ProfileRingProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { PAIRS, PHOTOS, SURFACES } from './samples';

  const SIZES = [16, 18, 20, 22, 24, 28, 32, 44] as const satisfies readonly NonNullable<
    ProfileRingProps['size']
  >[];
  const colour = (i: number): string => RING_COLORS[i % RING_COLORS.length] ?? '#8457c9';
  /** Profiles' e-mails and their colours. */
  const PROFILES = [
    ['sam@home.example', colour(0)],
    ['s.reed@work.example', colour(1)],
    ['sreed@oss.example', colour(2)],
  ] as const;
  /** Authors who are none of the profiles. */
  const AUTHORS = [
    'alex.morgan@example.com',
    'priya@shah.example',
    'mateo@example.org',
    'build-bot@ci.example',
    'yuki@tanaka.example',
    'lena.fischer@example.com',
    'omar@example.net',
    'chloe@example.fr',
  ];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/ProfileRing',
    component: ProfileRing,
    args: { initials: 'SR', color: colour(1), picture: 's.reed@work.example', size: 32, label: 'Work' },
    argTypes: {
      size: { control: 'select', options: SIZES },
      color: { control: 'color' },
      picture: { control: 'text' },
      author: { control: 'text' },
      photo: { control: false },
    },
  });
</script>

<Story name="Playground" />

<!-- Every size: its letters, its made picture, a photo, and the neutral ring of no colour. -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="letters">
      {#each SIZES as size, i (size)}<ProfileRing initials="Pe" color={colour(i)} {size} />{/each}
    </Row>
    <Row name="picture">
      {#each SIZES as size (size)}<ProfileRing
          initials="Pe"
          color={colour(1)}
          picture="s.reed@work.example"
          {size}
        />{/each}
    </Row>
    <Row name="photo">
      {#each SIZES as size, i (size)}
        <ProfileRing initials="Pe" color={colour(i)} photo={PHOTOS[i % PHOTOS.length]} {size} />
      {/each}
    </Row>
    <Row name="no colour">
      {#each SIZES as size (size)}<ProfileRing initials="Re" color="" {size} />{/each}
    </Row>
  </Rows>
</Story>

<!-- The pictures e-mails make: three profiles in their colours, and authors in their own hues. -->
<Story name="Profiles and authors" asChild>
  <Rows>
    {#each PROFILES as [email, color] (email)}
      <Row name={email.split('@')[0] ?? email}>
        {#each SIZES as size (size)}<ProfileRing
            initials="SR"
            {color}
            picture={email}
            {size}
            label={email}
          />{/each}
      </Row>
    {/each}
    <Row name="authors">
      {#each AUTHORS as email (email)}<ProfileRing
          initials="?"
          color=""
          author={email}
          size={24}
          label={email}
        />{/each}
    </Row>
    <Row name="authors, 16">
      {#each AUTHORS as email (email)}<ProfileRing initials="?" color="" author={email} size={16} />{/each}
    </Row>
  </Rows>
</Story>

<!-- Letters of every width and script stay in their ring; one letter up to 20 px. -->
<Story name="Letters" asChild>
  <Rows>
    {#each [18, 20, 24, 44] as const as size (size)}
      <Row name="{size} px">
        {#each PAIRS as pair, i (pair)}<ProfileRing initials={pair} color={colour(i)} {size} />{/each}
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="On every ground" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="flex items-center gap-2 rounded-sm p-2 {surface.cls}">
          <ProfileRing initials="Pe" color={colour(0)} size={22} />
          <ProfileRing initials="Pe" color={colour(1)} picture="s.reed@work.example" size={22} />
          <ProfileRing initials="?" color="" author="omar@example.net" size={22} />
          <ProfileRing initials="Re" color="" size={22} />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
