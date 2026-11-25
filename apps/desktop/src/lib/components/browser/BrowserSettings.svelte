<script lang="ts">
  // Settings › Browser (W4-08b; D4): search, what goes to third parties, and the identities ("Stay
  // signed in", what each site was given, clear). Every change is a click; opening this starts
  // nothing and asks nobody.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { ENGINES, FEATURE_LABEL, identityKey } from '$lib/browser/model';
  import type { BrowserSettings, SiteRule } from '$lib/browser/port';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { Identity } from '$lib/ipc/bindings';
  import { browser } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { identityName } from './identity';
  import IdentityMark from './IdentityMark.svelte';

  const t = i18n.t;
  let reading = $state(true);
  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    await (browser.status ? browser.refreshIdentities() : browser.refresh());
    reading = false;
  }
  void read();

  let settings = $derived(browser.settings);
  let can = $derived(browser.status?.capabilities ?? null);
  let identities = $derived(browser.identities);
  const isOpen = (identity: Identity) =>
    browser.status?.identities.some((v) => v.running && identityKey(v.identity) === identityKey(identity)) ===
    true;

  interface Switch {
    id: 'smartScreen' | 'componentUpdates';
    label: MessageKey;
    note: MessageKey;
    shown: boolean;
  }
  let switches = $derived<Switch[]>([
    {
      id: 'smartScreen',
      label: 'browser.setting.smart',
      note: 'browser.setting.smart.note',
      shown: can?.smartScreen === true,
    },
    {
      id: 'componentUpdates',
      label: 'browser.setting.components',
      note: 'browser.setting.components.note',
      shown: can?.runtimeServices === true,
    },
  ]);

  function flip(id: Switch['id']): void {
    if (settings) void browser.setSettings({ [id]: !settings[id] });
  }

  async function pickSearch(select: HTMLSelectElement): Promise<void> {
    const search = select.value as BrowserSettings['search'];
    // It shows what is stored.
    if (!(await browser.setSettings({ search }))) select.value = browser.settings?.search ?? 'ask';
  }

  // The sites of one identity, read when it is unfolded.
  let open = $state<string | null>(null);
  let sites = $state.raw<SiteRule[] | 'reading' | 'unread'>('reading');
  async function unfold(identity: Identity): Promise<void> {
    const key = identityKey(identity);
    if (open === key) {
      open = null;
      return;
    }
    open = key;
    sites = 'reading';
    await readSites(identity);
  }
  async function readSites(identity: Identity): Promise<void> {
    const rules = await browser.sites(identity);
    if (open === identityKey(identity)) sites = rules ?? 'unread';
  }
  async function forget(identity: Identity, rule: SiteRule): Promise<void> {
    await browser.forgetSite(identity, rule);
    await readSites(identity);
  }

  /** Whose data a click clears, once it is confirmed. */
  let asked = $state.raw<Identity | null>(null);
  async function clear(): Promise<void> {
    const identity = asked;
    asked = null;
    if (!identity) return;
    // What is unfolded may be deleted: it is read again when it is unfolded.
    open = null;
    await browser.clearData(identity);
  }
</script>

