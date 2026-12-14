<script lang="ts">
  // A Git profile's ring: the account's picture it chose (`photo`), else the picture its e-mail makes,
  // in a ring of its colour (`ProfileRing`). Without a colour the ring is the neutral one of a repository's own
  // identity, with its letters. Its label stands beside it or is the name of the button it is in.
  import { ProfileRing, StateMark } from '@monolith/design-system';

  interface Props {
    letters: string;
    /** #rrggbb; null: the neutral ring. */
    color: string | null;
    /** The profile's author e-mail: its picture; null: its letters. */
    email?: string | null;
    /** The account's picture that stands for it (`GitProfileView.photo`). */
    photo?: string | null;
    size: 18 | 20 | 24 | 28 | 44;
    /** A dot at the top right: something is not as it was written. */
    dot?: boolean;
    /** Half seen: it is being written. */
    dim?: boolean;
  }

  let { letters, color, email = null, photo = null, size, dot = false, dim = false }: Props = $props();
</script>

<span class={['relative inline-flex shrink-0', dim && 'opacity-50']} aria-hidden="true" data-git-profile-mark>
  <ProfileRing initials={letters} color={color ?? ''} picture={email} {photo} {size} />
  {#if dot}
    <!-- 7 px at the ring's top right corner, clear of the letters. -->
    <StateMark state="needsYou" size="badge" class="absolute top-0 right-0" data-mark-dot />
  {/if}
</span>
