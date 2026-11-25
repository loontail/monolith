<script lang="ts">
  // What the sites were given, over all identities (redesign/browser.md 2.11 "Allowed to sites"): one
  // row for each answer that is remembered, with Forget.
  import { untrack } from 'svelte';
  import { FEATURE_LABEL, identityKey, siteOf, type Identity } from '$lib/browser/model';
  import type { SiteRule } from '$lib/browser/port';
  import { Button, IconButton } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import IdentityMark from './IdentityMark.svelte';

  const t = i18n.t;

  interface Given {
    identity: Identity;
    rule: SiteRule;
  }
  let given = $state.raw<readonly Given[] | null>(null);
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
    given = lists.includes(null)
      ? null
      : identities.flatMap((identity, i) => (lists[i] ?? []).map((rule) => ({ identity, rule })));
  }

  /** Who there is, and whose data is not just going: their answers go with it. */
  let there = $derived(browser.identities.filter((identity) => !browser.clearing(identity)));
  let whose = $derived(there.map(identityKey).join());
  $effect(() => {
    if (whose) untrack(() => void read(there));
  });
  /** Without the profiles nobody knows whose answers there are. */
  let known = $derived(browser.status !== null && browser.status.profiles !== null);
  /** The status was read and has no profiles: the database is not open, and nothing reads them. */
  let noDatabase = $derived(browser.status !== null && browser.status.profiles === null);
  async function again(): Promise<void> {
    if (!known) await browser.refreshProfiles();
    await read(there);
  }

  let several = $derived(new Set(given?.map((g) => identityKey(g.identity))).size > 1);
  const host = (rule: SiteRule) => {
    const site = siteOf(rule.origin);
    return site.connection === 'plain' ? rule.origin : site.host || rule.origin;
  };
  const keyOf = (g: Given) => `${identityKey(g.identity)}|${g.rule.origin}|${g.rule.feature}`;

  async function forget({ identity, rule }: Given): Promise<void> {
    await browser.forgetSite(identity, rule);
    await read(there);
  }

  let card = $state<HTMLElement | null>(null);
  /** The rows as they were drawn last. */
  let drawn: readonly string[] = [];
  // A row that goes while its Forget has the focus hands it on before it goes: to the next row's
  // Forget, else the one before, else the list itself.
  $effect.pre(() => {
    const now = given?.map(keyOf) ?? [];
    const before = drawn;
    drawn = now;
    const at = document.activeElement;
    const gone = at instanceof HTMLElement && card?.contains(at) ? at.dataset.browserForget : undefined;
    if (gone === undefined || now.includes(gone)) return;
    const i = before.indexOf(gone);
    const heir =
      before.slice(i + 1).find((key) => now.includes(key)) ??
      [...before.slice(0, Math.max(i, 0))].reverse().find((key) => now.includes(key));
    const buttons = [...(card?.querySelectorAll<HTMLElement>('[data-browser-forget]') ?? [])];
    (buttons.find((button) => heir !== undefined && button.dataset.browserForget === heir) ?? card)?.focus();
  });
</script>

<div
  class="overflow-hidden rounded-md border border-line"
  aria-busy={reading}
  tabindex="-1"
  bind:this={card}
  data-browser-sites
>
  {#if given && known}
    <ul class="divide-y divide-line">
      {#each given as g (keyOf(g))}
        {@const feature = t(FEATURE_LABEL[g.rule.feature])}
        <li class="flex min-h-[52px] items-center gap-2.5 px-3.5 py-2" data-browser-site={g.rule.origin}>
          <span class="min-w-0 flex-1 truncate text-base text-fg" title={g.rule.origin}>{host(g.rule)}</span>
          {#if several}<IdentityMark identity={g.identity} size={18} alone />{/if}
          <span class="shrink-0 text-base text-muted">
            {g.rule.allow ? feature : t('browser.sites.refused', { feature })}
          </span>
          <IconButton
            icon={X}
            iconSize={15}
            label={t('browser.sites.forget')}
            aria-label={t('browser.sites.forgetOf', { feature, host: host(g.rule) })}
            onclick={() => void forget(g)}
            data-browser-forget={keyOf(g)}
          />
        </li>
      {:else}
        <li class="px-3.5 py-3 text-base text-muted">{t('browser.sites.none')}</li>
      {/each}
    </ul>
  {:else if reading}
    <p class="px-3.5 py-3 text-base text-muted" role="status">{t('browser.loading')}</p>
  {:else if noDatabase}
    <p class="px-3.5 py-3 text-base text-muted" role="status" data-browser-unknown>
      {t('browser.setting.noDatabase')}
    </p>
  {:else}
    <div class="flex items-center gap-2 px-3.5 py-2 text-base text-muted" role="status" data-browser-unread>
      {t('browser.setting.unread')}
      <Button size="sm" variant="ghost" onclick={() => void again()}>
        {t('browser.state.tryAgain')}
      </Button>
    </div>
  {/if}
</div>
