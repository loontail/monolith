<script lang="ts">
  // The paths in the Find window: files, folders or masks (`*.svelte`, `crates/**/tests/`), any of
  // them; each with a mark that takes it out, and a field that adds one on Enter.
  import { fullText, IconButton, Input } from '$lib/components/ui';
  import { File, Folder, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let paths = $derived(find.conditions.paths);
  let typed = $state('');

  function add() {
    const path = typed
      .trim()
      .replaceAll('\\', '/')
      .replace(/^\.?\/+/u, '');
    if (path === '') return;
    if (!paths.includes(path)) find.set({ paths: [...paths, path] });
    typed = '';
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add();
  }
</script>

<div class="grid gap-1" data-find-paths>
  {#each paths as path (path)}
    {@const Icon = path.endsWith('/') ? Folder : File}
    <div class="flex h-7 items-center gap-2 pl-0.5" data-find-path={path}>
      <Icon size={14} class="shrink-0 text-muted" />
      <span class="min-w-0 flex-1 truncate mono" use:fullText>{visibleText(path)}</span>
      <IconButton
        label={t('git.find.dropPath', { path: visibleText(path) })}
        icon={X}
        size="xs"
        onclick={() => find.set({ paths: paths.filter((p) => p !== path) })}
      />
    </div>
  {/each}
  <Input
    bind:value={typed}
    size="xs"
    placeholder={t('git.find.addPath')}
    aria-label={t('git.find.addPath')}
    spellcheck={false}
    {onkeydown}
    onblur={add}
    data-find-add-path
  />
</div>
