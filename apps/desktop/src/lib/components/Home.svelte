<script lang="ts">
  // The home screen (docs/design/ui-v2.md 2.4): a greeting, at most one missing
  // prerequisite at a time, and the composer. No mascot, no suggestions, no fake content.
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { nextPrerequisite } from '$lib/prerequisites';
  import { app, projects, ui } from '$lib/stores';
  import Composer from './Composer.svelte';

  const t = i18n.t;
  let step = $derived(app.loaded ? nextPrerequisite(app.profiles.length, app.projects.length) : null);

  async function chooseFolder(): Promise<void> {
    const added = await projects.addFromPicker();
    if (added) ui.composerProjectId = added.id;
  }
</script>

<section class="flex h-full flex-col items-center overflow-y-auto px-6" aria-labelledby="home-title">
  <div class="flex w-full max-w-[720px] flex-1 flex-col justify-center pt-10 pb-[14vh]">
    <h1
      id="home-title"
      class="mb-7 text-center text-[28px] leading-9 font-semibold tracking-[-0.01em] text-foreground"
    >
      {t('home.title')}
    </h1>

    {#if step}
      <div
        class="mb-3 flex items-center gap-3.5 rounded-xl border border-border bg-card py-3 pr-3 pl-3.5"
        role="status"
      >
        <span
          class="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-hover text-foreground"
        >
          {#if step === 'account'}<UserPlus class="size-4" />{:else}<FolderPlus class="size-4" />{/if}
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-[13.5px] leading-5 font-medium text-foreground">
            {step === 'account' ? t('home.step.account.title') : t('home.step.project.title')}
          </p>
          <p class="text-[12.5px] leading-5 text-muted-foreground">
            {step === 'account' ? t('home.step.account.body') : t('home.step.project.body')}
          </p>
        </div>
        {#if step === 'account'}
          <Button onclick={() => ui.openSettings('accounts')}>{t('home.step.account.action')}</Button>
        {:else}
          <Button disabled={projects.busy} onclick={() => void chooseFolder()}>
            {t('home.step.project.action')}
          </Button>
        {/if}
      </div>
    {/if}

    <Composer />
  </div>
</section>
