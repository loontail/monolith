<script lang="ts">
  // New chat (docs/design/redesign/shell.md 2.10): a heading, at most one missing prerequisite at a
  // time (SH-3 draws the first steps), and the composer, in a column of 760 px.
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { nextPrerequisite } from '$lib/prerequisites';
  import { accounts, app, projects, sessions, ui, addAccount } from '$lib/stores';
  import Composer from './Composer.svelte';
  import RefusalCard from './session/RefusalCard.svelte';

  const t = i18n.t;
  // Only accounts that were not removed count, from the live list (profiles.md T4).
  let step = $derived(
    app.projectsRead && accounts.ready ? nextPrerequisite(accounts.list, app.projects.length) : null,
  );

  /** A refused start's "Sign in": the account that start was for, never another (C5). */
  function signIn(): void {
    const id = sessions.home.refused?.profileId ?? null;
    const view = id ? accounts.view(id) : undefined;
    sessions.dismissStartError();
    if (view && accounts.canAdd) accounts.signInAgain(view);
    else ui.openSettings('accounts');
  }

  async function chooseFolder(): Promise<void> {
    const added = await projects.addFromPicker();
    if (added) ui.composerProjectId = added.id;
  }
</script>

<section
  class="flex h-full flex-col items-center overflow-y-auto px-6 pt-5 pb-[120px] surface-ground"
  aria-labelledby="home-title"
>
  <div class="my-auto flex w-full max-w-[760px] flex-col gap-6">
    <h1 id="home-title" class="text-center text-hero text-fg">{t('home.title')}</h1>

    {#if step}
      <div
        class="flex items-center gap-3.5 rounded-md border border-line surface-card py-3 pr-3 pl-3.5"
        role="status"
      >
        <span class="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-hover text-fg">
          {#if step === 'account'}<UserPlus class="size-4" />{:else}<FolderPlus class="size-4" />{/if}
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-base leading-5 font-medium text-fg">
            {step === 'account' ? t('home.step.account.title') : t('home.step.project.title')}
          </p>
          <p class="text-label leading-5 text-muted">
            {step === 'account' ? t('home.step.account.body') : t('home.step.project.body')}
          </p>
        </div>
        {#if step === 'account'}
          <Button onclick={addAccount}>{t('home.step.account.action')}</Button>
        {:else}
          <Button disabled={projects.busy} onclick={() => void chooseFolder()}>
            {t('home.step.project.action')}
          </Button>
        {/if}
      </div>
    {/if}

    {#if sessions.startError}
      <RefusalCard
        error={sessions.startError}
        onSignIn={signIn}
        onOpenCli={() => {
          sessions.dismissStartError();
          ui.openSettings('commandLine');
        }}
        onDismiss={() => sessions.dismissStartError()}
      />
    {/if}

    <Composer />
  </div>
</section>
