<script lang="ts">
  // Who wrote a commit: the ring of the user's profile, with
  // its picture, when the address is one of its, else the picture the address makes in a colour of
  // it. One for the commit, blame and Settings; the graph draws its own on the lanes (GraphCell). The
  // tooltip says the name and the address.
  import { ProfileRing } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import { personLetters } from '$lib/git-profiles/model';
  import { ringColor } from '$lib/identity';

  interface Props {
    name: string;
    email: string;
    size?: 20 | 22 | 28;
    /** Its name stands beside it: no tooltip of its own. */
    bare?: boolean;
  }

  let { name, email, size = 20, bare = false }: Props = $props();

  void gitProfiles.ensure();

  let profile = $derived(gitProfiles.ofEmail(email));
  let who = $derived([name, email].filter(Boolean).map(visibleText).join(', '));
</script>

<ProfileRing
  initials={profile?.initials ?? personLetters(name || email)}
  color={profile?.color ?? ringColor(email || name)}
  picture={profile?.authorEmail ?? (email || name)}
  {size}
  label={bare ? undefined : who}
  data-author-profile={profile?.id}
/>
