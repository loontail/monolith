<script lang="ts">
  // The address. At rest: the mark of the site, which opens what
  // is known of it, then the address with its site standing out, and at the right a file's Offline or
  // Web chip, or what was blocked. Editing: the whole address, selected, and a list under it of the
  // projects' servers on a blank tab, or of the engines words can go to. Nothing is sent before the
  // user picked an engine. What is typed stays until the page moves, or Esc.
  import { tick, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { addressKey, addressRows, type AddressRow } from '$lib/browser/address.svelte';
  import {
    displayAddress,
    fileParts,
    inputKind,
    siteState,
    type SearchEngine,
    type SiteState,
  } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import { CutText, Input, PickControl, PickList, Popover, Pressable, Tip } from '@monolith/design-system';
  import type { IconComponent } from '@monolith/design-system';
  import {
    Ban,
    File,
    LaptopMinimal,
    Lock,
    Search,
    TriangleAlert,
    Wifi,
    WifiOff,
  } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, browser, layout, win } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import SitePopover from './SitePopover.svelte';

  let { page, visible }: { page: Page; visible: boolean } = $props();
  const t = i18n.t;
  const control = new PickControl({ highlight: 'none' });

  let input = $state<HTMLInputElement | null>(null);
  let box = $state<HTMLElement | null>(null);
  let editing = $state(false);
  let siteOpen = $state(false);
  /** The mark or chip that opened the site popover: a press on it closes it, as a trigger's would. */
  let siteFrom = $state<HTMLElement | null>(null);

  function toggleSite(e: MouseEvent & { currentTarget: EventTarget & HTMLElement }): void {
    siteFrom = e.currentTarget;
    siteOpen = !siteOpen;
  }

  let info = $derived(page.info);
  let local = $derived(page.target !== null || info?.local === true);
  let site = $derived<SiteState>(
    siteState({ local, url: info?.url ?? null, certificate: info?.error === 'certificate' }),
  );
  /** No page, and none on its way. */
  let blank = $derived(!local && page.address === '' && page.pending === null && !page.busy);
  /** What the field holds: what is typed, else where the page is. */
  let text = $derived(page.draft ?? (local ? (page.target?.path ?? '') : page.address));
  let engine = $derived<SearchEngine>(browser.settings?.search ?? 'ask');
  let servers = $derived(
    browser.status?.capabilities.localServers
      ? browser.servers.list.map((s) => ({
          host: `localhost:${s.port}`,
          project: app.project(s.project)?.name ?? '',
        }))
      : [],
  );
  let list = $derived(addressRows(editing ? text : '', { blank, engine, servers }));
  let listOpen = $derived(editing && !page.field.closed && list.rows.length > 0);
  let shown = $derived(displayAddress(page.address));
  let file = $derived(fileParts(page.target?.path ?? ''));
  /** At rest the address is drawn in its parts over the field's own text. */
  let parts = $derived(!editing && page.draft === null && (local ? file.name !== '' : shown.host !== ''));
  let web = $derived((info?.web.length ?? 0) > 0);

  const MARK: Readonly<Record<Exclude<SiteState, 'none'>, { icon: IconComponent; text: MessageKey }>> = {
    https: { icon: Lock, text: 'browser.state.encrypted' },
    http: { icon: TriangleAlert, text: 'browser.state.plain' },
    certificate: { icon: TriangleAlert, text: 'browser.state.certificate' },
    loopback: { icon: LaptopMinimal, text: 'browser.state.computer' },
    file: { icon: File, text: 'browser.state.file' },
  };
  /**
   * The mark tells of the page under the field: it stands only while the field names that page, not
   * beside what is typed or was refused.
   */
  let mark = $derived(site === 'none' || editing || page.draft !== null ? null : MARK[site]);
  let markText = $derived(site === 'file' && !web ? t('browser.state.offline') : mark ? t(mark.text) : '');

  // The servers are read while a blank tab is on screen in a visible window, and only then.
  $effect(() => {
    if (blank && visible && win.visible && browser.status?.capabilities.localServers)
      return browser.servers.start(() => layout.projectId);
  });

  // A new tab starts in the address bar, unless something was entered for it already.
  $effect(() => {
    const fresh = page.tab === null && !page.target && !page.last;
    if (input && visible && fresh && untrack(() => page.pending === null)) input.focus();
  });

  // Words that wait for an engine are in the field, with the engines under it.
  $effect(() => {
    if (input && visible && browser.question(page) !== null) untrack(() => input?.focus());
  });

  // A view that goes while the field has the focus hears no blur.
  $effect(() => {
    const field = page.field;
    return () => (field.editing = false);
  });

  function onfocus(): void {
    editing = page.field.editing = true;
    page.field.closed = false;
    if (page.draft === null) input?.select();
  }

  function onblur(): void {
    editing = page.field.editing = false;
    page.field.closed = false;
  }

  function oninput(e: Event & { currentTarget: HTMLInputElement }): void {
    page.draft = e.currentTarget.value;
    page.field.typed();
  }

  /** Goes where the text says; the page takes the keys when it is there. */
  function go(to: string): void {
    input?.blur();
    void browser.go(page.id, to, { focus: true });
  }

  function pick(row: AddressRow): void {
    if (row.kind === 'server') go(row.host);
    else if (row.kind === 'search') go(row.text);
    else {
      input?.blur();
      void browser.searchWith(page.id, row.engine, text.trim());
    }
  }

  /** Enter and Esc where the list did not take them. */
  const keys: Attachment<HTMLInputElement> = (el) => {
    const keydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      const ask = engine === 'ask' && inputKind(text) === 'search';
      const what = addressKey({ key: e.key, open: listOpen, ask });
      if (!what) return;
      e.preventDefault();
      // Every Esc of the browser view is its own.
      e.stopPropagation();
      if (what === 'go') go(text);
      else if (what === 'first') {
        page.field.closed = false;
        void tick().then(() => control.first());
      } else if (what === 'close') page.field.closed = true;
      else {
        browser.drop(page.id);
        el.blur();
      }
    };
    el.addEventListener('keydown', keydown);
    return () => el.removeEventListener('keydown', keydown);
  };
