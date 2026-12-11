<script lang="ts">
  // Who wrote a commit: the ring of the user's profile, with its picture, when the address is one of
  // its, else the picture the address makes in a hue of it, in a ring of that hue. One for the
  // commit, blame and Settings; the graph draws its own on the lanes (GraphCell). Of a
  // repository it holds the picture its connected host has of the author, as the graph does, else the
  // profile's account picture; with one of their commits there it asks the host for it. The tooltip
  // says the name and the address.
  import { ProfileRing } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { avatars } from '$lib/git/avatars.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import { personLetters } from '$lib/git-profiles/model';

  interface Props {
    name: string;
    email: string;
    size?: 16 | 20 | 22 | 28 | 32;
    /** Its name stands beside it: no tooltip of its own. */
    bare?: boolean;
    /** The repository (its id) whose host's picture of the author it holds. */
    repo?: string;
    /** A commit of theirs in `repo`: the host is asked about it for their picture. */
    commit?: string;
  }

  let { name, email, size = 20, bare = false, repo, commit }: Props = $props();

  void gitProfiles.ensure();

  let profile = $derived(gitProfiles.ofEmail(email));
  let who = $derived([name, email].filter(Boolean).map(visibleText).join(', '));
  $effect(() => {
    if (repo && commit && email) avatars.want(repo, email, commit);
  });
  let face = $derived((repo && email ? avatars.of(repo, email) : null) ?? profile?.photo ?? null);
</script>

<ProfileRing
  initials={profile?.initials ?? personLetters(name || email)}
  color={profile?.color ?? ''}
  picture={profile?.authorEmail}
  author={profile ? null : email || name}
  photo={face}
  {size}
  label={bare ? undefined : who}
  data-author-profile={profile?.id}
/>
