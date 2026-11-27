<script lang="ts">
  // "Chats may continue in" (docs/design/redesign/accounts-settings.md 2.5, A5): for an organization's
  // account, the other accounts its chats may go on in, each off until the user switches it on. The
  // core keeps and enforces the switches, for moves and hand-offs alike.
  import { CardList, SettingRow, Switch } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  let { view }: { view: ProfileView } = $props();
  const t = i18n.t;

  let others = $derived(accounts.live.filter((v) => v.profile.id !== view.profile.id));
  /** Switches on their way, and why the last change of one was not made. */
  let saving = $state<string | null>(null);
  let failed = $state<{ id: string; reason: string } | null>(null);

  async function turn(target: string, on: boolean): Promise<void> {
    saving = target;
    failed = null;
    const refused = await accounts.setContinue(view.profile.id, target, on);
    saving = null;
    if (refused) failed = { id: target, reason: refused.message };
  }
</script>

<CardList
  label={t('continue.rules.card')}
  labelTone="plain"
  density="settings"
  data-settings-group="continue-in"
>
  {#each others as other (other.profile.id)}
    {@const on = view.continueTo.includes(other.profile.id)}
    <SettingRow
      label={other.profile.label}
      detail={failed?.id === other.profile.id
        ? t('settings.state.notSaved', { reason: failed.reason })
        : undefined}
      detailTone={failed?.id === other.profile.id ? 'error' : undefined}
      data-setting-row="continue-{other.profile.id}"
    >
      {#snippet leading()}<AccountMark account={other} size={22} />{/snippet}
      <Switch
        checked={on}
        busy={saving === other.profile.id}
        label={other.profile.label}
        onchange={(next) => void turn(other.profile.id, next)}
      />
    </SettingRow>
  {:else}
    <SettingRow label={t('continue.rules.none')} />
  {/each}
</CardList>
