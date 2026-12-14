<script lang="ts">
  // The page of one project: its name and folder, the folders its chats get
  // besides, and its trust. A missing folder can be located; the rest of the page waits for it. Its
  // icon and colour are changed at its mark (the pencil, or the menu's Change icon…).
  import { untrack } from 'svelte';
  import {
    AddRow,
    Button,
    CardList,
    IconButton,
    MarkEdit,
    Menu,
    ProjectMark,
    SettingRow,
  } from '@monolith/design-system';
  import { X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { projectEditor } from '$lib/projects/editor';
  import { MAX_PROJECT_NAME, projectNameProblem } from '$lib/projects/name';
  import type { SessionId } from '$lib/runtime/types';
  import { app, projectMeta, projects, projectSettings, sessions } from '$lib/stores';
  import type { Moved } from '$lib/stores/projectSettings.svelte';
  import DetailHead from '../DetailHead.svelte';
  import RowState from '../RowState.svelte';
  import { PROJECT_CARDS, TRUST_ROWS } from './cards';

  let { project, renaming = $bindable(false) }: { project: ProjectItem; renaming?: boolean } = $props();

  const t = i18n.t;

  let known = $derived(projectSettings.of(project.id));
  /** The icon editor is open. */
  let editing = $state(false);
  let unread = $derived(projectSettings.failed[project.id]);
  let missing = $derived(known?.missing ?? project.missing);

  // Read when the page opens, and when the folder came or went (not when the list is read again).
  let shown = $derived(project.id);
  let gone = $derived(project.missing);
  $effect(() => {
    void gone;
    const id = shown;
    untrack(() => void projectSettings.load(id));
  });
  $effect(() => {
    if (known && known.missing !== project.missing) void app.reloadProjects();
  });

  // ---- The folder ----

  let notLocated = $state<string | null>(null);

  async function locate(): Promise<void> {
    notLocated = reasonOf(await projectSettings.locate(project.id));
  }

  // ---- The folders ----

  interface Extra {
    readonly path: string;
    /** The one chat that has it; null: every chat of the project. */
    readonly chat: { id: SessionId; title: string } | null;
  }

  let extra = $derived.by<Extra[]>(() => [
    ...(known?.folders ?? []).map((path) => ({ path, chat: null })),
    ...(known?.chatFolders ?? []).map(({ path, sessionId, title }) => ({
      path,
      chat: { id: sessionId, title: title || t('settings.projects.untitled') },
    })),
  ]);
  let adding = $state(false);
  let notAdded = $state<string | null>(null);
  let notRemoved = $state.raw<{ key: string; reason: string } | null>(null);

  const keyOf = ({ path, chat }: Extra) => `${chat?.id ?? ''}|${path}`;

  async function add(): Promise<void> {
    adding = true;
    notAdded = reasonOf(await projectSettings.addFolder(project.id));
    adding = false;
  }

  async function remove(folder: Extra): Promise<void> {
    notRemoved = null;
    const { path, chat } = folder;
    const reason = reasonOf(
      chat
        ? await projectSettings.removeChatFolder(project.id, chat.id, path)
        : await projectSettings.removeFolder(project.id, path),
    );
    if (reason !== null) notRemoved = { key: keyOf(folder), reason };
  }

  function detailOf(folder: Extra): { detail?: string; detailTone?: 'error' } {
    if (notRemoved?.key === keyOf(folder))
      return {
        detail: t('settings.projects.notRemoved', { reason: notRemoved.reason }),
        detailTone: 'error',
      };
    return folder.chat ? { detail: t('settings.projects.onlyIn', { chat: folder.chat.title }) } : {};
  }

  function reasonOf(moved: Moved): string | null {
    return moved.ok ? null : moved.reason;
  }

  // ---- Trust ----

  let trust = $derived.by(() => {
    const now = known?.trust;
    switch (now?.state) {
      case 'trusted':
        return { label: t('settings.projects.trust.trusted'), tone: undefined };
      case 'changed':
        return { label: t('settings.projects.trust.changed'), tone: 'text-attention' };
      case 'untrusted':
        return { label: t('settings.projects.trust.untrusted'), tone: undefined };
      case 'blocked':
        return {
          label: t('settings.projects.trust.blocked', { reason: now.reason ?? '' }),
          tone: 'text-error',
        };
      default:
        return null;
    }
  });

  // The editor's language servers hear the trust given or taken back themselves (`sessions.onTrust`).
  function review(): void {
    const id = project.id;
    sessions.askTrust(id, 'settings', () => projectSettings.load(id));
  }
</script>

<DetailHead
  title={project.name}
  sub={project.path}
  mono
  bind:renaming
  rename={{
    value: project.name,
    max: MAX_PROJECT_NAME,
    validate: (name) => projectNameProblem(name, t),
    save: async (name) => {
      const refused = await projects.rename(project.id, name, true);
      return refused === null ? null : t('settings.state.notSaved', { reason: refused });
    },
  }}
>
  {#snippet media()}
    {@const look = projectMeta.look(project)}
    <MarkEdit
      bind:open={editing}
      label={t('project.look.changeOf', { name: project.name })}
      editor={projectEditor(project, app.projects, projectMeta)}
      data-project-icon
    >
      {#snippet mark()}
        <ProjectMark
          glyph={look.glyph}
          letters={look.letters}
          color={look.color}
          emoji={look.emoji}
          size={44}
        />
      {/snippet}
    </MarkEdit>
  {/snippet}
  {#snippet menu()}
    <Menu.Item disabled={missing} onselect={() => void projects.reveal(project.id)}>
      {t('settings.projects.open')}
    </Menu.Item>
    <Menu.Item onselect={() => (renaming = true)}>{t('settings.projects.rename')}</Menu.Item>
    <Menu.Item onselect={() => (editing = true)}>
      {t('project.look.change')}
    </Menu.Item>
    <Menu.Item disabled={adding} onselect={() => void add()}>{t('settings.projects.addFolder')}</Menu.Item>
    <Menu.Divider />
    <Menu.Item danger onselect={() => (projects.removing = project.id)}>
      {t('settings.projects.removeItem')}
    </Menu.Item>
  {/snippet}
</DetailHead>

{#if missing}
  <CardList density="settings" data-project-missing>
    <SettingRow
      label={t('settings.projects.missing')}
      detail={notLocated === null ? undefined : t('settings.projects.notLocated', { reason: notLocated })}
      detailTone="error"
      data-setting-row="locate"
    >
      <Button size="sm" onclick={() => void locate()}>{t('settings.projects.locate')}</Button>
    </SettingRow>
  </CardList>
{:else}
  {#each PROJECT_CARDS as card (card.id)}
    <card.component {project} />
  {/each}
{/if}

{#if extra.length > 0 || notAdded !== null}
  <CardList label={t('settings.projects.folders')} density="settings" data-settings-group="folders">
    {#each extra as folder (keyOf(folder))}
      <SettingRow label={folder.path} mono path {...detailOf(folder)} data-project-folder={folder.path}>
        <IconButton
          label={t('settings.projects.removeFolder', { path: folder.path })}
          icon={X}
          iconSize={16}
          onclick={() => void remove(folder)}
        />
      </SettingRow>
    {/each}
    {#if notAdded !== null}
      <div
        class="grid min-h-row-setting items-center px-card py-2.5 text-label wrap-anywhere text-error [[data-card]>*+&]:min-h-[calc(var(--space-row-setting)+1px)]"
        role="alert"
      >
        {t('settings.projects.notAdded', { reason: notAdded })}
      </div>
    {/if}
    <AddRow label={t('settings.projects.addFolder')} busy={adding} onclick={() => void add()} />
  </CardList>
{/if}

{#if !missing}
  <CardList label={t('settings.projects.trust')} density="settings" data-settings-group="trust">
    {#if unread !== undefined || known?.trust?.state === 'unreadable'}
      <RowState
        label={t('settings.projects.trust')}
        row="trust"
        failed={unread ?? known?.trust?.reason ?? ''}
        onretry={() => void projectSettings.load(project.id)}
      />
    {:else if trust}
      <SettingRow
        label={trust.label}
        class={trust.tone}
        data-setting-row="trust"
        data-project-trust={known?.trust?.state}
      >
        <Button variant="ghost" size="sm" onclick={review}>{t('settings.projects.review')}</Button>
      </SettingRow>
    {:else}
      <RowState label={t('settings.projects.trust')} row="trust" busy />
    {/if}
    {#each TRUST_ROWS as part (part.id)}
      <part.component {project} />
    {/each}
  </CardList>
{/if}
