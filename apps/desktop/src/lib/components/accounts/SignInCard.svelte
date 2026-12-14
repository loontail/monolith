<script lang="ts">
  // An account's sign-in, in Settings: until when, or
  // what is the matter with it, and the way to sign in. While it signs in again, its steps stand here.
  import { signInRow } from '$lib/accounts/signin';
  import { Button, CardList, SettingRow } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts, limits, link } from '$lib/stores';
  import SignInSteps from './SignInSteps.svelte';

  let { view }: { view: ProfileView } = $props();

  const t = i18n.t;
  let id = $derived(view.profile.id);
  let here = $derived(link.kind === 'again' && link.account === id && link.place === 'card');
  let row = $derived(signInRow(view, limits.now));

  // What the CLI said first, then a sign-in shared with another account; else how it is signed in.
  let detail = $derived.by(() => {
    if (row.detail !== null) return row.detail;
    const same = view.sameAccountAs
      .map((other) => accounts.view(other))
      .filter((other) => other !== undefined && !other.removed)
      .map((other) => other?.profile.label);
    if (same.length > 0) return t('account.signIn.same', { accounts: same.join(', ') });
    return row.how ? t(row.how.text, row.how.params) : undefined;
  });

  const again = () => void accounts.signInAgain(id, 'card');
</script>

<CardList
  label={t('account.card.signIn')}
  labelTone="plain"
  density="settings"
  data-settings-group="sign-in"
  data-sign-in={view.signIn}
>
  {#if here}
    <SignInSteps cancel />
  {:else}
    <SettingRow
      label={t(row.text, row.params)}
      tone={row.tone}
      {detail}
      data-setting-row="sign-in"
      data-measure="setting-row"
    >
      {#if row.action === 'useIt'}
        <Button variant="ghost" size="sm" onclick={again}>{t('account.signIn.again')}</Button>
        <Button size="sm" onclick={() => accounts.ask('useIt', id)}>{t('account.signIn.useIt')}</Button>
      {:else if row.action === 'signIn'}
        <Button variant="primary" size="sm" onclick={again}>{t('account.signIn.action')}</Button>
      {:else}
        <Button size="sm" onclick={again}>{t('account.signIn.again')}</Button>
      {/if}
    </SettingRow>
  {/if}
</CardList>