{#snippet toggle(id: string, on: boolean, run: () => void, disabled = false)}
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-labelledby="browser-{id}-label"
    {disabled}
    class={cn(
      'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors disabled:opacity-40',
      on ? 'border-fg bg-fg' : 'border-line-strong bg-transparent',
    )}
    onclick={run}
  >
    <span
      class={cn('size-4 rounded-full transition-transform', on ? 'translate-x-4 surface-ground' : 'bg-muted')}
    ></span>
  </button>
{/snippet}

{#snippet unread(again: () => void)}
  <p class="flex items-center gap-2 text-caption text-muted" role="status" data-browser-unread>
    {t('browser.setting.unread')}
    <Button size="sm" variant="ghost" onclick={again}>{t('browser.state.tryAgain')}</Button>
  </p>
{/snippet}

{#if browser.status && !browser.available}
  <p class="text-base text-muted">{t('browser.error.unsupported')}</p>
{:else if settings}
  <div class="flex max-w-[620px] flex-col gap-3" data-browser-settings>
    <div class="rounded-md border border-line px-4 py-3" data-setting="browser-search">
      <div class="flex items-start justify-between gap-6">
        <div class="min-w-0">
          <p id="browser-search-label" class="text-base font-medium text-fg">
            {t('browser.setting.search')}
          </p>
          <p class="mt-0.5 text-label leading-5 text-muted">
            {t('browser.setting.search.note')}
          </p>
        </div>
        <select
          class="h-7 shrink-0 rounded-sm border border-line-strong surface-card px-2 text-label text-fg outline-none focus:border-fg"
          aria-labelledby="browser-search-label"
          value={settings.search}
          onchange={(e) => void pickSearch(e.currentTarget)}
        >
          <option value="ask">{t('browser.setting.search.ask')}</option>
          {#each ENGINES as engine (engine.id)}<option value={engine.id}>{engine.label}</option>{/each}
        </select>
      </div>
    </div>

    {#each switches.filter((s) => s.shown) as s (s.id)}
      <div
        class="flex items-start justify-between gap-6 rounded-md border border-line px-4 py-3"
        data-setting="browser-{s.id}"
      >
        <div class="min-w-0">
          <p id="browser-{s.id}-label" class="text-base font-medium text-fg">{t(s.label)}</p>
          <p class="mt-0.5 text-label leading-5 text-muted">{t(s.note)}</p>
        </div>
        {@render toggle(s.id, settings[s.id], () => flip(s.id))}
      </div>
    {/each}
    {#if browser.status?.stale}
      <p class="px-1 text-caption text-faint" role="status" data-browser-stale>
        {t('browser.setting.stale')}
      </p>
    {/if}

    <h3 class="mt-3 text-base font-medium text-fg">{t('browser.identities')}</h3>
    <p class="-mt-2 text-label leading-5 text-muted">{t('browser.identities.note')}</p>
    <div class="overflow-hidden rounded-md border border-line">
      {#each identities as identity, i (identityKey(identity))}
        {@const key = identityKey(identity)}
        {@const keeps = browser.keeps(identity)}
        {@const clearing = browser.clearing(identity)}
        <div
          class={cn('px-4 py-2.5', i > 0 && 'border-t border-line')}
          aria-busy={clearing}
          data-browser-identity-row={key}
        >
          <div class="flex items-center gap-2.5">
            <IdentityMark {identity} size={18} />
            <span class="min-w-0 flex-1 truncate text-base text-fg">
              {identityName(identity)}
              {#if isOpen(identity)}<span class="text-caption text-faint">
                  · {t('browser.identities.running')}
                </span>{/if}
            </span>
            {#if identity.kind === 'private'}
              <span class="text-caption text-faint">{t('browser.identity.privateNote')}</span>
            {:else}
              <span id="browser-keep-{key}-label" class="text-caption text-muted">
                {t('browser.identities.keep')}
              </span>
              {@render toggle(`keep-${key}`, keeps, () => void browser.setKeep(identity, !keeps), clearing)}
            {/if}
          </div>
          <div class="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              class="flex items-center gap-1 rounded-sm px-1 py-0.5 text-caption text-muted hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40"
              aria-expanded={open === key}
              disabled={clearing}
              onclick={() => void unfold(identity)}
              data-browser-sites={key}
            >
              <ChevronRight class={cn('size-3 transition-transform', open === key && 'rotate-90')} />
              {t('browser.identities.sites')}
            </button>
            <span class="flex-1"></span>
            <Button
              size="sm"
              variant="ghost"
              disabled={clearing}
              onclick={() => (asked = identity)}
              data-browser-clear={key}
            >
              {#if clearing}<LoaderCircle class="size-3.5 animate-spin" />{/if}
              {t('browser.identities.clear')}
            </Button>
          </div>
          {#if open === key && sites === 'reading'}
            <p class="mt-1 pl-5 text-caption text-faint" role="status">{t('browser.loading')}</p>
          {:else if open === key && sites === 'unread'}
            <div class="mt-1 pl-5">{@render unread(() => void readSites(identity))}</div>
          {:else if open === key && typeof sites === 'object'}
            <ul class="mt-1 flex flex-col gap-0.5 pl-5 text-caption" data-browser-site-list>
              {#each sites as rule (`${rule.origin}|${rule.feature}`)}
                <li class="flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate font-mono text-caption text-nav">{rule.origin}</span>
                  <span class="text-muted">
                    {t(FEATURE_LABEL[rule.feature])} · {rule.allow
                      ? t('browser.identities.allowed')
                      : t('browser.identities.refused')}
                  </span>
                  <Button size="sm" variant="ghost" onclick={() => void forget(identity, rule)}>
                    {t('browser.identities.forget')}
                  </Button>
                </li>
              {:else}
                <li class="text-faint">{t('browser.identities.noSites')}</li>
              {/each}
            </ul>
          {/if}
        </div>
      {/each}
    </div>
  </div>
{:else if reading}
  <p class="text-base text-muted" role="status">{t('browser.loading')}</p>
{:else}
  {@render unread(() => void read())}
{/if}

<AlertDialog.Root
  open={asked !== null}
  onOpenChange={(next) => {
    if (!next) asked = null;
  }}
>
  <AlertDialog.Content>
    {#if asked}
      <AlertDialog.Header>
        <AlertDialog.Title>{t('browser.clear.title', { name: identityName(asked) })}</AlertDialog.Title>
        <AlertDialog.Description>{t('browser.clear.body')}</AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel>{t('browser.cancel')}</AlertDialog.Cancel>
        <AlertDialog.Action onclick={() => void clear()} data-browser-confirm>
          {t('browser.clear.yes')}
        </AlertDialog.Action>
      </AlertDialog.Footer>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
