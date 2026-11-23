<script lang="ts">
  // The slim chat header (docs/design/chat-structured.md 5): the title (click to rename),
  // then project, account, model and permission mode, and the state. The menu holds Rename
  // and Stop; both are the user's click.
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Square from '@lucide/svelte/icons/square';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { safeColor } from '$lib/chats';
  import { modeName } from '$lib/chat/composer';
  import { modelLabel } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { pillOf, sessionPill } from '$lib/sessions/state';
  import { app, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import IconButton from '../IconButton.svelte';
  import SessionPill from '../session/SessionPill.svelte';

  let { chat, session }: { chat: SessionListItem; session: LiveSession | undefined } = $props();
  const t = i18n.t;

  let title = $derived(session?.title ?? chat.session.title);
  let project = $derived(app.project(chat.session.projectId));
  let pill = $derived(
    session && session.state !== null
      ? pillOf(session.state, session.running)
      : sessionPill({ status: chat.session.status, running: session?.running ?? false, exitCode: null }),
  );
  let model = $derived(
    modelLabel(
      sessions.catalog(session, chat.session.profileId),
      session?.options.model ?? null,
      session?.init?.model ?? null,
    ),
  );
  let mode = $derived(session?.options.permissionMode ?? session?.init?.permissionMode ?? 'default');

  let editing = $state(false);
  let draft = $state('');
  let input: HTMLInputElement | undefined = $state();

  function edit(): void {
    if (!sessions.available) return;
    draft = title;
    editing = true;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }

  async function save(): Promise<void> {
    // Esc (or a save already done) ended the edit; the blur of the removed input must not
    // save it (CU-12).
    if (!editing) return;
    const next = draft.trim();
    editing = false;
    if (next === '' || next === title) return;
    await sessions.rename(chat.session.id, next);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      editing = false;
    }
  }
</script>

<header class="flex h-[52px] shrink-0 items-center gap-3 border-b border-border px-5">
  <div class="min-w-0 flex-1">
    {#if editing}
      <input
        bind:this={input}
        bind:value={draft}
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
    <p
      class="flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] leading-4 whitespace-nowrap text-muted-foreground"
    >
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
    </p>
  </div>

  <SessionPill {pill} />

  {#if sessions.available}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <IconButton {...props} label={t('session.menu')}><Ellipsis /></IconButton>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-64">
        <DropdownMenu.Item onSelect={edit}>
          <Pencil />{t('chat.rename')}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          class="h-auto items-start py-2"
          disabled={!session?.running || !!session?.pending}
          onSelect={() => void sessions.stop(chat.session.id)}
        >
          <Square />
          <span class="flex min-w-0 flex-col">
            <span>{t('chat.stop')}</span>
            <span class="text-[11.5px] leading-4 text-muted-foreground">{t('chat.stopHint')}</span>
          </span>
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
</header>
