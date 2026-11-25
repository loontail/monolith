<script lang="ts">
  // A Git profile's ring (docs/design/redesign/git-profiles.md 2.0): its letters in a ring of its
  // colour. Without a colour the ring is the neutral one of a repository's own identity. Its label
  // stands beside it or is the name of the button it is in.
  import { ProfileRing, StateMark } from '$lib/components/ui';

  interface Props {
    letters: string;
    /** #rrggbb; null: the neutral ring. */
    color: string | null;
    size: 18 | 20 | 24 | 28 | 44;
    /** A dot at the top right: something is not as it was written. */
    dot?: boolean;
    /** Half seen: it is being written. */
    dim?: boolean;
  }

  let { letters, color, size, dot = false, dim = false }: Props = $props();
</script>

<span class={['relative inline-flex shrink-0', dim && 'opacity-50']} aria-hidden="true" data-git-profile-mark>
  <ProfileRing initials={letters} color={color ?? ''} {size} />
  {#if dot}
    <span class="absolute -top-px -right-px flex" data-mark-dot><StateMark state="needsYou" /></span>
  {/if}
</span>
