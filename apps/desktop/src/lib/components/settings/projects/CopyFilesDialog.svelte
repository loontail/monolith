<script lang="ts">
  // "Copy files": the patterns of `.worktreeinclude`, one
  // `.gitignore` pattern per line; a new worktree gets a copy of each ignored file they match. Save
  // (Ctrl+Enter) writes the file at the checkout root from the version it was read at: when it changed
  // on disk meanwhile, nothing is written and the dialog offers the new file or to save anyway.
  // An empty list removes the file.
  import { Button, Dialog, Textarea } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { otherKey, primaryKey } from '$lib/platform';
  import type { ProjectId, ProjectWorktree } from '$lib/ipc/client';
  import { worktreeSetup } from '$lib/stores';
  import { MAX_PATTERNS, patternProblem, patternsOf, type SetupError } from '$lib/worktrees/setup.svelte';
  import { refusal } from './words';

  interface Props {
    open: boolean;
    projectId: ProjectId;
    patterns: readonly string[];
    version: ProjectWorktree['version'];
    onclose: () => void;
  }

  let { open, projectId, patterns, version, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let text = $state('');
  /** The version the field was filled from. */
  let base = $state.raw<ProjectWorktree['version']>(null);
  let busy = $state(false);
  let refused = $state<string | null>(null);
  /** The file changed on disk since it was read. */
  let changed = $state(false);

  // Filled each time it opens, from what the card read.
  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen) {
      text = patterns.join('\n');
      base = version;
      refused = null;
      changed = false;
    }
    wasOpen = open;
  });

  let problem = $derived.by((): string | null => {
    const list = patternsOf(text);
    if (list.length > MAX_PATTERNS) return t('settings.projects.copy.tooMany', { count: MAX_PATTERNS });
    for (const pattern of list) {
      const why = patternProblem(pattern);
      if (why === 'notRelative')
        return t('settings.projects.copy.notRelative', { pattern: visibleText(pattern) });
      if (why) return t('settings.projects.copy.invalid', { pattern: visibleText(pattern) });
    }
    return null;
  });
  let error = $derived(refused ?? problem);

  /** What the core's refusal says, by its code (a pattern's refusal names the pattern). */
  function words(error: SetupError): string {
    const pattern = visibleText(error.message);
    switch (error.code) {
      case 'notRelative':
        return t('settings.projects.copy.notRelative', { pattern });
      case 'protectedName':
        return t('settings.projects.copy.protected', { pattern });
      case 'patternInvalid':
        return t('settings.projects.copy.invalid', { pattern });
      case 'tooManyPatterns':
        return t('settings.projects.copy.tooMany', { count: MAX_PATTERNS });
      default:
        return t('settings.projects.copy.failed', { reason: refusal(t, error) });
    }
  }

  async function save(from: ProjectWorktree['version']): Promise<void> {
    if (busy || problem !== null) return;
    busy = true;
    refused = null;
    const saved = await worktreeSetup.savePatterns(projectId, patternsOf(text), from);
    busy = false;
    if (saved.ok) onclose();
    else if (saved.code === 'conflict') changed = true;
    else refused = words(saved);
  }

  /** "Use the new file": the field takes what is on disk now. */
  async function useNew(): Promise<void> {
    busy = true;
    await worktreeSetup.load(projectId);
    busy = false;
    const now = worktreeSetup.of(projectId);
    if (!now) return;
    text = now.patterns.join('\n');
    base = now.version;
    changed = false;
  }

  /** "Save anyway": over what is on disk now. */
  async function saveAnyway(): Promise<void> {
    busy = true;
    await worktreeSetup.load(projectId);
    busy = false;
    changed = false;
    await save(worktreeSetup.of(projectId)?.version ?? null);
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!changed) void save(base);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && primaryKey(event) && !otherKey(event) && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (!changed) void save(base);
    }
  }
</script>

<Dialog {open} title={t('settings.projects.worktree.copy')} {busy} onclose={() => onclose()}>
  <form id={form} class="grid gap-1.5" onsubmit={submit} novalidate>
    <!-- The file the patterns are, over the field as a label is. -->
    <p id="{form}-caption" class="mono text-label font-medium text-muted">.worktreeinclude</p>
    <!-- Five lines, growing to ten, then it scrolls itself: what is under it stays in view. -->
    <Textarea
      bind:value={() => text, (next) => ((text = next), (refused = null))}
      mono
      rows={5}
      maxRows={10}
      spellcheck={false}
      invalid={error !== null}
      aria-label={t('settings.projects.worktree.copy')}
      aria-describedby="{form}-caption"
      onkeydown={keydown}
      data-copy-files
    />
    {#if error}<p class="text-label wrap-anywhere text-error" role="alert">{error}</p>{/if}
    {#if changed}
      <p class="text-label text-attention" role="alert" data-copy-files-changed>
        {t('settings.projects.copy.changed')}
      </p>
    {/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => onclose()}>{t('ui.cancel')}</Button>
    {#if changed}
      <Button variant="quiet" onclick={() => void useNew()}>{t('settings.projects.copy.useNew')}</Button>
      <Button variant="primary" {busy} onclick={() => void saveAnyway()}>
        {t('settings.projects.copy.saveAnyway')}
      </Button>
    {:else}
      <Button type="submit" {form} variant="primary" {busy} disabled={problem !== null} hint="Ctrl Enter">
        {t('common.save')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
