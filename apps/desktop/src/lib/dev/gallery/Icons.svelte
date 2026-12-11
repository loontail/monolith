<script lang="ts">
  // DEV ONLY: every icon, ours first, then the file-type icons of some names.
  import type { Component } from 'svelte';
  import * as icons from '@monolith/design-system/icons';
  import { FileTypeIcon } from '@monolith/design-system/icons';

  const NOT_MARKS = new Set(['RawIcon', 'FileTypeIcon', 'ICON_SIZES']);
  const all = Object.entries(icons).filter(([name]) => !NOT_MARKS.has(name)) as [
    string,
    Component<{ size?: number; class?: string }>,
  ][];
  const ours = new Set([
    'BottomPanel',
    'Branch',
    'Git',
    'PanelAgents',
    'PanelChanges',
    'PanelCommit',
    'PanelContext',
    'PanelFiles',
    'Pop',
    'SideBar',
    'Sliders',
    'SplitView',
    'Stash',
    'Stop',
    'WindowClose',
    'WindowMax',
    'WindowMin',
    'WindowRestore',
  ]);
  const ordered = [...all.filter(([name]) => ours.has(name)), ...all.filter(([name]) => !ours.has(name))];

  const FOLDERS = ['src', '.github', 'node_modules', 'docs', 'tests', 'scripts', 'target', 'assets', 'apps'];
  const FILES = [
    'package.json',
    'Cargo.toml',
    'Cargo.lock',
    '.gitignore',
    'Dockerfile',
    'README.md',
    'LICENSE',
    'tsconfig.json',
    'pnpm-lock.yaml',
    '.editorconfig',
    '.env',
    'main.rs',
    'app.ts',
    'App.svelte',
    'index.html',
    'theme.css',
    'data.json',
    'config.yaml',
    'logo.png',
    'report.pdf',
    'notes.txt',
    'unknown',
  ];
</script>

<div class="grid gap-3">
  <div class="flex flex-wrap gap-3 text-muted">
    {#each ordered as [name, Icon] (name)}
      <span class="grid size-5 place-items-center" class:text-fg={ours.has(name)} data-icon={name}>
        <Icon size={16} />
      </span>
    {/each}
  </div>
  <div class="flex flex-wrap gap-3" data-file-icons>
    {#each FOLDERS as name (name)}
      <span class="grid size-5 place-items-center"><FileTypeIcon {name} folder /></span>
      <span class="grid size-5 place-items-center"><FileTypeIcon {name} folder open /></span>
    {/each}
    {#each FILES as name (name)}
      <span class="grid size-5 place-items-center"><FileTypeIcon {name} /></span>
    {/each}
  </div>
</div>
