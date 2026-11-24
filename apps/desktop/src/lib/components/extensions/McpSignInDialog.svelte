<script lang="ts">
  // MCP sign-in (W3-02a; docs/design/extensions.md): Claude Code's own `claude mcp login
  // <server>`, started by the row's Sign in click. The CLI opens the browser and keeps the
  // token; Dardanus never sees it (C2). "Use a console instead" runs the same sign-in in an
  // embedded console the user drives. When it ends with 0, the chat reconnects the server
  // (part of the same click) and the dialog shows its status. A chat on the adopted default login
  // asks once more before anything starts (D5).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Globe from '@lucide/svelte/icons/globe';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { needsProjectFolder, statusKey } from '$lib/extensions/model';
  import type { McpReads } from '$lib/extensions/reads';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { call, runtime, type TerminalSource } from '$lib/runtime';
  import type { CommandError, TerminalEvent } from '$lib/runtime/types';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { sizeFor } from '$lib/terminal/theme';

  let { session, reads }: { session: LiveSession; reads: McpReads } = $props();
  const t = i18n.t;
  // The console (xterm.js) is only the fallback: it loads when it is first shown.
  const loadTerminal = () => import('../Terminal.svelte');

  let part = $derived(session.parts.extensions);
  let signIn = $derived(part.signIn);
  let server = $derived(signIn?.server ?? '');
  let row = $derived(part.servers?.find((s) => s.name === server) ?? null);
  let project = $derived(needsProjectFolder(row?.scope ?? null, row?.source ?? null));
  let consoleSource = $state.raw<TerminalSource | null>(null);
  let consoleError = $state.raw<CommandError | null>(null);
  let box: HTMLDivElement | undefined = $state();

  $effect(() => {
    if (signIn?.phase === 'reconnected' && signIn.status === 'pending')
      reads.after({ asked: true, nextInMs: 2_000 });
  });

  async function useConsole(): Promise<void> {
    if (!signIn) return;
    // The browser sign-in ends; the console runs the same sign-in.
    const confirmed = signIn.confirmed;
    sessions.extensions.cancelSignIn(session);
    part.signIn = { ...signIn, phase: 'browser', exitCode: null, status: null, error: null };
    const rect = box?.getBoundingClientRect();
    const size = sizeFor(rect?.width || 720, 360);
    const result = await call(() => runtime().extensions.signInConsole(session.id, server, confirmed, size));
    if (result.status === 'error') consoleError = result.error;
    else consoleSource = result.data;
  }

  function onTerminalEvent(event: TerminalEvent): void {
    if (event.type === 'exited')
      sessions.extensions.onSignInEvent(session, server, {
        type: 'exited',
        exitCode: event.exitCode ?? null,
      });
    else if (event.type === 'mcpReconnected')
      sessions.extensions.onSignInEvent(session, server, {
        type: 'reconnected',
        status: event.status ?? null,
      });
  }

  function close(): void {
    consoleSource?.close();
    consoleSource = null;
    sessions.extensions.closeSignIn(session);
  }

  let statusText = $derived.by(() => {
    const s = signIn?.status ?? null;
    if (!s) return null;
    const key = statusKey(s);
    return key ? t(key) : s;
  });
</script>

<Dialog.Root
  open={signIn !== null}
  onOpenChange={(next) => {
    if (!next) close();
  }}
