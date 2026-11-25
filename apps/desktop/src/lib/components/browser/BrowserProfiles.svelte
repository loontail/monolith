<script lang="ts">
  // The browser profiles, in the user's order (docs/design/browser.md "Profiles"): each with "Stay
  // signed in", and edited, cleared and removed from its menu. A row is moved with its handle, or
  // with the arrows while the handle has the focus. Every change is a click; opening this starts
  // nothing.
  import { tick } from 'svelte';
  import { errorKey, type Identity } from '$lib/browser/model';
  import { moveTo, placeAt } from '$lib/browser/order';
  import type { BrowserProfile } from '$lib/browser/port';
  import {
    BrowserProfileMark,
    Button,
    ColorDots,
    IconButton,
    Input,
    Pressable,
    Switch,
    Tip,
  } from '$lib/components/ui';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { Ellipsis, GripVertical, Plus } from '$lib/components/ui/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { RING_COLORS } from '$lib/identity';
  import { browser } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;

  let reading = $state(true);
  void browser.ensure().finally(() => (reading = false));
  async function read(): Promise<void> {
    reading = true;
    await (browser.status ? browser.refreshProfiles() : browser.refresh());
    reading = false;
  }

  let list = $state<HTMLElement | null>(null);
  /** Whether they are known: without the database they are not, and nothing reads them. */
  let known = $derived(browser.status !== null && browser.status.profiles !== null);
  let noDatabase = $derived(browser.status !== null && browser.status.profiles === null);
  const identity = (id: string): Identity => ({ kind: 'profile', id });

  function focus(what: 'menu' | 'handle', id: string): void {
    const own = list?.querySelector<HTMLElement>(`[data-profile-${what}="${id}"]`);
    (own ?? list?.querySelector<HTMLElement>('[data-profile-add]'))?.focus();
  }

  // ---- Edit, and a new one ----

  const COLOR_NAMES: readonly MessageKey[] = [
    'browser.color.violet',
    'browser.color.blue',
    'browser.color.teal',
    'browser.color.magenta',
    'browser.color.indigo',
    'browser.color.steel',
    'browser.color.rust',
    'browser.color.olive',
  ];
  let colors = $derived(
    RING_COLORS.map((value, i) => ({ value, label: t(COLOR_NAMES[i] ?? 'browser.profiles.color') })),
  );

  const NEW = '';
  let draft = $state<{ id: string; label: string; color: string } | null>(null);
  let wrong = $state<string | null>(null);
  let saving = $state(false);
  let field = $state<HTMLInputElement | null>(null);

  async function edit(profile?: BrowserProfile): Promise<void> {
    const { profiles } = browser;
    const free = RING_COLORS.find((c) => !profiles.some((p) => p.color === c));
    const color = free ?? RING_COLORS[profiles.length % RING_COLORS.length] ?? '';
    draft = profile
      ? { id: profile.id, label: profile.label, color: profile.color }
      : { id: NEW, label: '', color };
    wrong = null;
    await tick();
    field?.focus();
    field?.select();
  }

  /** The form is in view as a whole, and Escape closes it, not the settings. */
  function formed(form: HTMLElement): () => void {
    form.scrollIntoView({ block: 'nearest' });
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!saving) void closeForm();
    };
    form.addEventListener('keydown', close);
    return () => form.removeEventListener('keydown', close);
  }

  async function closeForm(): Promise<void> {
    const id = draft?.id ?? NEW;
    draft = null;
    await tick();
    focus('menu', id);
  }

  async function save(): Promise<void> {
    if (!draft || saving || draft.label.trim() === '') return;
    const { id, label, color } = draft;
    saving = true;
    const problem = await (id === NEW
      ? browser.createProfile(label, color)
      : browser.updateProfile(id, { label, color }));
    saving = false;
    if (!problem) return closeForm();
    wrong = t(errorKey(problem.code));
    await tick();
    field?.focus();
    field?.form?.scrollIntoView({ block: 'nearest' });
  }

  // Removed meanwhile, in another window: there is nothing to edit.
  $effect(() => {
    const id = draft?.id;
    if (id && !browser.profiles.some((p) => p.id === id)) draft = null;
  });

  // ---- Order ----

  /** The order while a row is dragged. */
  let order = $state.raw<readonly string[] | null>(null);
  let dragged = $state<string | null>(null);
  let shown = $derived.by(() => {
    const { profiles } = browser;
    if (!order) return profiles;
    const moved = order;
    const place = (p: BrowserProfile) => (moved.includes(p.id) ? moved.indexOf(p.id) : moved.length);
    return [...profiles].sort((a, b) => place(a) - place(b));
  });
  const ids = () => shown.map((p) => p.id);

  function grab(event: PointerEvent, id: string): void {
    if (event.button !== 0) return;
    // No text is selected meanwhile.
    event.preventDefault();
    (event.currentTarget as HTMLElement).focus();
    dragged = id;
    order = ids();
  }

  function drag(event: PointerEvent): void {
    if (dragged === null || !list) return;
    // Let go outside the window.
    if ((event.buttons & 1) === 0) return drop();
    const rows = [...list.querySelectorAll<HTMLElement>('[data-profile-item]')].map((row) =>
      row.getBoundingClientRect(),
    );
    const now = ids();
    const next = moveTo(now, dragged, placeAt(rows, now.indexOf(dragged), event.clientY));
    if (next !== now) order = next;
  }

  function drop(): void {
    const moved = order;
    dragged = null;
    order = null;
    if (moved) void store(moved);
  }

  function leave(): void {
    dragged = null;
    order = null;
  }

  async function store(moved: readonly string[]): Promise<void> {
    if (moved.join() !== browser.profiles.map((p) => p.id).join()) await browser.reorderProfiles(moved);
  }

  async function moveBy(event: KeyboardEvent, id: string): Promise<void> {
    if (event.key === 'Escape' && dragged !== null) {
      event.preventDefault();
      event.stopPropagation();
      return leave();
    }
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (step === 0 || dragged !== null) return;
    event.preventDefault();
    const now = ids();
    const moved = moveTo(now, id, now.indexOf(id) + step);
    if (moved === now) return;
    const stored = store(moved);
    await tick();
    // A row that moves loses the focus.
    focus('handle', id);
    await stored;
  }

  // ---- What cannot be undone ----

  let asked = $state.raw<{ what: 'clear' | 'remove'; profile: BrowserProfile } | null>(null);
  /** The row the question was asked from; when it goes, the row that takes over from it. */
  let from = '';

  /** The rows as they were drawn last. */
  let drawn: readonly string[] = [];
  /** The row that takes over from `id` when it goes: the one after it, else the one before. */
  function heir(before: readonly string[], now: readonly string[], id: string): string {
    const at = before.indexOf(id);
    const after = before.slice(at + 1).find((other) => now.includes(other));
    return (
      after ?? [...before.slice(0, Math.max(at, 0))].reverse().find((other) => now.includes(other)) ?? ''
    );
  }
  // A row that goes, here or in another window, hands its focus on before it goes, so that the
  // focus is never nowhere: to the next row's menu, or "Add profile" when none is left.
  $effect.pre(() => {
    const now = shown.map((p) => p.id);
    const before = drawn;
    drawn = now;
    if (from && !now.includes(from)) from = heir(before, now, from);
    const at = document.activeElement;
    const item = at && list?.contains(at) ? at.closest<HTMLElement>('[data-profile-item]') : null;
    const id = item?.dataset.profileItem;
    if (id && !now.includes(id)) focus('menu', heir(before, now, id));
  });
  function ask(what: 'clear' | 'remove', profile: BrowserProfile): void {
    from = profile.id;
    asked = { what, profile };
  }
  async function confirmed(): Promise<void> {
    const now = asked;
    asked = null;
    if (!now) return;
    if (now.what === 'clear') await browser.clearData(identity(now.profile.id));
    else await browser.removeProfile(now.profile.id);
  }
