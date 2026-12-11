<script lang="ts">
  // What is known of the site: how it is connected, what this
  // profile allowed it and blocked for it, what the page was refused, and for a file of the project
  // what it loads from the web or wants to. It opens from the site's mark, the blocked mark and a
  // file's chip, under the field's left edge. Allowing the web for a file and going offline are the
  // user's clicks here; nothing else is decided in it.
  import {
    displayAddress,
    REASON_LABEL,
    REFUSED_LABEL,
    ruleSite,
    siteState,
    type SiteState,
  } from '$lib/browser/model';
  import type { SiteFeature, SiteRule } from '$lib/browser/port';
  import type { Page } from '$lib/browser/store.svelte';
  import {
    Button,
    CardList,
    CutText,
    ErrorState,
    IconButton,
    ItemRow,
    Popover,
    Tip,
  } from '@monolith/design-system';
  import type { IconComponent } from '@monolith/design-system';
  import {
    Ban,
    Clipboard,
    File,
    Globe,
    LaptopMinimal,
    Lock,
    MapPin,
    Mic,
    TriangleAlert,
    Video,
    X,
  } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';

  let {
    page,
    open = $bindable(false),
    anchor,
    opener,
  }: {
    page: Page;
    open: boolean;
    /** The field: it hangs from its left edge. */
    anchor: HTMLElement | null;
    /** The mark or chip that opened it, which closes it again. */
    opener: HTMLElement | null;
  } = $props();
  const t = i18n.t;

  let info = $derived(page.info);
  let local = $derived(page.target !== null || info?.local === true);
  let site = $derived<SiteState>(
    siteState({ local, url: info?.url ?? null, certificate: info?.error === 'certificate' }),
  );
  let web = $derived(info?.web ?? []);
  /** The site's origin; none for a file, nor for a page without one (`about:blank` has "null"). */
  let origin = $derived.by(() => {
    try {
      const at = local || !info ? null : new URL(info.url).origin;
      return at && at !== 'null' ? at : null;
    } catch {
      return null;
    }
  });
  let title = $derived(local ? (page.target?.path ?? '') : displayAddress(page.address).host);
  let known = $derived(origin ? browser.rules(page.identity) : []);
  let rules = $derived((known ?? []).filter((r) => r.origin === origin));
  let allowed = $derived(rules.filter((r) => r.allow));
  let never = $derived(rules.filter((r) => !r.allow));
  let wanted = $derived(local ? browser.wanted(page) : []);
  /** What the page was refused; for a file, the sites it wants are not that: they have their own list. */
  let refused = $derived(
    page.blocked.filter(
      (b) =>
        !(
          local &&
          b.what === 'request' &&
          b.reason === 'offline' &&
          b.host !== null &&
          (wanted.includes(b.host) || web.includes(b.host))
        ),
    ),
  );
  /** The page's own host, as the engine names a refused one: without the port. */
  let host = $derived(origin ? new URL(origin).hostname : null);
  let managed = $derived(browser.status?.managed.blockExternal === true);

  /** How the page is connected; for nothing that arrived yet, no word: it would not be true. */
  const STATE: Readonly<Record<SiteState, { icon: IconComponent; text: MessageKey | null }>> = {
    https: { icon: Lock, text: 'browser.state.encrypted' },
    http: { icon: TriangleAlert, text: 'browser.state.plain' },
    certificate: { icon: TriangleAlert, text: 'browser.state.certificate' },
    loopback: { icon: LaptopMinimal, text: 'browser.state.computer' },
    file: { icon: File, text: 'browser.state.file' },
    none: { icon: Globe, text: null },
  };
  const FEATURE: Readonly<Record<SiteFeature, { icon: IconComponent; text: MessageKey }>> = {
    camera: { icon: Video, text: 'browser.feature.camera' },
    microphone: { icon: Mic, text: 'browser.feature.microphone' },
    location: { icon: MapPin, text: 'browser.feature.location' },
    clipboardRead: { icon: Clipboard, text: 'browser.feature.clipboardRead' },
  };
  let Icon = $derived(STATE[site].icon);
  let stateText = $derived.by(() => {
    if (site === 'file' && web.length === 0) return t('browser.state.offline');
    const text = STATE[site].text;
    return text ? t(text) : null;
  });
  /** A warning is in the attention tone, as on the field's mark. */
  let warns = $derived(site === 'http' || site === 'certificate');

  // What this profile answered for the site is read when the popover opens.
  $effect(() => {
    if (open && origin) void browser.loadRules(page.identity);
  });
</script>

