<script lang="ts">
  // A server's sign-in, in its detail: Claude Code's own `claude mcp login`,
  // started by the row's Sign in click. The CLI opens the browser and keeps what it gets; Monolith
  // never sees it. "In a console" runs the same sign-in in a console the user drives; Esc and its
  // Cancel end it there, and once the CLI ended the focus goes to Close. When it ends with 0 the
  // chat reconnects the server, as part of the same click, and the console closes.
  import { tick } from 'svelte';
  import { Button, CutText, Dialog, Spinner } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TerminalEvent } from '$lib/runtime/types';
  import { ownSetup, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { sizeFor } from '$lib/terminal/theme';

  let { session, server, name }: { session: LiveSession; server: string; name: string } = $props();
  const t = i18n.t;
  // The console (xterm.js) is the fallback: it loads when it is first shown.
  const loadTerminal = () => import('../Terminal.svelte');

  let part = $derived(session.parts.extensions);
  // While the own-setup question is open nothing has started yet.
  let signIn = $derived(part.signIn?.server === server && ownSetup.asking === null ? part.signIn : null);
  let source = $derived(signIn ? part.signInConsole : null);
  /** The console's CLI still runs. */
  let running = $derived(signIn?.phase === 'console');
  let close: HTMLButtonElement | null = $state(null);

  let failure = $derived.by(() => {
    if (signIn?.phase !== 'failed') return null;
    if (signIn.error) return signIn.error.message || signIn.error.code || signIn.error.kind;
    return signIn.exitCode === null
      ? t('ctx.signIn.failed')
      : t('ctx.signIn.failedCode', { code: signIn.exitCode });
  });

  function inConsole(): void {
    const size = sizeFor(Math.min(window.innerWidth - 64, 760), 360);
    void sessions.extensions.signInConsole(session, server, size);
  }

  /** Esc stays the dialog's: it ends the sign-in, as Cancel does. */
  const windowKey = (event: KeyboardEvent): boolean => event.key === 'Escape';

  async function onTerminalEvent(event: TerminalEvent): Promise<void> {
    if (event.type === 'exited') {
      sessions.extensions.onSignInEvent(session, server, {
        type: 'exited',
        exitCode: event.exitCode ?? null,
      });
      // Nothing listens in the console any more: the focus leaves it for Close.
      await tick();
      close?.focus();
    } else if (event.type === 'mcpReconnected')
      sessions.extensions.onSignInEvent(session, server, {
        type: 'reconnected',
        status: event.status ?? null,
        nextInMs: typeof event.nextInMs === 'number' && event.nextInMs >= 0 ? event.nextInMs : null,
      });
  }
</script>

{#if signIn && (signIn.phase === 'starting' || signIn.phase === 'browser')}
  <div class="flex min-h-control-sm items-center gap-2" role="status" data-sign-in={signIn.phase}>
    {#if signIn.phase === 'starting'}
      <Spinner />
      <span class="text-muted">{t('ctx.signIn.opening')}</span>
    {:else}
      <!-- It waits on the browser: the spinner stays, as it does while the browser opens. -->
      <Spinner />
      <CutText text={t('ctx.signIn.browser')} class="flex-1 text-muted" />
      <Button
        variant="ghost"
        size="sm"
        onclick={() => sessions.extensions.cancelSignIn(session)}
        data-sign-in-cancel
      >
        {t('ctx.cancel')}
      </Button>
    {/if}
  </div>
{:else if failure !== null}
  <div class="grid gap-2" data-sign-in="failed">
    <p class="text-error wrap-anywhere" role="alert">{failure}</p>
    <div class="flex items-center gap-2">
      <Button
        variant="quiet"
        size="sm"
        onclick={() => void sessions.extensions.signIn(session, server)}
        data-sign-in-again
      >
        {t('ctx.signIn')}
      </Button>
      <span class="flex-1"></span>
      <Button variant="ghost" size="sm" onclick={inConsole} data-sign-in-console>{t('ctx.inConsole')}</Button>
    </div>
  </div>
{/if}

<Dialog
  open={source !== null}
  title={t('ctx.signIn.console', { server: name })}
  size="terminal"
  onclose={() => sessions.extensions.closeConsole(session)}
  data-sign-in-dialog
>
  {#if source}
    <div class="flex h-console min-h-0 flex-col">
      {#await loadTerminal() then { default: Terminal }}
        <Terminal
          {source}
          autofocus
          label={t('ctx.signIn.console', { server: name })}
          onEvent={(event) => void onTerminalEvent(event)}
          {windowKey}
        />
      {/await}
    </div>
  {/if}
  {#snippet actions()}
    <Button
      variant="ghost"
      data-safe
      bind:ref={close}
      onclick={() => sessions.extensions.closeConsole(session)}
      data-sign-in-close
    >
      {running ? t('ctx.cancel') : t('common.close')}
    </Button>
  {/snippet}
</Dialog>
