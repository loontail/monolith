<script lang="ts">
  // The CLI's own sign-in in a console (docs/design/redesign/accounts-settings.md 2.6): what it shows
  // goes to this view only, never recorded or parsed; what is typed is the user's, but for Esc: that
  // key stays the dialog's, which it cancels as Cancel does, so the keyboard always has a way out of
  // the console (every other key, Tab too, is the CLI's).
  import { Spinner } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sizeFor } from '$lib/terminal/theme';
  import { link } from '$lib/stores';

  const t = i18n.t;
  const loadTerminal = () => import('../Terminal.svelte');
  const windowKey = (event: KeyboardEvent): boolean => event.key === 'Escape';

  let box = $state<HTMLElement>();

  // It starts once it is known how large it is.
  $effect(() => {
    if (!box || link.state !== 'console' || link.terminal) return;
    const { width, height } = box.getBoundingClientRect();
    void link.useConsole(sizeFor(width || 776, height || 420));
  });
</script>

<p>{t('link.account.console')}</p>
<div bind:this={box} class="flex h-[420px] min-h-0 min-w-0" data-link-console data-measure="link-console">
  {#if link.terminal}
    {#await loadTerminal() then { default: Terminal }}
      <Terminal source={link.terminal} autofocus label={t('link.account.console')} {windowKey} />
    {/await}
  {:else}
    <div class="grid flex-1 place-items-center rounded-md border border-line surface-side">
      <Spinner size={16} />
    </div>
  {/if}
</div>