</script>

<svelte:window onpointermove={drag} onpointerup={drop} onpointercancel={leave} onblur={leave} />

{#snippet form()}
  {#if draft}
    <form
      class="flex flex-col gap-2 py-2.5 pr-3.5 pl-[26px]"
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      {@attach formed}
      data-profile-form={draft.id}
    >
      <div class="flex items-center gap-2.5">
        <BrowserProfileMark label={draft.label} color={draft.color} size={24} />
        <Input
          bind:ref={field}
          bind:value={draft.label}
          size="sm"
          class="flex-1"
          maxlength={40}
          aria-label={t('browser.profiles.name')}
          aria-describedby={wrong ? 'browser-profile-wrong' : undefined}
          invalid={wrong !== null}
          oninput={() => (wrong = null)}
        />
      </div>
      {#if wrong}
        <p id="browser-profile-wrong" class="pl-[34px] text-label text-error" role="alert">{wrong}</p>
      {/if}
      <div class="flex flex-wrap items-center gap-2 pl-[30px]">
        <ColorDots label={t('browser.profiles.color')} items={colors} bind:value={draft.color} />
        <span class="flex-1"></span>
        <Button variant="ghost" size="sm" disabled={saving} onclick={() => void closeForm()}>
          {t('browser.cancel')}
        </Button>
        <Button variant="primary" size="sm" type="submit" disabled={draft.label.trim() === ''} busy={saving}>
          {t('browser.profiles.save')}
        </Button>
      </div>
    </form>
  {/if}
{/snippet}

{#snippet row(profile: BrowserProfile, i: number)}
  {@const going = browser.clearing(identity(profile.id))}
  <div
    class={cn(
      'group flex min-h-[52px] items-center gap-2.5 py-2 pr-3.5',
      dragged === profile.id && 'bg-hover',
    )}
    aria-busy={going}
    data-profile-row={profile.id}
  >
    <span class="-mr-1 ml-1 grid w-4 shrink-0 place-items-center">
      {#if shown.length > 1}
        <Pressable
          class={cn(
            'grid h-6 w-4 touch-none place-items-center rounded-xs text-faint group-hover:opacity-100 focus-visible:opacity-100',
            dragged === profile.id ? 'cursor-grabbing opacity-100' : 'cursor-grab opacity-0',
          )}
          aria-label={t('browser.profiles.move', { name: profile.label })}
          onpointerdown={(e: PointerEvent) => grab(e, profile.id)}
          onkeydown={(e: KeyboardEvent) => void moveBy(e, profile.id)}
          data-profile-handle={profile.id}
        >
          <GripVertical size={14} />
        </Pressable>
      {/if}
    </span>
    <BrowserProfileMark label={profile.label} color={profile.color} size={24} />
    <span class="flex min-w-0 flex-1 items-baseline gap-2">
      <span class="truncate text-base text-fg" title={profile.label}>{profile.label}</span>
      {#if i === 0 && profile.label.toLowerCase() !== t('browser.profiles.first').toLowerCase()}
        <span class="shrink-0 text-label text-muted">{t('browser.profiles.first')}</span>
      {/if}
    </span>
    <span class="shrink-0 text-label text-muted" aria-hidden="true">{t('browser.profiles.keep')}</span>
    <Tip text={t('browser.profiles.keepHint')} side="top">
      {#snippet children({ props })}
        <Switch
          {...props}
          label={t('browser.profiles.keepOf', { name: profile.label })}
          checked={profile.keepData}
          disabled={going}
          onchange={(on) => void browser.setKeep(profile.id, on)}
          data-profile-keep={profile.id}
        />
      {/snippet}
    </Tip>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            label={t('browser.bar.more')}
            aria-label={t('browser.profiles.more', { name: profile.label })}
            icon={Ellipsis}
            iconSize={15}
            busy={going}
            data-profile-menu={profile.id}
          />
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="end"
        class="w-44"
        onCloseAutoFocus={(e) => {
          // The form or the question has it.
          if (draft || asked) e.preventDefault();
        }}
      >
        <DropdownMenu.Item onSelect={() => void edit(profile)} data-profile-edit>
          {t('browser.profiles.edit')}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => ask('clear', profile)} data-profile-clear>
          {t('browser.profiles.clear')}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          variant="destructive"
          disabled={shown.length < 2}
          onSelect={() => ask('remove', profile)}
          data-profile-remove
        >
          {t('browser.profiles.remove')}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
{/snippet}

<div class="overflow-hidden rounded-md border border-line" bind:this={list} data-browser-profiles>
  {#if known}
    <ul class="divide-y divide-line">
      {#each shown as profile, i (profile.id)}
        <li data-profile-item={profile.id}>
          {#if draft?.id === profile.id}{@render form()}{:else}{@render row(profile, i)}{/if}
        </li>
      {/each}
      {#if draft?.id === NEW}<li>{@render form()}</li>{/if}
    </ul>
    {#if draft?.id !== NEW}
      <Pressable
        class={cn(
          'flex h-[42px] w-full items-center gap-2.5 pr-3.5 pl-[26px] text-left text-base text-muted over:bg-hover over:text-fg',
          shown.length > 0 && 'border-t border-line',
        )}
        inset
        onclick={() => void edit()}
        data-profile-add
      >
        <span class="grid size-6 place-items-center"><Plus size={16} /></span>
        {t('browser.profiles.add')}
      </Pressable>
    {/if}
  {:else if reading}
    <p class="px-3.5 py-3 text-base text-muted" role="status">{t('browser.loading')}</p>
  {:else if noDatabase}
    <p class="px-3.5 py-3 text-base text-muted" role="status" data-browser-unknown>
      {t('browser.setting.noDatabase')}
    </p>
  {:else}
    <div class="flex items-center gap-2 px-3.5 py-2 text-base text-muted" role="status" data-browser-unread>
      {t('browser.setting.unread')}
      <Button size="sm" variant="ghost" onclick={() => void read()}>{t('browser.state.tryAgain')}</Button>
    </div>
  {/if}
</div>

<AlertDialog.Root
  open={asked !== null}
  onOpenChange={(next) => {
    if (!next) asked = null;
  }}
>
  <AlertDialog.Content
    onCloseAutoFocus={(e) => {
      e.preventDefault();
      focus('menu', from);
    }}
  >
    {#if asked}
      {@const name = asked.profile.label}
      <AlertDialog.Header>
        <!-- A name of 40 letters in one word breaks where it must. -->
        <AlertDialog.Title class="min-w-0 wrap-anywhere">
          {asked.what === 'clear' ? t('browser.clear.title', { name }) : t('browser.remove.title', { name })}
        </AlertDialog.Title>
        <AlertDialog.Description>{t('browser.clear.body')}</AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel>{t('browser.cancel')}</AlertDialog.Cancel>
        <AlertDialog.Action
          variant="destructive"
          onclick={() => void confirmed()}
          data-browser-confirm={asked.what}
        >
          {asked.what === 'clear' ? t('browser.clear.yes') : t('browser.remove.yes')}
        </AlertDialog.Action>
      </AlertDialog.Footer>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
