<script lang="ts">
  // "Allowed to sites" (docs/design/redesign/browser.md 2.11): one row for each answer a site was given
  // and that is remembered, over all profiles, with Forget. The profile's mark stands before the
  // feature only where more than one profile has answers.
  import { untrack } from 'svelte';
  import { errorKey, FEATURE_LABEL, identityKey, siteOf, type Identity } from '$lib/browser/model';
  import type { SiteRule } from '$lib/browser/port';
  import type { PageError } from '$lib/browser/store.svelte';
  import { EmptyState, IconButton, SettingRow, Skeleton } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import IdentityMark from '../../browser/IdentityMark.svelte';
  import Late from '../Late.svelte';
  import RowState from '../RowState.svelte';

  const t = i18n.t;

  interface Given {
    identity: Identity;
    rule: SiteRule;
  }
  let given = $state.raw<readonly Given[] | null>(null);
  /** Some answers could not be read the last time: said until they are, also while asked again. */
  let lost = $state(false);
  let reading = $state(true);
  let turn = 0;

  async function read(identities: readonly Identity[]): Promise<void> {
    const mine = ++turn;
    reading = true;
    const lists = await Promise.all(identities.map((identity) => browser.sites(identity)));
    // Asked again meanwhile: that answer counts.
    if (mine !== turn) return;
    reading = false;
    // One that cannot be read is not none.
    lost = lists.includes(null);
    given = lost
      ? null
      : identities.flatMap((identity, i) => (lists[i] ?? []).map((rule) => ({ identity, rule })));
  }

  /** Who there is, and whose data is not just going: their answers go with it. */
  let there = $derived(browser.identities.filter((identity) => !browser.clearing(identity)));
  let whose = $derived(there.map(identityKey).join());
  $effect(() => {
    if (whose && browser.status?.profiles) untrack(() => void read(there));
  });
  /** The status was read and has no profiles: the database is not open, and nothing reads them. */
  let noDatabase = $derived(browser.status !== null && browser.status.profiles === null);
  /** The status never came. */
  let unread = $derived(browser.status === null && browser.statusFailed);

  /** The status is asked for again. */
  let asking = $state(false);
  async function again(): Promise<void> {
    asking = true;
    try {
      if (!browser.status) await browser.refresh();
    } finally {
      asking = false;
    }
    if (browser.status?.profiles) await read(there);
  }

  let several = $derived(new Set(given?.map((g) => identityKey(g.identity))).size > 1);
  const host = (rule: SiteRule) => {
    const site = siteOf(rule.origin);
    return site.connection === 'plain' ? rule.origin : site.host || rule.origin;
  };
  const keyOf = (g: Given) => `${identityKey(g.identity)}|${g.rule.origin}|${g.rule.feature}`;

  /** Why a Forget did not happen, by row; until the next Forget. */
  let failed = $state<Partial<Record<string, string>>>({});

  async function forget(g: Given): Promise<void> {
    const key = keyOf(g);
    failed = { ...failed, [key]: undefined };
    const said = { onerror: (e: PageError) => (failed = { ...failed, [key]: t(errorKey(e.code)) }) };
    if (await browser.forgetSite(g.identity, g.rule, said)) await read(there);
  }

  /** The rows as they were drawn last. */
  let drawn: readonly string[] = [];
  // A row that goes while its Forget has the focus hands it on: to the next row's Forget, else the
  // one before, else the choice of the search above the card, so that it stays in the page.
  $effect.pre(() => {
    const now = given?.map(keyOf) ?? [];
    const before = drawn;
    drawn = now;
    const card = document.querySelector<HTMLElement>('[data-settings-group="sites"]');
    const at = document.activeElement;
    const gone = at instanceof HTMLElement && card?.contains(at) ? at.dataset.browserForget : undefined;
    if (gone === undefined || now.includes(gone)) return;
    const i = before.indexOf(gone);
    const heir =
      before.slice(i + 1).find((key) => now.includes(key)) ??
      [...before.slice(0, Math.max(i, 0))].reverse().find((key) => now.includes(key));
    queueMicrotask(() => {
      const buttons = [...(card?.querySelectorAll<HTMLElement>('[data-browser-forget]') ?? [])];
      const to = buttons.find((button) => heir !== undefined && button.dataset.browserForget === heir);
      (to ?? document.querySelector<HTMLElement>('[data-settings-page] [data-browser-search]'))?.focus();
    });
  });
</script>

{#if noDatabase}
  <EmptyState scale="row" text={t('browser.settings.noDatabase')} data-browser-unknown />
{:else if given}
  {#each given as g (keyOf(g))}
    {@const feature = t(FEATURE_LABEL[g.rule.feature])}
    {@const key = keyOf(g)}
    <SettingRow
      label={host(g.rule)}
      detail={failed[key]}
      detailTone="error"
      data-browser-site={g.rule.origin}
    >
      {#if several}<IdentityMark identity={g.identity} size={18} alone />{/if}
      <span class="shrink-0 text-muted">
        {g.rule.allow ? feature : t('browser.settings.blockedRule', { feature })}
      </span>
      <IconButton
        icon={X}
        iconSize={15}
        label={t('browser.settings.forget')}
        aria-label={t('browser.settings.forgetOf', { feature, host: host(g.rule) })}
        onclick={() => void forget(g)}
        data-browser-forget={key}
      />
    </SettingRow>
  {:else}
    <EmptyState scale="row" text={t('browser.settings.none')} data-browser-sites-none />
  {/each}
{:else if unread || lost}
  <!-- Busy while it asks again: "Try again" stays, and so does the focus. -->
  <RowState
    label={t('browser.settings.sites')}
    busy={unread ? asking : reading}
    failed={unread ? t('browser.page.unread') : t('browser.error.failed')}
    onretry={() => void again()}
  />
{:else}
  <Late>
    <div class="px-3.5 py-3" data-browser-loading><Skeleton lines={3} label={t('ui.loading')} /></div>
  </Late>
{/if}
