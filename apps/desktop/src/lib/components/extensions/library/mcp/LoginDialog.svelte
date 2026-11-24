<script lang="ts">
  // Sign-in to an MCP server of the account (W4-07): Claude Code's own `claude mcp login
  // <server>`, shown before the click that starts it. The CLI opens the browser and keeps the
  // token; Monolith never sees it (C2). "Use a console instead" runs the same sign-in in an
  // embedded console the user drives.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Globe from '@lucide/svelte/icons/globe';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { errorKey } from '$lib/library/mcpModel';
  import { mcpLoginEventOf } from '$lib/library/mcpPort';
  import type { TerminalSource } from '$lib/runtime';
  import type { TerminalEvent } from '$lib/runtime/types';
  import { app, library } from '$lib/stores';
  import { sizeFor } from '$lib/terminal/theme';

  const t = i18n.t;
  const mcp = library.mcp;
  // The console (xterm.js) is only the fallback: it loads when it is first shown.
  const loadTerminal = () => import('../../../Terminal.svelte');

  let flow = $derived(mcp.signIn);
  let server = $derived(flow?.target.server ?? '');
  let consoleSource = $state.raw<TerminalSource | null>(null);
  let box: HTMLDivElement | undefined = $state();
  let inProject = $derived(flow ? flow.target.scope !== 'user' : false);
  let path = $derived((flow?.target.projectId && app.project(flow.target.projectId)?.path) || '');

  async function useConsole(e: MouseEvent): Promise<void> {
    const rect = box?.getBoundingClientRect();
    consoleSource = await mcp.signInConsole(e, sizeFor(rect?.width || 720, 360));
  }

  function onTerminalEvent(event: TerminalEvent): void {
    const known = mcpLoginEventOf(event);
    if (known && flow) mcp.onSignInEvent(flow, known);
  }

  function close(): void {
    consoleSource?.close();
    consoleSource = null;
    mcp.closeSignIn();
  }
</script>

<Dialog.Root
  open={flow !== null}
  onOpenChange={(next) => {
    if (!next) close();
  }}
>
  <Dialog.Content
    class={consoleSource ? 'sm:max-w-[760px]' : 'sm:max-w-[480px]'}
    data-mcp-login={flow?.phase}
  >
    <Dialog.Header>
      <Dialog.Title>
        {flow?.phase === 'ownSetup' ? t('library.own.title') : t('mcp.login.title', { server })}
      </Dialog.Title>
      <Dialog.Description>
        {flow?.phase === 'ownSetup'
          ? `${t('library.own.body')} ${t('library.own.detail')}`
          : t('extensions.signIn.body')}
      </Dialog.Description>
    </Dialog.Header>
    {#if flow}
      {#if !consoleSource}
        <div class="flex flex-col gap-1">
          <p class="text-[12px] text-muted-foreground">
            {t('library.review.runs')},
            {inProject ? t('library.review.project', { path }) : t('library.review.account')}:
          </p>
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
        {#if flow.phase !== 'confirm' && flow.phase !== 'ownSetup'}
          <p class="mt-2 flex items-start gap-2 text-[13px] leading-5" role="status">
            {#if flow.phase === 'starting'}
              <LoaderCircle class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
              <span class="text-muted-foreground">{t('extensions.signIn.starting')}</span>
            {:else if flow.phase === 'browser' && !consoleSource}
              <Globe class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span class="text-body">{t('extensions.signIn.browser')}</span>
            {:else if flow.phase === 'ended' || flow.phase === 'done'}
              <CircleCheck class="mt-0.5 size-4 shrink-0 text-state-done" />
              <span class="text-body">
                {t('mcp.login.done')}
                {#if flow.result?.reconnected}
                  {flow.result.reconnected === 1
                    ? t('mcp.login.reconnected.one')
                    : t('mcp.login.reconnected', { count: flow.result.reconnected })}
                {/if}
              </span>
            {:else if flow.phase === 'failed'}
              <CircleAlert class="mt-0.5 size-4 shrink-0 text-state-error" />
              <span class="text-state-error">
                {#if flow.error}
                  {@const key = errorKey(flow.error.code)}
                  {key ? t(key) : t('extensions.signIn.refused', { message: flow.error.message })}
                {:else if flow.exitCode !== null}
                  {t('extensions.signIn.failed', { code: flow.exitCode })}
                {:else}
                  {t('extensions.signIn.failedNoCode')}
                {/if}
              </span>
            {/if}
          </p>
          {#if !flow.console && (flow.phase === 'browser' || flow.phase === 'failed') && !flow.error}
            <p class="mt-1 text-[11.5px] leading-4 text-faint">{t('extensions.signIn.consoleHint')}</p>
          {/if}
        {/if}
      </div>
      <Dialog.Footer>
        <div class="contents" use:safeFocus={flow.phase}>
          {#if !flow.console && (flow.phase === 'browser' || flow.phase === 'failed') && !flow.error}
            <Button variant="outline" size="sm" onclick={(e) => void useConsole(e)} data-mcp-login-console>
              <SquareTerminal class="size-3.5" />{t('extensions.signIn.console')}
            </Button>
          {/if}
          <Button variant="ghost" size="sm" onclick={close} data-mcp-login-close data-safe>
            {t(
              flow.phase === 'done' || flow.phase === 'ended' || flow.phase === 'failed'
                ? 'common.close'
                : 'common.cancel',
            )}
          </Button>
          {#if flow.phase === 'confirm'}
            <Button
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void mcp.runSignIn(e)}
              data-mcp-login-run
            >
              {t('mcp.login.run')}
            </Button>
          {:else if flow.phase === 'ownSetup'}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void mcp.runSignIn(e)}
              data-own-setup-run
            >
              {t('library.own.run')}
            </Button>
          {/if}
        </div>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
