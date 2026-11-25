<script lang="ts">
  // New chat (docs/design/redesign/shell.md 2.10): a heading, what is missing to start (2.11), and
  // the composer, in a column of 760 px.
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, sessions, ui } from '$lib/stores';
  import Composer from './Composer.svelte';
  import RefusalCard from './session/RefusalCard.svelte';
  import FirstSteps from './shell/FirstSteps.svelte';

  const t = i18n.t;

  /** A refused start's "Sign in": the account that start was for, never another (C5). */
  function signIn(): void {
    const id = sessions.home.refused?.profileId ?? null;
    const view = id ? accounts.view(id) : undefined;
    sessions.dismissStartError();
    if (view && accounts.canAdd) accounts.signInAgain(view);
    else ui.openSettings('aiAccounts');
  }
</script>

<section
  class="flex h-full flex-col items-center overflow-y-auto px-6 pt-5 pb-[120px] surface-ground"
  aria-labelledby="home-title"
>
  <div class="my-auto flex w-full max-w-[760px] flex-col gap-6">
    <h1 id="home-title" class="text-center text-hero text-fg">{t('home.title')}</h1>

    <FirstSteps />

    {#if sessions.startError}
      <RefusalCard
        error={sessions.startError}
        onSignIn={signIn}
        onOpenCli={() => {
          sessions.dismissStartError();
          ui.openSettings('about');
        }}
        onDismiss={() => sessions.dismissStartError()}
      />
    {/if}

    <Composer />
  </div>
</section>
