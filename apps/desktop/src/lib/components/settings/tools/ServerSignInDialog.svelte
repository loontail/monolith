<script lang="ts">
  // A server's sign-in from Settings, Tools: Claude Code's own
  // `claude mcp login`. The CLI opens the browser and keeps what it gets; Monolith never sees it.
  // "In a console" runs the same sign-in in a console the user drives.
  import { Button, Dialog, Spinner } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TerminalEvent } from '$lib/runtime/types';
  import { tools } from '$lib/stores';
  import { sizeFor } from '$lib/terminal/theme';
  import { failureText } from '$lib/tools/errors';
  import { signInEventOf } from '$lib/tools/port';

  const t = i18n.t;
  // The console (xterm.js) is the fallback: it loads when it is first shown.
  const loadTerminal = () => import('../../Terminal.svelte');
  let flow = $derived(tools.signIn);

  let failure = $derived.by(() => {
    if (flow?.phase !== 'failed') return null;
    if (flow.error) return failureText(t, null, flow.error);
    return flow.exitCode === null
      ? t('tools.signIn.failed')
      : t('tools.signIn.failedCode', { code: flow.exitCode });
  });

  function inConsole(event: MouseEvent): void {
    void tools.signInConsole(event, sizeFor(Math.min(window.innerWidth - 64, 760), 360));
  }

  function onTerminalEvent(event: TerminalEvent): void {
    const known = signInEventOf(event);
    if (known && flow) tools.onSignInEvent(flow, known);
  }
</script>

{#if flow}
  {@const server = flow.row.name}
  <Dialog
    open
    title={t('tools.signIn.title', { server })}
    size={flow.console ? 'terminal' : 'sm'}
    initialFocus="safe"
    onclose={() => tools.closeSignIn()}
    data-tools-sign-in={flow.phase}
  >
    {#if flow.console && flow.phase !== 'ended' && flow.phase !== 'done'}
      <div class="flex h-console min-h-0 flex-col">
        {#await loadTerminal() then { default: Terminal }}
          <Terminal
            source={flow.console}
            autofocus
            label={t('tools.signIn.title', { server })}
            onEvent={onTerminalEvent}
          />
        {/await}
      </div>
    {:else if flow.phase === 'starting'}
      <p class="flex items-center gap-2 text-muted" role="status"><Spinner />{t('tools.signIn.opening')}</p>
    {:else if flow.phase === 'browser'}
      <!-- It waits for the browser: its spinner says so, as a Git host's sign-in does. -->
      <p class="flex items-center gap-2" role="status"><Spinner />{t('tools.signIn.browser')}</p>
    {:else if flow.phase === 'ended' || flow.phase === 'done'}
      <p role="status" data-tools-signed-in>{t('tools.signIn.done')}</p>
    {:else if failure !== null}
      <p class="text-error wrap-anywhere" role="alert">{failure}</p>
    {/if}
    {#snippet actions()}
      {#if flow.phase === 'failed'}
        <Button variant="ghost" data-safe onclick={() => tools.closeSignIn()}>{t('ui.close')}</Button>
        <Button variant="quiet" onclick={inConsole} data-tools-sign-in-console>
          {t('tools.signIn.console')}
        </Button>
        <Button variant="primary" onclick={(e: MouseEvent) => void tools.retrySignIn(e)}>
          {t('tools.menu.signIn')}
        </Button>
      {:else if flow.phase === 'ended' || flow.phase === 'done'}
        <Button variant="primary" data-safe onclick={() => tools.closeSignIn()}>{t('ui.close')}</Button>
      {:else}
        <Button variant="ghost" data-safe onclick={() => tools.closeSignIn()}>{t('ui.cancel')}</Button>
        {#if flow.phase === 'browser' && !flow.console}
          <Button variant="quiet" onclick={inConsole} data-tools-sign-in-console>
            {t('tools.signIn.console')}
          </Button>
        {/if}
      {/if}
    {/snippet}
  </Dialog>
{/if}
