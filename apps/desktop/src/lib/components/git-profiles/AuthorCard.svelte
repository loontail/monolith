<script lang="ts">
  // The card "Author" of a Git profile (docs/design/redesign/git-profiles.md 2.1): the name and the
  // e-mail its commits carry, and whether they are signed. A change is written into every repository
  // of the profile; what could not be written is said under the card.
  import { CardList } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { emailProblem, FIELD_WORDS, LIMITS, nameProblem, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import SigningRows from './SigningRows.svelte';
  import ValueRow from './ValueRow.svelte';

  let { profile }: { profile: GitProfileView } = $props();
  const t = i18n.t;

  async function save(patch: { authorName: string } | { authorEmail: string }): Promise<string | null> {
    const refused = await gitProfiles.update(profile.id, patch);
    return refused === null ? null : refusalText(t, refused);
  }
</script>

<CardList
  label={t('gitProfiles.author')}
  labelTone="plain"
  density="settings"
  data-settings-group="git-author"
>
  <ValueRow
    label={t('gitProfiles.name')}
    value={profile.authorName}
    row="git-profile-name"
    maxlength={LIMITS.name}
    validate={(name) => {
      const problem = nameProblem(name);
      return problem ? t(FIELD_WORDS[problem]) : null;
    }}
    save={(authorName) => save({ authorName })}
  />
  <ValueRow
    label={t('gitProfiles.email')}
    value={profile.authorEmail}
    row="git-profile-email"
    type="email"
    maxlength={LIMITS.email}
    validate={(email) => {
      const problem = emailProblem(email);
      return problem ? t(FIELD_WORDS[problem]) : null;
    }}
    save={(authorEmail) => save({ authorEmail })}
  />
  <SigningRows {profile} disabled={gitProfiles.gitMissing} />
</CardList>
