<script lang="ts">
  // Where the sign-in on screen is (docs/design/redesign/accounts-settings.md 2.5, 2.6): rows of the
  // card it stands in, in the dialogs and in the account's Sign-in card. Every way on is the user's
  // click.
  import { Button, Spinner } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { link } from '$lib/stores';
  import type { LinkState, SignInFailure } from '$lib/stores/link.svelte';

  let {
    cancel = false,
  }: {
    /** The card has no other Cancel. */
    cancel?: boolean;
  } = $props();

  const t = i18n.t;

  const TEXT: Readonly<Partial<Record<LinkState, MessageKey>>> = {
    starting: 'link.account.starting',
    browser: 'link.account.browser',
    console: 'link.account.console',
    checking: 'link.account.checking',
    notFinished: 'link.account.notFinished',
    wrongKind: 'link.account.wrongKind',
    refused: 'link.account.refused',
  };

  /** An account's own sign-in that failed says what it came to, and why under it (2.5). */
  const FAILED: Readonly<Record<SignInFailure, MessageKey>> = {
    check: 'link.account.failed',
    unusable: 'account.signIn.unusable',
  };

  let headline = $derived(
    link.state === 'failed' && link.kind === 'again' && link.failure !== null ? FAILED[link.failure] : null,
  );
  // A link's failure, or a sign-in that did not start: the reason alone (2.6).
  let text = $derived(
    headline !== null
      ? t(headline)
      : link.state === 'failed'
        ? (link.message ?? t('link.account.failed'))
        : t(TEXT[link.state] ?? 'link.account.starting'),
  );
  let reason = $derived(headline !== null ? link.message : null);
  let tone = $derived(
    link.state === 'wrongKind' || link.state === 'refused' || link.failure === 'unusable'
      ? ('attention' as const)
      : link.state === 'failed' && headline === null
        ? ('error' as const)
        : ('fg' as const),
  );
  let again = $derived(link.state === 'notFinished' || link.state === 'wrongKind' || link.state === 'failed');
</script>

{#snippet waits()}<Spinner size={16} />{/snippet}

<!-- What went wrong is read in full. -->
<div
  class="flex min-w-0 items-center gap-[13px] px-3.5 py-[11px]"
  role="status"
  aria-live="polite"
  data-link-state={link.state}
>
  {#if link.running}{@render waits()}{/if}
  <span class="grid min-w-0 flex-1">
    <span
      class={[
        'min-w-0 wrap-anywhere select-text',
        tone === 'attention' && 'text-attention',
        tone === 'error' && 'text-error',
      ]}
    >
      {text}
    </span>
    {#if reason}
      <span class="min-w-0 text-label wrap-anywhere text-error select-text" data-link-reason>{reason}</span>
    {/if}
  </span>
  {#if link.state === 'notFinished'}
    <Button variant="ghost" size="sm" onclick={() => link.askConsole()}>
      {t('link.account.useConsole')}
    </Button>
  {/if}
  {#if again}
    <Button
      variant={link.state === 'notFinished' ? 'primary' : 'quiet'}
      size="sm"
      onclick={() => void link.tryAgain()}
    >
      {t('ui.tryAgain')}
    </Button>
  {/if}
  {#if cancel}
    <Button variant="ghost" size="sm" onclick={() => link.cancel()}>{t('common.cancel')}</Button>
  {/if}
</div>
{#if link.slow}
  <!-- The question is read whole: where it and its ways do not fit on one line, the ways go under it. -->
  <div class="flex min-w-0 flex-wrap items-center gap-x-[13px] gap-y-2 px-3.5 py-[11px]" data-link-slow>
    <span class="max-w-full min-w-0 grow wrap-anywhere">{t('link.account.slow')}</span>
    <span class="ml-auto flex shrink-0 items-center gap-[13px]">
      <Button variant="ghost" size="sm" onclick={() => void link.openAgain()}>
        {t('link.account.openAgain')}
      </Button>
      <Button variant="ghost" size="sm" onclick={() => link.askConsole()}>
        {t('link.account.useConsole')}
      </Button>
    </span>
  </div>
{/if}
