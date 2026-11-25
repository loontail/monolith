<script lang="ts">
  // An unsaved new file (the + menu's "New file") until the editor takes it (FE-3): its text, and a
  // name under which it becomes a file of the project. The text is kept as it is typed.
  import { Button, Input, Textarea } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { targetId, type TabTarget } from '$lib/layout/strip';
  import { app, keymap, layout, notices, ui, worktrees } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { files, untitled } from '$lib/workspace/files';
  import { defaultRoot } from '$lib/workspace/goto';
  import { nameOf } from '$lib/workspace/open';
  import { nameProblem } from '$lib/workspace/tree';
  import HeaderBar from '../shell/HeaderBar.svelte';
  import { tabTitle, type TabViewProps } from '../shell/registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let text = $derived(untitled.text(tab.id));
  let name = $derived(tab.title);
  let busy = $state(false);
  let invalid = $state(false);
  let box: HTMLTextAreaElement | null = $state(null);
  let field: HTMLInputElement | null = $state(null);

  $effect(() => {
    if (visible) box?.focus();
  });

  const FAILED: Readonly<Record<string, MessageKey>> = { conflict: 'files.exists', denied: 'files.denied' };

  function refuse(key: MessageKey): void {
    invalid = true;
    field?.focus();
    notices.push('error', t(key));
  }

  async function save(): Promise<void> {
    if (busy) return;
    const path = name.trim().replaceAll('\\', '/').replace(/^\/+/u, '');
    if (path.split('/').some((part) => nameProblem(part) !== null)) {
      refuse('files.nameInvalid');
      return;
    }
    const project = tab.projectId ?? '';
    busy = true;
    const chat = layout.chatId ? app.chat(layout.chatId) : undefined;
    const worktree =
      chat?.session.projectId === project && chat.session.worktreeId
        ? worktrees.get(chat.session.worktreeId)?.path
        : undefined;
    const root = defaultRoot(await files.roots({ kind: 'project', id: project }), worktree);
    const written = root
      ? await workspace.fsWriteText(root.id, path, text, { encoding: 'UTF-8', bom: false }, null, false)
      : null;
    busy = false;
    if (!root || written?.status !== 'ok') {
      refuse(FAILED[(written?.status === 'error' && written.error.code) || ''] ?? 'files.failed');
      return;
    }
    const target: TabTarget = { scope: { kind: 'project', id: project }, base: root.path, path };
    untitled.forget([tab.id]);
    layout.retarget(tab.id, { id: targetId('file', target), kind: 'file', title: nameOf(target), target });
  }

  function onkeydown(event: KeyboardEvent): void {
    if (!visible) return;
    const at = { terminal: ui.terminalFocused, modal: modalOpen(), chat: false, file: true };
    if (keymap.match(event, at) !== 'save') return;
    event.preventDefault();
    void save();
  }
</script>

<svelte:window {onkeydown} />

<div class="flex h-full min-h-0 flex-col surface-ground" data-untitled={tab.untitled}>
  <HeaderBar pad={18}>
    <Input
      bind:ref={field}
      value={name}
      oninput={(e) => {
        invalid = false;
        layout.patch(tab.id, { title: e.currentTarget.value });
      }}
      onkeydown={(e) => {
        if (e.key === 'Enter') void save();
      }}
      size="xs"
      {invalid}
      placeholder={t('shell.untitled.name')}
      aria-label={t('shell.untitled.name')}
      class="w-60"
    />
    <Button size="sm" variant="quiet" {busy} onclick={() => void save()}>{t('common.save')}</Button>
  </HeaderBar>
  <div class="min-h-0 flex-1 overflow-auto px-[18px] py-3">
    <Textarea
      bind:ref={box}
      value={text}
      oninput={(e) => untitled.set(tab.id, e.currentTarget.value)}
      bare
      mono
      aria-label={tabTitle(tab)}
      class="min-h-full"
    />
  </div>
</div>
