<script lang="ts">
  // The menu of Find's Path chip: a field that adds a file, a folder or a mask (`*.svelte`,
  // `crates/**/tests/`) on Enter, and the paths given, any of them, each with a × that takes it out.
  import { fullText, IconButton, Input, KeysText } from '$lib/components/ui';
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

<div class="grid gap-1 p-0.5" data-find-paths>
  <Input
    bind:value={typed}
    size="sm"
    placeholder={t('git.find.addPath')}
    aria-label={t('git.find.addPath')}
    spellcheck={false}
    {onkeydown}
    data-find-add-path
  />
  {#if paths.length === 0}
    <p class="px-1.5 py-1 text-label text-faint">
      <KeysText message="git.find.pathHint" keys={{ enter: ['Enter'] }} />
    </p>
  {/if}
  {#each paths as path (path)}
    {@const Icon = path.endsWith('/') ? Folder : File}
    <div class="flex h-8 items-center gap-2 pr-0.5 pl-1.5" data-find-path={path}>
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
</div>