>
  <Dialog.Content
    class={consoleSource ? 'sm:max-w-[760px]' : 'sm:max-w-[480px]'}
    data-mcp-sign-in
    onInteractOutside={(e) => {
      // The second half of a double-click on the row's Sign in must not close the question.
      if (signIn?.phase === 'ownSetup' || signIn?.phase === 'starting') e.preventDefault();
    }}
  >
    <Dialog.Header>
      {#if signIn?.phase === 'ownSetup'}
        <Dialog.Title>{t('library.own.title')}</Dialog.Title>
        <Dialog.Description>{t('library.own.body')} {t('library.own.detail')}</Dialog.Description>
      {:else}
        <Dialog.Title>{t('extensions.signIn.title', { server })}</Dialog.Title>
        <Dialog.Description>{t('extensions.signIn.body')}</Dialog.Description>
      {/if}
    </Dialog.Header>
    <p class="text-[12px] leading-4 text-muted-foreground" data-mcp-sign-in-folder>
      {project ? t('extensions.signIn.project') : t('extensions.signIn.profile')}
    </p>
    {#if signIn?.phase === 'ownSetup'}
      <div class="flex flex-col gap-1">
        <p class="text-[12px] text-muted-foreground">{t('library.review.runs')}:</p>
        <pre
          class="rounded-lg border border-border bg-code px-3 py-2 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-foreground select-text"
          data-command-line>claude mcp login {server}</pre>
      </div>
    {/if}
    <div bind:this={box}>
      {#if consoleSource}
        <div class="flex h-[360px] min-h-0 flex-col">
          {#await loadTerminal() then { default: Terminal }}
            <Terminal
              source={consoleSource}
              autofocus
              label={t('extensions.signIn.consoleLabel', { server })}
              onEvent={onTerminalEvent}
            />
          {/await}
        </div>
      {/if}
      {#if signIn && signIn.phase !== 'ownSetup'}
        <p
          class="mt-2 flex items-start gap-2 text-[13px] leading-5"
          role="status"
          data-mcp-sign-in-phase={signIn.phase}
        >
          {#if consoleError}
            <CircleAlert class="mt-0.5 size-4 shrink-0 text-state-error" />
            <span class="text-state-error">
              {t('extensions.signIn.refused', { message: consoleError.message })}
            </span>
          {:else if signIn.phase === 'starting'}
            <LoaderCircle class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
            <span class="text-muted-foreground">{t('extensions.signIn.starting')}</span>
          {:else if signIn.phase === 'browser' && !consoleSource}
            <Globe class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span class="text-body">{t('extensions.signIn.browser')}</span>
          {:else if signIn.phase === 'ended'}
            <LoaderCircle class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
            <span class="text-body">{t('extensions.signIn.ended')}</span>
          {:else if signIn.phase === 'reconnected'}
            {#if statusText}
              <CircleCheck class="mt-0.5 size-4 shrink-0 text-state-done" />
              <span class="text-body">
                {t('extensions.signIn.reconnected', { server, status: statusText })}
              </span>
            {:else}
              <CircleAlert class="mt-0.5 size-4 shrink-0 text-state-attention" />
              <span class="text-body">{t('extensions.signIn.reconnectFailed')}</span>
            {/if}
          {:else if signIn.phase === 'failed'}
            <CircleAlert class="mt-0.5 size-4 shrink-0 text-state-error" />
            <span class="text-state-error">
              {#if signIn.error}
                {t('extensions.signIn.refused', {
                  message: signIn.error.message || signIn.error.code || signIn.error.kind,
                })}
              {:else if signIn.exitCode !== null}
                {t('extensions.signIn.failed', { code: signIn.exitCode })}
              {:else}
                {t('extensions.signIn.failedNoCode')}
              {/if}
            </span>
          {/if}
        </p>
        {#if !consoleSource && (signIn.phase === 'browser' || signIn.phase === 'failed') && !signIn.error}
          <p class="mt-1 text-[11.5px] leading-4 text-faint">{t('extensions.signIn.consoleHint')}</p>
        {/if}
      {/if}
    </div>
    <Dialog.Footer>
      {#if !consoleSource && signIn && (signIn.phase === 'browser' || signIn.phase === 'failed') && !signIn.error}
        <Button variant="outline" size="sm" onclick={() => void useConsole()} data-mcp-sign-in-console>
          <SquareTerminal class="size-3.5" />{t('extensions.signIn.console')}
        </Button>
      {/if}
      <div class="contents" use:safeFocus={signIn?.phase ?? ''}>
        <Button variant="outline" size="sm" onclick={close} data-mcp-sign-in-close data-safe>
          {signIn?.phase === 'reconnected' || signIn?.phase === 'failed'
            ? t('extensions.signIn.close')
            : t('extensions.signIn.cancel')}
        </Button>
        {#if signIn?.phase === 'ownSetup'}
          <Button
            variant="destructive"
            size="sm"
            disabled={!signIn.gate.armed}
            onclick={(e) => void sessions.extensions.confirmSignIn(session, e)}
            data-own-setup-run
          >
            {t('library.own.run')}
          </Button>
        {/if}
      </div>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
