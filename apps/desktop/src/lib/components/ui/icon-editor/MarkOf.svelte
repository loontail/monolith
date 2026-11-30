<script lang="ts">
  // The mark of one kind (an AI account's circle, a browser profile's or a project's square) in a
  // look, at a size: what the icon editor draws in its preview, its steps and its colours.
  import type { MarkLook } from '$lib/identity';
  import AccountAvatar from '../AccountAvatar.svelte';
  import BrowserProfileMark from '../BrowserProfileMark.svelte';
  import ProjectMark from '../ProjectMark.svelte';
  import type { MarkKind } from './types';

  let {
    kind,
    look,
    name,
    made,
    size,
  }: {
    kind: MarkKind;
    look: MarkLook;
    /** Its name: a browser profile's first letter. */
    name: string;
    /** The letters of its name. */
    made: string;
    size: 16 | 18 | 20 | 24 | 26 | 28 | 40 | 44;
  } = $props();
</script>

{#if kind === 'account'}
  <AccountAvatar
    letter={made}
    color={look.color ?? ''}
    glyph={look.glyph}
    emoji={look.emoji}
    letters={look.letters}
    {size}
  />
{:else if kind === 'browser'}
  <BrowserProfileMark
    label={name}
    color={look.color ?? ''}
    glyph={look.glyph}
    emoji={look.emoji}
    letters={look.letters}
    {size}
  />
{:else}
  <ProjectMark
    glyph={look.glyph}
    letters={look.letters ?? made}
    color={look.color}
    emoji={look.emoji}
    {size}
  />
{/if}