{#snippet forget(rule: SiteRule)}
  <!-- Named as in Settings › Browser: every rule of the popover has one. Near its card's corner:
       3 round. -->
  <IconButton
    label={t('browser.site.forget')}
    aria-label={t('browser.settings.forgetOf', {
      feature: t(FEATURE[rule.feature].text),
      host: ruleSite(rule.origin),
    })}
    icon={X}
    size="sm"
    iconSize={14}
    corner="2xs"
    class="-mr-1.5"
    tip="top"
    onclick={() => void browser.forgetSite(page.identity, rule)}
  />
{/snippet}

<Popover.Root bind:open>
  <Popover.Content
    label={t('browser.bar.site')}
    {anchor}
    keep={opener}
    width={330}
    pad="info"
    data-browser-site-popover={site}
    data-measure="browser-site"
  >
    <div class="flex items-center gap-icon">
      <Icon size={16} class={cn('shrink-0', warns && 'text-attention')} />
      <div class="grid min-w-0 leading-snug">
        <CutText text={title} tip class="font-semibold" data-browser-site-title />
        {#if stateText}<span class="text-muted" data-browser-site-state>{stateText}</span>{/if}
      </div>
    </div>

    {#if known === null}
      <section class="grid" aria-label={t('browser.site.allowed')}>
        <p class="pt-3.5 pb-1.5 text-row font-semibold" aria-hidden="true">{t('browser.site.allowed')}</p>
        <CardList>
          <ErrorState
            scale="row"
            text={t('browser.site.unread')}
            actions={[
              { label: t('browser.page.tryAgain'), onclick: () => void browser.loadRules(page.identity) },
            ]}
          />
        </CardList>
      </section>
    {:else if allowed.length > 0}
      <section class="grid" aria-label={t('browser.site.allowed')} data-browser-site-group="allowed">
        <p class="pt-3.5 pb-1.5 text-row font-semibold" aria-hidden="true">{t('browser.site.allowed')}</p>
        <CardList>
          {#each allowed as rule (rule.feature)}
            <ItemRow
              size="popover"
              icon={FEATURE[rule.feature].icon}
              title={t(FEATURE[rule.feature].text)}
              data-browser-site-row
            >
              {#snippet trailing()}{@render forget(rule)}{/snippet}
            </ItemRow>
          {/each}
        </CardList>
      </section>
    {/if}

    {#if never.length > 0 || refused.length > 0}
      <section class="grid" aria-label={t('browser.site.blocked')} data-browser-site-group="blocked">
        <p class="pt-3.5 pb-1.5 text-row font-semibold" aria-hidden="true">{t('browser.site.blocked')}</p>
        <CardList>
          <div class="max-h-list overflow-y-auto [&>*+*]:border-t" data-measure="browser-site-blocked">
            {#each never as rule (rule.feature)}
              <ItemRow size="popover" icon={Ban} title={t(FEATURE[rule.feature].text)} data-browser-site-row>
                {#snippet trailing()}{@render forget(rule)}{/snippet}
              </ItemRow>
            {/each}
            {#each refused as b (`${b.what}|${b.reason}|${b.host}`)}
              <!-- The reason opens over the row, inside the popover: beside it a live page would cover it. -->
              <Tip text={b.reason ? t(REASON_LABEL[b.reason]) : ''} side="top">
                {#snippet children({ props })}
                  <ItemRow
                    {...props}
                    size="popover"
                    icon={Ban}
                    title={t(REFUSED_LABEL[b.what])}
                    source={b.host && b.host !== host ? b.host : undefined}
                    data-browser-refused={b.what}
                    data-browser-site-row
                  />
                {/snippet}
              </Tip>
            {/each}
          </div>
        </CardList>
      </section>
    {/if}

    {#if local && web.length > 0}
      <section class="grid" aria-label={t('browser.site.loads')} data-browser-site-group="loads">
        <p class="pt-3.5 pb-1.5 text-row font-semibold" aria-hidden="true">{t('browser.site.loads')}</p>
        <CardList>
          {#each web as name (name)}
            <ItemRow size="popover" icon={Globe} title={name} data-browser-site-row />
          {/each}
        </CardList>
      </section>
    {/if}

    {#if wanted.length > 0}
      <section class="grid" aria-label={t('browser.site.wants')} data-browser-site-group="wants">
        <p class="pt-3.5 pb-1.5 text-row font-semibold" aria-hidden="true">{t('browser.site.wants')}</p>
        <CardList>
          {#each wanted as name (name)}
            <ItemRow size="popover" icon={Globe} title={name} data-browser-site-row />
          {/each}
        </CardList>
      </section>
    {/if}

    {#if local && managed}
      <p class="mt-3 text-muted">{t('browser.site.managed')}</p>
    {:else if local}
      {#if wanted.length > 0}
        <Button
          variant="primary"
          full
          class="mt-3"
          onclick={() => void browser.loadFromWeb(page.id, [...web, ...wanted])}
          data-browser-allow-web
        >
          {t('browser.site.allow')}
        </Button>
      {/if}
      {#if web.length > 0}
        <Button full class="mt-3" onclick={() => void browser.loadFromWeb(page.id, [])} data-browser-offline>
          {t('browser.site.offline')}
        </Button>
      {/if}
    {/if}
  </Popover.Content>
</Popover.Root>