</script>

<!-- Editing, its edge steps over its resting one (to the focus colour where the keys brought it):
     drawn by the focus itself, so it is there at once. The buttons in it stand in its corners, 4 px
     from its top and foot and 5 from its ends (its border's pixel in each): its 8 less 4 round. -->
<div
  bind:this={box}
  class="relative mx-2 flex h-control-md min-w-0 flex-1 items-center gap-2 rounded-md border border-line surface-card pr-1 pl-1 has-[[data-browser-address]:focus]:border-edge-focus keys:has-[[data-browser-address]:focus]:border-focus"
  data-browser-field={site}
  data-measure="browser-field"
>
  {#if mark}
    {@const Icon = mark.icon}
    <Tip text={markText} side="top">
      {#snippet children({ props })}
        <Pressable
          {...props}
          class={cn(
            'grid h-6 w-control-sm shrink-0 place-items-center rounded-xs text-muted over:bg-hover over:text-fg',
            (site === 'http' || site === 'certificate') && 'text-attention over:text-attention',
          )}
          aria-label={t('browser.bar.site')}
          aria-haspopup="dialog"
          aria-expanded={siteOpen}
          onclick={toggleSite}
          data-browser-site={site}
        >
          <Icon size={16} />
        </Pressable>
      {/snippet}
    </Tip>
  {:else}
    <span class="grid h-6 w-control-sm shrink-0 place-items-center text-muted" aria-hidden="true">
      <Search size={16} />
    </span>
  {/if}

  <span
    class={cn(
      'relative flex h-full min-w-0 flex-1 items-center',
      // At rest the parts are drawn over the field's own text.
      parts && '[&_input]:text-transparent',
    )}
  >
    <Input
      bind:ref={input}
      value={text}
      bare
      size="sm"
      class="h-full"
      placeholder={t('browser.bar.placeholder')}
      aria-label={t('browser.bar.address')}
      {onfocus}
      {onblur}
      {oninput}
      {@attach control.field}
      {@attach keys}
      data-browser-address
    />
    {#if parts}
      <!--
        The site stands out from the rest of the address; a file's name from its folder. What is
        too long gives way with an ellipsis: the rest of the address, or the folder, first. The site
        or the name never shrinks while that has room; it is cut only where it alone is too long.
        Under forced colours the field's own text shows, which they would not hide.
      -->
      <span
        class="pointer-events-none absolute inset-0 flex items-center text-base whitespace-pre forced-colors:hidden"
        aria-hidden="true"
        data-browser-shown-address
      >
        {#if local}
          <CutText text={file.dir} at="start" class="text-muted" /><CutText
            text={file.name}
            class="max-w-full shrink-0 font-semibold text-fg"
            data-browser-shown-site
          />
        {:else}
          <span class="max-w-full shrink-0 truncate font-semibold text-fg" data-browser-shown-site>
            {#if shown.scheme}<span class="font-normal text-attention">{shown.scheme}</span>{/if}{shown.host}
          </span><CutText text={shown.rest} class="text-muted" />
        {/if}
      </span>
    {/if}
  </span>

  {#if local && browser.status?.capabilities.localWeb}
    <Pressable
      class={cn(
        'flex h-6 shrink-0 items-center gap-1.5 rounded-xs px-1.5 text-label over:bg-hover',
        web ? 'text-attention' : 'text-muted over:text-fg',
      )}
      aria-haspopup="dialog"
      aria-expanded={siteOpen}
      onclick={toggleSite}
      data-browser-web={web ? 'web' : 'offline'}
    >
      {#if web}<Wifi size={14} />{t('browser.chip.web')}{:else}<WifiOff size={14} />{t(
          'browser.chip.offline',
        )}{/if}
    </Pressable>
  {:else if !local && page.blocked.length > 0}
    <Tip text={t('browser.bar.blocked')} side="top">
      {#snippet children({ props })}
        <Pressable
          {...props}
          class="grid h-6 shrink-0 place-items-center rounded-xs px-1.5 text-muted over:bg-hover over:text-fg"
          aria-label={t('browser.bar.blocked')}
          aria-haspopup="dialog"
          aria-expanded={siteOpen}
          onclick={toggleSite}
          data-browser-blocked={page.blocked.length}
        >
          <Ban size={16} />
        </Pressable>
      {/snippet}
    </Tip>
  {/if}
</div>

<Popover.Root
  bind:open={
    () => listOpen,
    (open) => {
      if (!open) page.field.closed = true;
    }
  }
>
  <Popover.Content
    label={t('browser.bar.address')}
    anchor={box}
    width="anchor"
    initialFocus="none"
    data-browser-list
    data-measure="browser-list"
  >
    <PickList.Root value={text} label={t('browser.bar.address')} highlight="none" {control}>
      <PickList.List max={null}>
        {#if list.searchWith}
          <PickList.Group label={t('browser.menu.searchWith')}>
            {@render rows()}
          </PickList.Group>
        {:else}
          {@render rows()}
        {/if}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>

{#snippet rows()}
  {#each list.rows as row (row.value)}
    {#if row.kind === 'server'}
      <PickList.Item
        value={row.value}
        label={row.host}
        hint={row.project}
        icon={LaptopMinimal}
        onselect={() => pick(row)}
      />
    {:else if row.kind === 'engine'}
      <PickList.Item value={row.value} label={row.label} icon={Search} onselect={() => pick(row)} />
    {:else}
      <PickList.Item
        value={row.value}
        label={row.text}
        hint={row.engine}
        icon={Search}
        onselect={() => pick(row)}
      />
    {/if}
  {/each}
{/snippet}

<SitePopover {page} bind:open={siteOpen} anchor={box} opener={siteFrom} />
