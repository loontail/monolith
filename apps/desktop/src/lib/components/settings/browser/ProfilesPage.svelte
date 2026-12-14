<script lang="ts">
  // Settings › Browser profiles: each profile's own sign-ins,
  // storage and site answers, in the user's order. A row is moved with its handle, or with the arrows
  // while the handle has the focus; it is edited in place, cleared and removed from its menu. Every
  // change is a click; opening this starts nothing. What could not be done is said under its row. A
  // row's mark is the button of its icon editor (the pencil over it on hover and focus).
  import { tick } from 'svelte';
  import { errorKey, type Identity } from '$lib/browser/model';
  import { moveTo, placeAt } from '$lib/browser/order';
  import type { BrowserProfile } from '$lib/browser/port';
  import type { PageError, Said } from '$lib/browser/store.svelte';
  import {
    AddRow,
    BrowserProfileMark,
    CardList,
    ConfirmDialog,
    CutText,
    EmptyState,
    IconButton,
    LoadingState,
    MarkEdit,
    Menu,
    Pressable,
    Switch,
    Tip,
  } from '@monolith/design-system';
  import { Ellipsis, GripVertical } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { initials, RING_COLORS, type MarkLook } from '@monolith/design-system/identity';
  import { browser } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import { ROW_STATE } from '../states';
  import ProfileForm from './ProfileForm.svelte';

  const t = i18n.t;

  let reading = $state(true);
  /** The last read found no status: it says so until one comes, also while it asks again. */
  let unread = $state(false);
  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    await browser.refreshProfiles();
    unread = browser.status === null && browser.statusFailed;
    reading = false;
  }
  void read();

  /** Without the database they are not known, and nothing reads them. */
  let noDatabase = $derived(browser.status !== null && browser.status.profiles === null);
  let known = $derived(browser.status?.profiles != null);
  const identity = (id: string): Identity => ({ kind: 'profile', id });

  /** The card of the rows. */
  const cardOf = () => document.querySelector<HTMLElement>('[data-browser-profiles]');
  function focus(what: 'menu' | 'handle', id: string): void {
    const card = cardOf();
    const own = id ? card?.querySelector<HTMLElement>(`[data-profile-${what}="${CSS.escape(id)}"]`) : null;
    (own ?? card?.querySelector<HTMLElement>('[data-profile-add]'))?.focus();
  }

  /** Why the last change of a row could not be made, by profile; until its next change. */
  let failed = $state<Partial<Record<string, string>>>({});
  /** Under the row while it is there; a profile that went has none, and the corner says it. */
  function said(id: string): Said {
    failed = { ...failed, [id]: undefined };
    return { profile: id, onerror: (e: PageError) => (failed = { ...failed, [id]: t(errorKey(e.code)) }) };
  }

  // ---- Edit, and a new one ----

  const NEW = '';
  /** The row that is edited; NEW: the one that is made. */
  let editing = $state<string | null>(null);

  async function closeForm(): Promise<void> {
    const id = editing ?? NEW;
    editing = null;
    await tick();
    focus('menu', id);
  }

  function freeColor(): string {
    const { profiles } = browser;
    return (
      RING_COLORS.find((c) => !profiles.some((p) => p.color === c)) ??
      RING_COLORS[profiles.length % RING_COLORS.length] ??
      ''
    );
  }

  /** How a profile looks, as its marks draw it. */
  const lookOf = (p: BrowserProfile): MarkLook => ({
    color: p.color,
    glyph: p.glyph,
    emoji: p.emoji ?? null,
    letters: p.letters ?? null,
  });
  /** The colours the other profiles have. */
  const othersOf = (id: string) =>
    browser.profiles.filter((p) => p.id !== id).map((p) => ({ color: p.color, name: p.label }));

  /** A row's new look, from its icon editor: why it was not kept, or null. */
  async function restyle(id: string, look: MarkLook): Promise<string | null> {
    const problem = await browser.updateProfile(id, {
      color: look.color ?? undefined,
      glyph: look.glyph,
      emoji: look.emoji,
      letters: look.letters,
    });
    return problem ? t(errorKey(problem.code)) : null;
  }

  /** Stores the form; what is wrong with it, or null. */
  async function save(id: string, label: string, look: MarkLook): Promise<string | null> {
    const color = look.color ?? freeColor();
    const sign = { glyph: look.glyph, emoji: look.emoji, letters: look.letters };
    const problem = await (id === NEW
      ? browser.createProfile(label, color, sign)
      : browser.updateProfile(id, { label, color, ...sign }));
    if (problem) return t(errorKey(problem.code));
    // A new one is the last: its menu takes the focus.
    const made = id === NEW ? (browser.profiles.at(-1)?.id ?? NEW) : id;
    editing = null;
    await tick();
    focus('menu', made);
    return null;
  }

  // Removed meanwhile, in another window: there is nothing to edit.
  $effect(() => {
    const id = editing;
    if (id && !browser.profiles.some((p) => p.id === id)) editing = null;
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
    const card = cardOf();
    if (dragged === null || !card) return;
    // Let go outside the window.
    if ((event.buttons & 1) === 0) return drop();
    const rows = [...card.querySelectorAll<HTMLElement>('[data-profile-row]')].map((row) =>
      row.getBoundingClientRect(),
    );
    const now = ids();
    const next = moveTo(now, dragged, placeAt(rows, now.indexOf(dragged), event.clientY));
    if (next !== now) order = next;
  }

  function drop(): void {
    const moved = order;
    const id = dragged;
    dragged = null;
    order = null;
    if (moved && id !== null) void store(moved, id);
  }

  function leave(): void {
    dragged = null;
    order = null;
  }

  async function store(moved: readonly string[], id: string): Promise<void> {
    if (moved.join() !== browser.profiles.map((p) => p.id).join())
      await browser.reorderProfiles(moved, said(id));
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
    const stored = store(moved, id);
    await tick();
    // A row that moves loses the focus.
    focus('handle', id);
    await stored;
    await tick();
    // Refused, it went back where it was, and lost it again; unless the user went elsewhere meanwhile.
    const at = document.activeElement;
    if ((at === null || at === document.body) && browser.profiles.some((p) => p.id === id))
      focus('handle', id);
  }

  // ---- What cannot be undone ----

  type Question = { what: 'clear' | 'remove'; profile: BrowserProfile };
  let asked = $state.raw<Question | null>(null);
  /** What the dialog says, also while it goes. */
  let question = $state.raw<Question | null>(null);
  function ask(what: Question['what'], profile: BrowserProfile): void {
    asked = question = { what, profile };
  }

  /** The rows as they were drawn last. */
  let drawn: readonly string[] = [];
  /** The row that takes over from `id` when it goes: the one after it, else the one before. */
  function heir(before: readonly string[], now: readonly string[], id: string): string {
    const at = before.indexOf(id);
    const after = before.slice(at + 1).find((other) => now.includes(other));
    return (
      after ?? [...before.slice(0, Math.max(at, 0))].reverse().find((other) => now.includes(other)) ?? NEW
    );
  }
  // A row that goes, here or in another window, hands its focus on, so that the focus is never
  // nowhere: to the next row's menu, or "Add profile" when none is left.
  $effect.pre(() => {
    const now = shown.map((p) => p.id);
    const before = drawn;
    drawn = now;
    const at = document.activeElement;
    const row = at && cardOf()?.contains(at) ? at.closest<HTMLElement>('[data-profile-item]') : null;
    const id = row?.dataset.profileItem;
    if (id && !now.includes(id)) {
      const next = heir(before, now, id);
      void tick().then(() => focus('menu', next));
    }
  });

  /** The dialog gives the focus back to the row's menu; a row that goes hands it on (above). */
  async function confirmed(): Promise<void> {
    const now = asked;
    asked = null;
    if (!now) return;
    const { id } = now.profile;
    if (now.what === 'clear') await browser.clearData(identity(id), said(id));
    else await browser.removeProfile(id, said(id));
  }
</script>

<svelte:window onpointermove={drag} onpointerup={drop} onpointercancel={leave} onblur={leave} />

{#snippet row(profile: BrowserProfile, i: number)}
  {@const going = browser.clearing(identity(profile.id))}
  {@const named = profile.label.toLowerCase() === t('browser.profiles.first').toLowerCase()}
  {@const wrong = failed[profile.id]}
  <div
    class={cn(
      'group relative flex min-h-row-setting min-w-0 items-center gap-3 py-1 pr-2 pl-card',
      dragged === profile.id && 'bg-hover',
    )}
    aria-busy={going}
    data-profile-row={profile.id}
  >
    {#if shown.length > 1}
      <!-- In the row's own margin: it shows where the pointer or the keys are. -->
      <Pressable
        inset
        class={cn(
          'absolute top-1/2 left-0 grid h-6 w-3.5 -translate-y-1/2 touch-none place-items-center rounded-xs text-faint group-hover:opacity-100 focus-visible:opacity-100',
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
    <MarkEdit
      variant="cover"
      label={t('mark.editor.changeOf', { name: profile.label })}
      disabled={going}
      editor={{
        kind: 'browser',
        name: profile.label,
        value: lookOf(profile),
        made: [...initials(profile.label)][0] ?? '?',
        used: othersOf(profile.id),
        onsave: (look) => restyle(profile.id, look),
      }}
      data-profile-look={profile.id}
    >
      {#snippet mark()}
        <BrowserProfileMark
          label={profile.label}
          color={profile.color}
          glyph={profile.glyph}
          emoji={profile.emoji}
          letters={profile.letters}
          size={24}
        />
      {/snippet}
    </MarkEdit>
    <span class="grid min-w-0 flex-1">
      <span class="flex min-w-0 items-baseline gap-2">
        <CutText text={profile.label} tip />
        {#if i === 0 && !named}
          <!-- The first of the list opens where nothing else is chosen. -->
          <span class="shrink-0 text-muted" data-profile-first>{t('browser.profiles.first')}</span>
        {/if}
      </span>
      {#if wrong}
        <!-- Why it was not done is read out when it comes. -->
        <span class="min-w-0 text-label wrap-anywhere text-error" role="alert">{wrong}</span>
      {/if}
    </span>
    <Tip text={t('browser.settings.stayHint')} side="top">
      {#snippet children({ props })}
        <Switch
          {...props}
          label={t('browser.profiles.keepOf', { name: profile.label })}
          checked={profile.keepData}
          disabled={going}
          onchange={(on) => void browser.setKeep(profile.id, on, said(profile.id))}
          data-profile-keep={profile.id}
          data-measure="setting-switch"
        />
      {/snippet}
    </Tip>
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            label={t('browser.profiles.more', { name: profile.label })}
            icon={Ellipsis}
            size="row"
            iconSize={16}
            tip={false}
            busy={going}
            data-profile-menu={profile.id}
          />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end" label={profile.label}>
        <Menu.Item onselect={() => (editing = profile.id)}>{t('browser.profiles.edit')}</Menu.Item>
        <Menu.Item onselect={() => ask('clear', profile)}>
          {t('browser.profiles.clear')}
        </Menu.Item>
        <Menu.Item
          danger
          why={shown.length < 2 ? t('browser.error.profileLast') : undefined}
          onselect={() => ask('remove', profile)}
        >
          {t('browser.profiles.remove')}
        </Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </div>
{/snippet}

<SettingsPage title={t('settings.nav.browserProfiles')}>
  <CardList
    label={t('browser.settings.stay')}
    density="settings"
    data-settings-group="browserProfiles"
    data-browser-profiles
  >
    {#if known}
      {#each shown as profile, i (profile.id)}
        <div data-profile-item={profile.id}>
          {#if editing === profile.id}
            <ProfileForm
              label={profile.label}
              look={lookOf(profile)}
              used={othersOf(profile.id)}
              onsave={(label, look) => save(profile.id, label, look)}
              oncancel={() => void closeForm()}
            />
          {:else}
            {@render row(profile, i)}
          {/if}
        </div>
      {/each}
      {#if editing === NEW}
        <ProfileForm
          label=""
          look={{ color: freeColor(), glyph: 'initial', emoji: null, letters: null }}
          used={othersOf(NEW)}
          onsave={(label, look) => save(NEW, label, look)}
          oncancel={() => void closeForm()}
        />
      {:else}
        <AddRow
          class="[&>:first-child]:w-6"
          label={t('browser.profiles.add')}
          onclick={() => (editing = NEW)}
          data-profile-add
        />
      {/if}
    {:else if noDatabase}
      <EmptyState
        scale="row"
        class={ROW_STATE}
        text={t('browser.settings.noDatabase')}
        data-browser-unknown
      />
    {:else if unread}
      <!-- Busy while it asks again: "Try again" stays, and so does the focus. -->
      <RowState
        label={t('settings.nav.browserProfiles')}
        busy={reading}
        failed={t('browser.page.unread')}
        onretry={() => void read()}
      />
    {:else}
      <div data-browser-loading><LoadingState scale="row" class={ROW_STATE} /></div>
    {/if}
  </CardList>
</SettingsPage>

<ConfirmDialog
  open={asked !== null}
  title={question
    ? t(question.what === 'clear' ? 'browser.settings.clearTitle' : 'browser.settings.removeTitle', {
        name: question.profile.label,
      })
    : ''}
  text={t('browser.settings.clearBody')}
  confirm={{
    label: question?.what === 'remove' ? t('browser.settings.removeYes') : t('browser.settings.clear'),
    danger: true,
  }}
  cancelLabel={t('browser.cancel')}
  onconfirm={() => void confirmed()}
  oncancel={() => (asked = null)}
/>
