<script lang="ts">
  // "Continue in a terminal…" (brief 5.5, profiles.md 3.3): the command line that resumes
  // this chat in the user's own terminal, `CLAUDE_CONFIG_DIR=<account folder> claude
  // --resume <conversation id>`, shown first and copied only on the user's click. It holds
  // a folder and an id, never a credential (C2); Dardanus runs nothing. It warns while
  // Dardanus's own process still holds the conversation, and notes that `-p` chats are not
  // in Claude Code's /resume list (amendment SDK-82).
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Info from '@lucide/svelte/icons/info';
  import Square from '@lucide/svelte/icons/square';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { CommandError, Shell, TerminalCommand } from '$lib/runtime/types';
  import { accounts, app, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;
  const SHELL_LABEL: Readonly<Record<Shell, MessageKey>> = {
    powershell: 'account.terminal.shell.powershell',
    cmd: 'account.terminal.shell.cmd',
    posix: 'account.terminal.shell.posix',
  };

  let id = $derived(accounts.terminalFor);
  let chat = $derived(id ? app.chat(id) : undefined);
  let command = $state.raw<TerminalCommand | null>(null);
  let error = $state.raw<CommandError | null>(null);
  let shell = $state<Shell>('powershell');
  let copied = $state<'yes' | 'failed' | null>(null);
  let stopping = $state(false);

  let line = $derived(
    command?.commands.find((c) => c.shell === shell)?.line ?? command?.commands[0]?.line ?? null,
  );
  let running = $derived(id ? (sessions.get(id)?.running ?? false) : false);

  async function load(sessionId: string): Promise<void> {
    command = null;
    error = null;
    copied = null;
    const result = await accounts.terminalCommand(sessionId);
    if (accounts.terminalFor !== sessionId) return;
    if (result.status === 'ok') {
      command = result.data;
      if (!result.data.commands.some((c) => c.shell === shell))
        shell = result.data.commands[0]?.shell ?? 'powershell';
    } else error = result.error;
  }

  $effect(() => {
    if (id) void load(id);
  });

  async function copy(): Promise<void> {
    if (!line) return;
    try {
      await navigator.clipboard.writeText(line);
      copied = 'yes';
    } catch {
      copied = 'failed';
    }
  }

  /** "Stop this chat": the user's click; the command is read again after it. */
  async function stop(): Promise<void> {
    if (!id || stopping) return;
    stopping = true;
    try {
      await sessions.stop(id);
      await load(id);
    } finally {
      stopping = false;
    }
  }
</script>

<Dialog.Root
  open={id !== null}
  onOpenChange={(next) => {
    if (!next) accounts.closeTerminal();
  }}
>
  <Dialog.Content class="sm:max-w-[560px]" data-terminal-dialog>
    <Dialog.Header>
      <Dialog.Title>{t('account.terminal.title')}</Dialog.Title>
      {#if chat}
        <Dialog.Description>
          {command && command.configDir === null
            ? t('account.terminal.bodyDefault', { title: chat.session.title, account: chat.profileLabel })
            : t('account.terminal.body', { title: chat.session.title, account: chat.profileLabel })}
        </Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if error}
      <p class="text-[12.5px] text-state-error" role="alert">
        {t('account.terminal.error', { message: error.message || error.code || error.kind })}
      </p>
    {:else if !command}
      <p class="text-[12.5px] text-muted-foreground" role="status">{t('account.terminal.loading')}</p>
    {:else if command.profileRemoved}
      <p class="text-[12.5px] text-muted-foreground" role="status">{t('account.terminal.removed')}</p>
    {:else if !command.conversationId || !line}
      <p class="text-[12.5px] text-muted-foreground" role="status">{t('account.terminal.none')}</p>
    {:else}
      {#if command.lockHeld}
        <div
          class="flex items-start gap-3 rounded-xl border border-state-attention/40 bg-card px-3.5 py-3"
          role="alert"
          data-lock-held
        >
          <TriangleAlert class="mt-0.5 size-4 shrink-0 text-state-attention" aria-hidden="true" />
          <p class="min-w-0 flex-1 text-[12.5px] leading-5 text-body">{t('account.terminal.lockHeld')}</p>
          {#if running}
            <Button size="sm" variant="outline" disabled={stopping} onclick={() => void stop()}>
              <Square class="size-3 fill-current" />{t('account.terminal.stop')}
            </Button>
          {/if}
        </div>
      {/if}

      <div class="flex flex-col gap-2">
        <div
          class="flex w-fit gap-0.5 rounded-lg border border-border p-0.5"
          role="radiogroup"
          aria-label={t('account.terminal.shells')}
        >
          {#each command.commands as option (option.shell)}
            <button
              type="button"
              role="radio"
              aria-checked={shell === option.shell}
              class={cn(
                'h-7 rounded-md px-2.5 text-[12.5px] transition-colors duration-150',
                shell === option.shell
                  ? 'bg-selected text-foreground'
                  : 'text-muted-foreground hover:bg-hover hover:text-foreground',
              )}
              onclick={() => {
                shell = option.shell;
                copied = null;
              }}
            >
              {t(SHELL_LABEL[option.shell])}
            </button>
          {/each}
        </div>
        <pre
          class="max-h-40 overflow-auto rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-[12px] leading-5 break-all whitespace-pre-wrap text-foreground select-text"
          aria-label={t('account.terminal.command')}
          data-terminal-line>{line}</pre>
      </div>

      <ul class="flex flex-col gap-1.5 text-[12px] leading-[1.45] text-muted-foreground">
        <li class="flex gap-2">
          <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{t('account.terminal.notInResume')}
        </li>
        {#if command.configDir && shell !== 'posix'}
          <li class="flex gap-2">
            <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{t('account.terminal.sticky')}
          </li>
        {/if}
        <li class="flex gap-2">
          <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{t('account.terminal.separate')}
        </li>
      </ul>
      {#if copied === 'failed'}
        <p class="text-[12px] text-state-attention" role="status">{t('account.terminal.copyFailed')}</p>
      {/if}
    {/if}

    <Dialog.Footer>
      <Button variant="ghost" onclick={() => accounts.closeTerminal()}>{t('common.close')}</Button>
      <Button disabled={!line || !!command?.profileRemoved} onclick={() => void copy()}>
        {#if copied === 'yes'}<Check />{t('account.terminal.copied')}{:else}<Copy />{t(
            'account.terminal.copy',
          )}{/if}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
