<script lang="ts">
  // The slim chat header (docs/design/chat-structured.md 5): the title (click to rename),
  // then project, account, model and permission mode, and the state. The menu holds Rename
  // and Stop; both are the user's click. Badges and menu items are slots (./header/slots.ts).
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Pencil from '@lucide/svelte/icons/pencil';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { safeColor } from '$lib/chats';
  import { modeName } from '$lib/chat/composer';
  import { modelLabel, reportedLabel } from '$lib/chat/models';
  import { TitleEdit } from '$lib/chat/titleEdit.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { pillOf, sessionPill } from '$lib/sessions/state';
  import { app, sessions } from '$lib/stores';
  import { chipView } from '$lib/stores/options.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import type { Slot } from '$lib/slots';
  import IconButton from '../IconButton.svelte';
  import SessionPill from '../session/SessionPill.svelte';
  import SessionPopover from './SessionPopover.svelte';
  import { HEADER_BADGES, HEADER_MENU_ITEMS, type HeaderMenuProps, type HeaderProps } from './header/slots';

  let {
    chat,
    session,
    badges = HEADER_BADGES,
    menuItems = HEADER_MENU_ITEMS,
  }: {
    chat: SessionListItem;
    session: LiveSession | undefined;
    badges?: Slot<HeaderProps>;
    menuItems?: Slot<HeaderMenuProps>;
  } = $props();
  const t = i18n.t;

  let title = $derived(session?.title ?? chat.session.title);
  let project = $derived(app.project(chat.session.projectId));
  let pill = $derived(
    session && session.state !== null
      ? pillOf(session.state, session.running)
      : sessionPill({ status: chat.session.status, running: session?.running ?? false, exitCode: null }),
  );
  // The same as the chips: what the running CLI reports, else what the next start uses.
  let view = $derived(session ? chipView(session, false) : null);
  let catalog = $derived(sessions.catalog(session, chat.session.profileId));
  let model = $derived(
    view?.runningModel
      ? reportedLabel(catalog, view.runningModel)
      : modelLabel(catalog, view?.model ?? null, session?.init?.model ?? null),
  );
  let mode = $derived(view?.mode ?? 'default');

  const titleEdit = new TitleEdit();
  let input: HTMLInputElement | undefined = $state();

  function edit(): void {
    if (!sessions.available) return;
    titleEdit.begin(title);
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }

  async function save(): Promise<void> {
    // Esc (or a save already done) ended the edit; the blur of the removed input must not
    // save it (CU-12).
    const next = titleEdit.commit(title);
    if (next !== null) await sessions.rename(chat.session.id, next);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      titleEdit.cancel();
    }
  }
</script>

<header class="flex h-[52px] shrink-0 items-center gap-3 border-b border-border px-5">
  <div class="min-w-0 flex-1">
    {#if titleEdit.editing}
      <input
        bind:this={input}
        bind:value={titleEdit.draft}
        class="-ml-1.5 h-7 w-full max-w-[520px] rounded-md border border-border-strong bg-input px-1.5 text-[14px] font-semibold text-foreground outline-none"
        aria-label={t('chat.title.label')}
        maxlength={200}
        {onkeydown}
        onblur={() => void save()}
      />
    {:else}
      <button
        type="button"
        class="group/title -ml-1.5 flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left transition-colors duration-150 hover:bg-hover disabled:hover:bg-transparent"
        title={t('chat.title.edit')}
        disabled={!sessions.available}
        onclick={edit}
      >
        <h1 id="chat-title" class="truncate text-[14px] leading-5 font-semibold text-foreground">{title}</h1>
        <Pencil
          class="size-3 shrink-0 text-faint opacity-0 transition-opacity duration-150 group-hover/title:opacity-100"
        />
      </button>
    {/if}
    <SessionPopover {chat} {session}>
      <span class="min-w-0 truncate">{project?.name ?? chat.projectPath}</span>
      <span class="text-faint" aria-hidden="true">·</span>
      <span class="flex shrink-0 items-center gap-1.5" title={t('chat.account')}>
        <span class="size-1.5 rounded-full" style:background={safeColor(chat.profileColor)} aria-hidden="true"
        ></span>
        {chat.profileLabel}
      </span>
      {#if model}
        <span class="text-faint" aria-hidden="true">·</span>
        <span class="shrink-0" title={t('model.label')}>{model}</span>
      {/if}
      <span class="text-faint" aria-hidden="true">·</span>
      <span class={cn('shrink-0', mode !== 'default' && 'text-body')} title={t('mode.label')}>
        {modeName(mode, t)}
      </span>
    </SessionPopover>
  </div>

  {#each badges as badge (badge.id)}
    <badge.component {chat} {session} />
  {/each}
  <SessionPill {pill} />

  {#if sessions.available}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <IconButton {...props} label={t('session.menu')}><Ellipsis /></IconButton>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-64">
        {#each menuItems as item (item.id)}
          <item.component {chat} {session} rename={edit} />
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
</header>
