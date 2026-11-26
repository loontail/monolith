<script lang="ts">
  // "Remove {label}?" (docs/design/redesign/git-profiles.md 2.1): the repositories that go back to
  // their own Git settings, and for a profile with sign-ins of its own whether they go too (the
  // addresses the core lists). The machine profile's sign-ins belong to the user's other tools and
  // are never offered.
  import { Checkbox, ConfirmDialog } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { listNames, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  const t = i18n.t;

  let asked = $derived(gitProfiles.dialog?.kind === 'remove' ? gitProfiles.dialog : null);
  let profile = $derived(gitProfiles.view(asked?.id));
  let busy = $state(false);
  let refused = $state<string | null>(null);
  let signOut = $state(true);

  /** The addresses of the sign-ins the profile keeps on its own. */
  let own = $derived(profile && !profile.machine ? (asked?.plan?.signOut ?? []) : []);
  let names = $derived((asked?.plan?.repos ?? []).map((r) => r.name));
  let text = $derived.by(() => {
    if (asked?.failed) return refusalText(t, asked.failed);
    if (names.length === 0) return undefined;
    const list = listNames(names, t('gitProfiles.removeAnd'), (count) =>
      t('gitProfiles.removeMore', { count }),
    );
    return t(names.length === 1 ? 'gitProfiles.removeOne' : 'gitProfiles.removeMany', { names: list });
  });

  $effect(() => {
    if (asked) {
      signOut = true;
      refused = null;
    }
  });

  async function remove(): Promise<void> {
    if (!asked || busy) return;
    busy = true;
    const error = await gitProfiles.remove(asked.id, own.length > 0 && signOut, (kept) =>
      t('gitProfiles.kept', { names: kept.join(', ') }),
    );
    busy = false;
    refused = error ? refusalText(t, error) : null;
  }

  function cancel(): void {
    if (!busy && gitProfiles.dialog?.kind === 'remove') gitProfiles.dialog = null;
  }
</script>

<ConfirmDialog
  open={asked !== null && profile !== undefined}
  title={t('gitProfiles.removeTitle', { label: profile?.label ?? '' })}
  {text}
  confirm={{
    label: t('gitProfiles.removeAction'),
    danger: true,
    busy: busy || (asked !== null && asked.plan === null && !asked.failed),
  }}
  onconfirm={() => void remove()}
  oncancel={cancel}
>
  {#if own.length > 0}
    <Checkbox checked={signOut} onchange={(on) => (signOut = on)} data-remove-sign-out>
      {t('gitProfiles.removeSignOut', { hosts: own.join(', ') })}
    </Checkbox>
  {/if}
  {#if refused}<p class="text-label text-error" role="alert">{refused}</p>{/if}
</ConfirmDialog>
