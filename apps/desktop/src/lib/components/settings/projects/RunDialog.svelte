<script lang="ts">
  // "Run" (docs/design/redesign/git-profiles.md 2.5): the one command line a new worktree's first chat
  // runs in a terminal tab, after the worktree's own trust. Monolith keeps it; the repository never
  // sets it, and this dialog's Save is the only way it changes. An empty line is none.
  import { Button, Dialog, Input } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { worktreeSetup } from '$lib/stores';
  import { commandProblem, MAX_COMMAND } from '$lib/worktrees/setup.svelte';

  interface Props {
    open: boolean;
    projectId: ProjectId;
    run: string | null;
    onclose: () => void;
  }

  let { open, projectId, run, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let text = $state('');
  let busy = $state(false);
  let refused = $state<string | null>(null);

  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen) {
      text = run ?? '';
      refused = null;
    }
    wasOpen = open;
  });

  let problem = $derived(
    commandProblem(text) ? t('settings.projects.run.invalid', { count: MAX_COMMAND }) : null,
  );
  let error = $derived(refused ?? problem);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || problem !== null) return;
    busy = true;
    refused = null;
    const saved = await worktreeSetup.saveRun(projectId, text.trim());
    busy = false;
    if (saved.ok) onclose();
    else
      refused =
        saved.code === 'commandInvalid'
          ? t('settings.projects.run.invalid', { count: MAX_COMMAND })
          : t('settings.projects.copy.failed', { reason: visibleText(saved.message) });
  }
</script>

<Dialog {open} title={t('settings.projects.worktree.run')} size="lg" {busy} onclose={() => onclose()}>
  <form id={form} class="grid gap-1.5" onsubmit={(event) => void submit(event)} novalidate>
    <Input
      bind:value={() => text, (next) => ((text = next), (refused = null))}
      mono
      spellcheck={false}
      maxlength={MAX_COMMAND * 2}
      placeholder={t('settings.projects.run.placeholder')}
      invalid={error !== null}
      aria-label={t('settings.projects.worktree.run')}
      data-run-command
    />
    {#if error}<p class="text-label wrap-anywhere text-error" role="alert">{error}</p>{/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => onclose()}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" {busy} disabled={problem !== null}>
      {t('common.save')}
    </Button>
  {/snippet}
</Dialog>
