<script lang="ts">
  // "Chats may continue in" (docs/design/redesign/accounts-settings.md 2.5, A5): for an organization's
  // account, the other accounts its chats may go on in, each off until the user switches it on. The
  // core keeps and enforces the switches, for moves and hand-offs alike.
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { CardList, SettingRow, Switch } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  let { view }: { view: ProfileView } = $props();
  const t = i18n.t;

  let others = $derived(accounts.live.filter((v) => v.profile.id !== view.profile.id));
  /** The switches whose change is on its way, and why the last change of each was not made. */
  const saving = new SvelteSet<string>();
  const failed = new SvelteMap<string, string>();

  async function turn(target: string, on: boolean): Promise<void> {
    saving.add(target);
    failed.delete(target);
    const refused = await accounts.setContinue(view.profile.id, target, on);
    saving.delete(target);
    if (refused) failed.set(target, refused.message);
  }
</script>

<CardList
  label={t('continue.rules.card')}
  labelTone="plain"
  density="settings"
  data-settings-group="continue-in"
  data-setting-row="continue-in"
>
  {#each others as other (other.profile.id)}
    {@const on = view.continueTo.includes(other.profile.id)}
    {@const reason = failed.get(other.profile.id)}
    <SettingRow
      label={other.profile.label}
      detail={reason === undefined ? undefined : t('settings.state.notSaved', { reason })}
      detailTone={reason === undefined ? undefined : 'error'}
      data-setting-row="continue-{other.profile.id}"
    >
      {#snippet leading()}<AccountMark account={other} size={22} />{/snippet}
      <Switch
        checked={on}
        busy={saving.has(other.profile.id)}
        label={other.profile.label}
        onchange={(next) => void turn(other.profile.id, next)}
      />
    </SettingRow>
  {:else}
    <SettingRow label={t('continue.rules.none')} />
  {/each}
</CardList>
