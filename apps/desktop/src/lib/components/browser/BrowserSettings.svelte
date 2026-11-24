<script lang="ts">
  // Settings › Browser (W4-08b; D4): links, search, what goes to third parties, and the
  // identities: "Keep cookies", what each site was given, clear and delete. Every change is a
  // click; opening this starts nothing and asks nobody.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import { FEATURE_LABEL, identityKey, SEARCH_ENGINES, searchChoice } from '$lib/browser/model';
  import { browserPort, type BrowserSettings, type SiteRule } from '$lib/browser/port';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { Identity, IdentityView } from '$lib/ipc/bindings';
  import { accounts, browser } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProfileAvatar from '../ProfileAvatar.svelte';

  const t = i18n.t;
  void browser.ensure().then(() => browser.refreshIdentities());

  let settings = $derived(browser.settings);
  let can = $derived(browser.status?.capabilities ?? null);
  let identities = $derived(browser.status?.identities ?? []);

  let choice = $state<string | null>(null);
  let custom = $state('');
  let shownChoice = $derived(choice ?? searchChoice(settings?.search ?? ''));
  $effect(() => {
    if (settings && searchChoice(settings.search) === 'custom') custom = settings.search;
  });

  async function pickSearch(id: string): Promise<void> {
    choice = id;
    if (id === 'custom') return;
    const search = SEARCH_ENGINES.find((e) => e.id === id)?.url ?? '';
    if (await browser.setSettings({ search })) choice = null;
  }

  async function saveCustom(): Promise<void> {
    if (custom && custom !== settings?.search && (await browser.setSettings({ search: custom.trim() })))
      choice = null;
  }

  interface Switch {
    id: 'doNotTrack' | 'smartScreen' | 'componentUpdates';
    label: MessageKey;
    note: MessageKey;
    shown: boolean;
  }
  let switches = $derived<Switch[]>([
    {
      id: 'doNotTrack',
      label: 'browser.setting.dnt',
      note: 'browser.setting.dnt.note',
      shown: can?.doNotTrack === true,
    },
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
    if (!settings) return;
    const patch: Partial<BrowserSettings> = { [id]: !settings[id] };
    // Choosing here answers the first-use question too.
    if (id === 'smartScreen') patch.smartScreenAsked = true;
    void browser.setSettings(patch);
  }

  const profileOf = (identity: Identity) =>
    identity.kind === 'account' ? accounts.view(identity.id)?.profile : undefined;
  const nameOf = (identity: Identity): string =>
    identity.kind === 'account' ? (profileOf(identity)?.label ?? identity.id) : t('browser.identity.clean');

  // The sites of one identity, read when it is unfolded.
  let open = $state<string | null>(null);
  let sites = $state.raw<SiteRule[]>([]);
  async function unfold(view: IdentityView): Promise<void> {
    const key = identityKey(view.identity);
    if (open === key) {
      open = null;
      return;
    }
    open = key;
    await readSites(view.identity);
  }
  async function readSites(identity: Identity): Promise<void> {
    const r = await browserPort().sites(identity);
    if (open === identityKey(identity)) sites = r.status === 'ok' ? r.data : [];
  }
  async function forget(identity: Identity, rule: SiteRule): Promise<void> {
    await browserPort().forgetSite(identity, rule.origin, rule.feature);
    await readSites(identity);
  }

  let confirm = $state.raw<{ identity: Identity; whole: boolean } | null>(null);
  async function confirmed(): Promise<void> {
    const c = confirm;
    confirm = null;
    if (!c) return;
    open = null;
    await browser.clearData(c.identity, c.whole);
  }
</script>

{#snippet toggle(id: string, on: boolean, run: () => void)}
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-labelledby="browser-{id}-label"
    class={cn(
      'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
    )}
    onclick={run}
  >
    <span
      class={cn(
        'size-4 rounded-full transition-transform duration-150',
        on ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
      )}
    ></span>
  </button>
{/snippet}

{#if browser.status && !browser.available}
  <p class="text-[13px] text-muted-foreground">{t('browser.error.unsupported')}</p>
{:else if settings}
  <div class="flex max-w-[620px] flex-col gap-3" data-browser-settings>
    <div class="flex items-start justify-between gap-6 rounded-xl border border-border px-4 py-3">
      <div class="min-w-0">
        <p class="text-[13px] font-medium text-foreground">{t('browser.setting.links')}</p>
        <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t('browser.setting.links.note')}</p>
      </div>
      <div
        class="flex shrink-0 rounded-lg border border-border p-0.5"
        role="radiogroup"
        aria-label={t('browser.setting.links')}
      >
        {#each [false, true] as pane (pane)}
          <button
            type="button"
            role="radio"
            aria-checked={settings.linksInPane === pane}
            class={cn(
              'rounded-md px-2.5 py-1 text-[12px]',
              settings.linksInPane === pane
                ? 'bg-selected text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onclick={() => void browser.setSettings({ linksInPane: pane })}
          >
            {pane ? t('browser.setting.links.pane') : t('browser.setting.links.system')}
          </button>
        {/each}
      </div>
    </div>

    <div class="rounded-xl border border-border px-4 py-3" data-setting="browser-search">
      <div class="flex items-start justify-between gap-6">
        <div class="min-w-0">
          <p id="browser-search-label" class="text-[13px] font-medium text-foreground">
            {t('browser.setting.search')}
          </p>
          <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
            {t('browser.setting.search.note')}
          </p>
        </div>
        <select
          class="h-7 shrink-0 rounded-md border border-border-strong bg-input px-2 text-[12.5px] text-foreground outline-none focus:border-ring"
          aria-labelledby="browser-search-label"
          value={shownChoice}
          onchange={(e) => void pickSearch(e.currentTarget.value)}
        >
          <option value="none">{t('browser.setting.search.none')}</option>
          {#each SEARCH_ENGINES as engine (engine.id)}<option value={engine.id}>{engine.label}</option>{/each}
          <option value="custom">{t('browser.setting.search.custom')}</option>
        </select>
      </div>
      {#if shownChoice === 'custom'}
        <input
          class="mt-2.5 h-7 w-full rounded-md border border-border-strong bg-input px-2 font-mono text-[12px] text-foreground outline-none focus:border-ring"
          placeholder="https://search.example/?q=%s"
          aria-label={t('browser.setting.search.address')}
          spellcheck="false"
          bind:value={custom}
          onchange={() => void saveCustom()}
        />
      {/if}
    </div>

    {#each switches.filter((s) => s.shown) as s (s.id)}
      <div
        class="flex items-start justify-between gap-6 rounded-xl border border-border px-4 py-3"
        data-setting="browser-{s.id}"
      >
        <div class="min-w-0">
          <p id="browser-{s.id}-label" class="text-[13px] font-medium text-foreground">{t(s.label)}</p>
          <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t(s.note)}</p>
        </div>
        {@render toggle(s.id, settings[s.id], () => flip(s.id))}
      </div>
    {/each}
    <p class="px-1 text-[12px] text-faint">{t('browser.setting.next')}</p>

    <h3 class="mt-3 text-[13px] font-medium text-foreground">{t('browser.identities')}</h3>
    <p class="-mt-2 text-[12.5px] leading-5 text-muted-foreground">{t('browser.identities.note')}</p>
    <div class="overflow-hidden rounded-xl border border-border">
      {#each identities as view, i (identityKey(view.identity))}
        {@const key = identityKey(view.identity)}
        {@const profile = profileOf(view.identity)}
        <div class={cn('px-4 py-2.5', i > 0 && 'border-t border-border')} data-browser-identity-row={key}>
          <div class="flex items-center gap-2.5">
            {#if profile}
              <ProfileAvatar label={profile.label} color={profile.color} size={18} />
            {:else}
              <EyeOff class="size-4 text-faint" />
            {/if}
            <span class="min-w-0 flex-1 truncate text-[13px] text-foreground">
              {nameOf(view.identity)}
              {#if view.running}<span class="text-[11.5px] text-faint">
                  · {t('browser.identities.running')}
                </span>{/if}
            </span>
            {#if view.inPrivate}
              <span class="text-[12px] text-faint">{t('browser.identity.cleanNote')}</span>
            {:else}
              <span id="browser-keep-{key}-label" class="text-[12px] text-muted-foreground">
                {t('browser.identities.keep')}
              </span>
              {@render toggle(
                `keep-${key}`,
                view.keepData,
                () => void browser.setKeep(view.identity, !view.keepData),
              )}
            {/if}
          </div>
          <div class="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              class="flex items-center gap-1 rounded-md px-1 py-0.5 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
              aria-expanded={open === key}
              onclick={() => void unfold(view)}
              data-browser-sites={key}
            >
              <ChevronRight class={cn('size-3 transition-transform', open === key && 'rotate-90')} />
              {t('browser.identities.sites')}
            </button>
            <span class="flex-1"></span>
            <Button
              size="sm"
              variant="ghost"
              onclick={() => (confirm = { identity: view.identity, whole: false })}
              data-browser-clear={key}
            >
              {t('browser.identities.clear')}
            </Button>
            {#if !view.inPrivate}
              <Button
                size="sm"
                variant="ghost"
                onclick={() => (confirm = { identity: view.identity, whole: true })}
                data-browser-delete={key}
              >
                {t('browser.identities.delete')}
              </Button>
            {/if}
          </div>
          {#if open === key}
            <ul class="mt-1 flex flex-col gap-0.5 pl-5 text-[12px]" data-browser-site-list>
              {#each sites as rule (`${rule.origin}|${rule.feature}`)}
                <li class="flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate font-mono text-[11.5px] text-body">{rule.origin}</span>
                  <span class="text-muted-foreground">
                    {t(FEATURE_LABEL[rule.feature])} · {rule.allow
                      ? t('browser.identities.allowed')
                      : t('browser.identities.refused')}
                  </span>
                  <Button size="sm" variant="ghost" onclick={() => void forget(view.identity, rule)}>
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
{/if}

<AlertDialog.Root
  open={confirm !== null}
  onOpenChange={(next) => {
    if (!next) confirm = null;
  }}
>
  <AlertDialog.Content>
    {#if confirm}
      {@const name = nameOf(confirm.identity)}
      <AlertDialog.Header>
        <AlertDialog.Title>
          {confirm.whole ? t('browser.delete.title', { name }) : t('browser.clear.title', { name })}
        </AlertDialog.Title>
        <AlertDialog.Description>
          {confirm.whole ? t('browser.delete.body') : t('browser.clear.body')}
        </AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel>{t('browser.cancel')}</AlertDialog.Cancel>
        <AlertDialog.Action onclick={() => void confirmed()} data-browser-confirm>
          {confirm.whole ? t('browser.delete.yes') : t('browser.clear.yes')}
        </AlertDialog.Action>
      </AlertDialog.Footer>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
