<script lang="ts">
  // The chat view in terminal mode (docs/design/ui-sessions.md 3-5): header with the live
  // state, Terminal | Chat | Split, the "Needs you" stack and the composer. The terminal is
  // the source of truth and stays in view whenever the TUI may be showing a screen Dardanus
  // cannot represent (brief 4.2). Every action here is a click or a key of the user.
  import Columns2 from '@lucide/svelte/icons/columns-2';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import OctagonX from '@lucide/svelte/icons/octagon-x';
  import Play from '@lucide/svelte/icons/play';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import Square from '@lucide/svelte/icons/square';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { ToggleGroup } from 'bits-ui';
  import type { Component } from 'svelte';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { safeColor } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { canInterrupt } from '$lib/sessions/composer';
  import { sessionPill } from '$lib/sessions/state';
  import { accounts, app, links, sessions, ui } from '$lib/stores';
  import { CHAT_MODES, type ChatMode } from '$lib/stores/ui.svelte';
  import { sizeFor } from '$lib/terminal/theme';
  import NeedsYouStack from './cards/NeedsYouStack.svelte';
  import IconButton from './IconButton.svelte';
  import RightPanel from './RightPanel.svelte';
  import RefusalCard from './session/RefusalCard.svelte';
  import SessionComposer from './session/SessionComposer.svelte';
  import SessionPill from './session/SessionPill.svelte';
  import Timeline from './session/Timeline.svelte';
  import Terminal from './Terminal.svelte';

  let { chat }: { chat: SessionListItem } = $props();

  const t = i18n.t;
  const modeLabel: Record<ChatMode, MessageKey> = {
    terminal: 'chat.mode.terminal',
    chat: 'chat.mode.chat',
    split: 'chat.mode.split',
  };
  const modeIcon: Record<ChatMode, Component<{ class?: string }>> = {
    terminal: SquareTerminal,
    chat: MessageSquare,
    split: Columns2,
  };
  const warningText: Record<string, MessageKey> = {
    bridgeSilent: 'session.warning.bridgeSilent',
    inputNotConfirmed: 'session.warning.inputNotConfirmed',
    inputNotSubmitted: 'session.warning.inputNotSubmitted',
    inboxConpty: 'session.warning.inboxConpty',
    stopPending: 'session.warning.stopPending',
    decisionInTerminal: 'session.warning.decisionInTerminal',
  };

  let id = $derived(chat.session.id);
  let live = $derived(sessions.get(id));
  let project = $derived(app.project(chat.session.projectId));
  let status = $derived(live?.status ?? chat.session.status);
  let running = $derived(live?.running ?? false);
  let pill = $derived(sessionPill({ status, running, exitCode: live?.exitCode ?? null }));
  let title = $derived(live?.title ?? chat.session.title);
  let interruptible = $derived(running && canInterrupt(status));
  let profileView = $derived(accounts.view(chat.session.profileId));

  // Brief 4.2: before SessionStart, on a dialog Dardanus cannot show, or when the bridge is
  // silent, the terminal is shown even if the user picked Chat.
  let mustShowTerminal = $derived(
    running &&
      (status.state === 'starting' ||
        (status.state === 'blocked' && status.kind !== 'permission' && status.kind !== 'question') ||
        (live?.warnings.includes('bridgeSilent') ?? false)),
  );
  let mode = $derived<ChatMode>(ui.chatMode === 'chat' && mustShowTerminal ? 'split' : ui.chatMode);
  let warnings = $derived((live?.warnings ?? []).filter((code) => code in warningText));

  let area: HTMLElement | undefined = $state();
  let stopOpen = $state(false);

  function terminalSize() {
    const rect = area?.getBoundingClientRect();
    return sizeFor(rect?.width ?? 960, rect?.height ?? 480);
  }

  function resume(): void {
    void sessions.resume(id, terminalSize());
  }

  function interrupt(): void {
    if (interruptible) void sessions.interrupt(id);
  }

  async function stop(force: boolean): Promise<void> {
    stopOpen = false;
    const result = await sessions.stop(id, force);
    if (result?.status === 'ok' && !result.data.exited)
      ui.chatMode = ui.chatMode === 'chat' ? 'split' : ui.chatMode;
  }

  function signIn(): void {
    if (profileView && accounts.canAdd) accounts.signInAgain(profileView);
    else ui.openSettings('accounts');
  }

  // Esc interrupts while a turn runs, when the terminal does not have focus (spec 3).
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    if (ui.terminalFocused || ui.paletteOpen || ui.settingsOpen || accounts.flow.open || stopOpen) return;
    if (links.pending || links.problem) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[role="dialog"], [role="menu"], [role="alertdialog"]')) return;
    if (!interruptible) return;
    event.preventDefault();
    interrupt();
  }
