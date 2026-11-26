<script lang="ts">
  // An author's ring (docs/design/redesign/git.md 2.0): initials in a colour of the e-mail's. No picture is
  // fetched from anywhere.
  import { ProfileRing } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { authorInitials } from '$lib/git/authors';
  import { ringColor } from '$lib/identity';

  interface Props {
    name: string;
    email: string;
    size?: 20 | 22;
    /** Its name stands beside it. */
    bare?: boolean;
  }

  let { name, email, size = 20, bare = false }: Props = $props();

  let who = $derived([name, email].filter(Boolean).map(visibleText).join(', '));
</script>

<ProfileRing
  initials={authorInitials(name || email)}
  color={ringColor(email || name)}
  {size}
  label={bare ? undefined : who}
/>
