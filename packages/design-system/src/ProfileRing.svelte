<script lang="ts">
  // A Git profile, or an author: a ring of a diagonal of its colour around the picture its e-mail
  // makes in that colour (`identityPicture`), or, without an e-mail, around a tint of the colour with
  // its initials in a shade of it (`identityMark`: the tint and shade by theme); a `photo` (an
  // account's picture, a `data:` address only) stands in the made picture's place. An author who is
  // none of the user's profiles has no colour: their address gives the hue of their picture and of
  // its ring (`author`). Without a colour the ring is the neutral one of a repository's own identity,
  // with its letters. The letters are drawn, not text, as in `AccountAvatar`. Up to 20 px the ring is
  // 1.5 px and holds one letter, from 24 px 2 px and two; the letters grow with the ring. Two wide
  // letters are narrowed to it.
  import { identityMark, identityPicture, safeColor } from './base/identity';
  import { cn } from './base/utils';
  import IdentityPicture from './IdentityPicture.svelte';
  import { ringFit } from './letters';
  import { named } from './tip';
  import type { ProfileRingProps } from './types';

  /** The largest ring that is small. */
  const SMALL = 20;
  /** The letters' size from a ring's size on, px; else 12, the least text of the app. */
  const LETTER: readonly (readonly [number, number])[] = [
    [44, 18],
    [34, 14],
  ];

  let {
    initials,
    color,
    picture = null,
    photo = null,
    author = null,
    size = 20,
    label,
    class: className,
    ...rest
  }: ProfileRingProps = $props();

  /** A small ring: a thinner line and one letter. */
  let small = $derived(size <= SMALL);
  let text = $derived(LETTER.find(([from]) => size >= from)?.[1] ?? 12);
  let letters = $derived([...initials].slice(0, small ? 1 : 2));
  let fit = $derived(ringFit(letters, size, text));
  /** An author's address: their picture and its ring. */
  let who = $derived(author?.trim() ? author : null);
  let mark = $derived(who || safeColor(color, '') === '' ? null : identityMark(color));
  let rim = $derived(who ? identityPicture(who).ring : mark?.ring);
  /** An account's picture the ring holds: only a ring of a colour has one. */
  let shown = $derived(rim && photo?.startsWith('data:image/') ? photo : null);
  /** Whose made picture the ring holds, without an account's. */
  let pictured = $derived(shown ? null : (who ?? (mark && picture?.trim() ? picture : null)));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-flex shrink-0 items-center justify-center rounded-full leading-font font-semibold tracking-(--ls-hero) whitespace-nowrap select-none',
    !pictured && !shown && 'before:content-[attr(data-letters)]',
    rim ? 'identity-ring' : cn('border-line-strong text-fg', small ? 'border-[1.5px]' : 'border-2'),
    fit < 1 && !pictured && !shown && 'before:[transform:scaleX(var(--fit))]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:--rim-width={rim && small ? '1.5px' : undefined}
  style:--rim-from={rim?.[0]}
  style:--rim-to={rim?.[1]}
  style:--rim-dark={mark?.inside.dark.ground}
  style:--rim-ink-dark={mark?.inside.dark.ink}
  style:--rim-light={mark?.inside.light.ground}
  style:--rim-ink-light={mark?.inside.light.ink}
  style:font-size="{text}px"
  style={fit < 1 && !pictured && !shown ? `--fit: ${fit.toFixed(2)}` : undefined}
  data-identity
  data-letters={pictured || shown ? undefined : letters.join('')}
>
  {#if shown}
    <img src={shown} alt="" draggable="false" class="block size-full rounded-full object-cover" data-photo />
  {:else if pictured}<IdentityPicture email={pictured} color={who ? null : color} />{/if}
</span>