</script>

<svelte:window {onkeydown} />

{#snippet placeholder(icon: Component<{ class?: string }>, text: string)}
  {@const Icon = icon}
  <div
    class="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-black px-6 text-center"
  >
    <Icon class="size-5 text-faint" />
    <p class="max-w-80 text-[13px] text-muted-foreground">{text}</p>
  </div>
{/snippet}

{#snippet terminalPane()}
  {#if !sessions.available}
    {@render placeholder(SquareTerminal, t('chat.terminal.placeholder'))}
  {:else if live?.terminal}
    <Terminal source={live.terminal} persistent label={t('chat.terminal.label', { title })} />
  {:else if live?.pending === 'resume'}
    <div
      class="flex min-h-0 min-w-0 flex-1 items-center justify-center gap-2.5 rounded-xl border border-border bg-black text-[13px] text-muted-foreground"
    >
      <LoaderCircle class="size-4 animate-spin" />{t('session.state.starting')}
    </div>
  {:else if live?.refusal}
    <div
      class="flex min-h-0 min-w-0 flex-1 items-center justify-center rounded-xl border border-border bg-black p-6"
    >
      <RefusalCard
        class="w-full max-w-[520px]"
        error={live.refusal}
        onSignIn={signIn}
        onRetry={resume}
        onOpenCli={() => ui.openSettings('commandLine')}
      />
    </div>
  {:else}
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-black px-6 text-center"
    >
      <SquareTerminal class="size-5 text-faint" />
      <p class="max-w-80 text-[13px] text-muted-foreground">
        {pill === 'error' ? t('session.failedBody') : t('session.notRunningBody')}
      </p>
      <Button variant="outline" size="sm" onclick={resume}>
        {#if pill === 'error'}<RotateCw />{t('session.restart')}{:else}<Play />{t('session.resume')}{/if}
      </Button>
    </div>
  {/if}
{/snippet}

<div class="flex h-full min-h-0">
  <section class="@container/chat flex min-w-0 flex-1 flex-col" aria-labelledby="chat-title">
    <header class="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
      <div class="min-w-0 flex-1">
        <h1 id="chat-title" class="truncate text-[15px] leading-5 font-semibold text-foreground select-text">
          {title}
        </h1>
        <p
          class="flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] leading-5 whitespace-nowrap text-muted-foreground"
        >
          <span class="min-w-0 truncate">{project?.name ?? chat.projectPath}</span>
          <span class="text-faint" aria-hidden="true">·</span>
          <span class="flex min-w-0 items-center gap-1.5" title={t('chat.account')}>
            <span
              class="size-1.5 rounded-full"
              style:background={safeColor(chat.profileColor)}
              aria-hidden="true"
            ></span>
            {chat.profileLabel}
          </span>
        </p>
      </div>

      <SessionPill {pill} exitCode={live?.exitCode ?? null} />

      {#if sessions.available}
        <Button
          variant="outline"
          size="sm"
          disabled={!interruptible || live?.pending === 'interrupt'}
          title={t('session.interruptHint')}
          onclick={interrupt}
        >
          <Square class="size-3" />
          <span class="@max-[640px]/chat:sr-only">{t('session.interrupt')}</span>
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} label={t('session.menu')}><Ellipsis /></IconButton>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="w-56">
            {#if running}
              <DropdownMenu.Item disabled={!!live?.pending} onSelect={() => (stopOpen = true)}>
                <Square />{t('session.stop')}
              </DropdownMenu.Item>
              {#if live?.stillRunning}
                <DropdownMenu.Item variant="destructive" onSelect={() => void stop(true)}>
                  <OctagonX />{t('session.endProcess')}
                </DropdownMenu.Item>
              {/if}
            {:else}
              <DropdownMenu.Item disabled={!!live?.pending} onSelect={resume}>
                <Play />{t('session.resume')}
              </DropdownMenu.Item>
            {/if}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}

      <ToggleGroup.Root
        type="single"
        value={ui.chatMode}
        onValueChange={(value) => {
          if (value) ui.chatMode = value as ChatMode;
        }}
        aria-label={t('chat.mode')}
        class="flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-hover p-0.5"
      >
        {#each CHAT_MODES as m (m)}
          {@const Icon = modeIcon[m]}
          <ToggleGroup.Item
            value={m}
            title={t(modeLabel[m])}
            class="flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground data-[state=on]:bg-selected data-[state=on]:text-foreground data-[state=on]:shadow-[inset_0_0_0_1px_var(--border)]"
          >
            <Icon class="size-3.5" />
            <span class="@max-[760px]/chat:sr-only">{t(modeLabel[m])}</span>
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-3 p-4">
      {#if warnings.length > 0 || live?.stillRunning}
        <div class="flex shrink-0 flex-col gap-1.5">
          {#if live?.stillRunning}
            <div
              class="flex items-center gap-2.5 rounded-lg border border-state-attention/35 bg-state-attention/8 px-3 py-2 text-[12.5px] text-body"
              role="status"
            >
              <TriangleAlert class="size-3.5 shrink-0 text-state-attention" />
              <span class="min-w-0 flex-1">{t('session.stillRunning')}</span>
              <Button
                size="sm"
                variant="destructive"
                class="h-6 px-2 text-[12px]"
                onclick={() => void stop(true)}
              >
                {t('session.endProcess')}
              </Button>
            </div>
          {/if}
          {#each warnings as code (code)}
            <div
              class="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-[12.5px] text-body"
              role="status"
            >
              <TriangleAlert class="size-3.5 shrink-0 text-state-attention" />
              <span class="min-w-0 flex-1">{t(warningText[code] as MessageKey)}</span>
            </div>
          {/each}
        </div>
      {/if}

      <!-- The terminal keeps at least ~8 rows; the card stack scrolls instead. -->
      <div class="flex min-h-40 flex-1 gap-3" bind:this={area}>
        {#if mode !== 'chat'}{@render terminalPane()}{/if}
        {#if mode !== 'terminal'}
          {#if sessions.available}
            <Timeline events={live?.timeline ?? []} />
          {:else}
            {@render placeholder(MessageSquare, t('chat.chat.placeholder'))}
          {/if}
        {/if}
      </div>

      {#if live}
        <NeedsYouStack session={live} />
        {#if live.terminal && !running && live.exitCode !== null}
          <div class="flex shrink-0 items-center gap-2.5 px-1 text-[12.5px] text-muted-foreground">
            <span class="min-w-0 flex-1">{t('session.endedNote', { code: live.exitCode })}</span>
            <Button size="sm" variant="outline" disabled={!!live.pending} onclick={resume}>
              <Play />{t('session.resume')}
            </Button>
          </div>
        {/if}
        <SessionComposer session={live} {status} onInterrupt={interrupt} />
      {:else if !sessions.available}
        <p class="shrink-0 text-center text-[12px] text-faint">{t('chat.notConnected')}</p>
      {/if}
    </div>
  </section>

  {#if ui.panelOpen}
    <RightPanel />
  {/if}
</div>

<AlertDialog.Root bind:open={stopOpen}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('session.stopTitle')}</AlertDialog.Title>
      <AlertDialog.Description>{t('session.stopBody')}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void stop(false)}>
        {t('session.stopConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
