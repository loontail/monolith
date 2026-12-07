<script lang="ts" module>
  /** The project looked at last, for the next time. */
  let last: string | null = null;
</script>

<script lang="ts">
  // Settings, Projects: the projects by name, each with its own mark as the switcher draws it, and
  // what is kept about the chosen one. Add project is the switcher's Open a folder…: the system's
  // folder picker, then the new project's card (AddedProjectDialog, over this window too). Another
  // project leaves the page that shows until the other's folder, repositories and worktree setup are
  // read, so its cards come in one step.
  import { onMount, untrack } from 'svelte';
  import { Button, ProjectMark } from '$lib/components/ui';
  import { projectRepos } from '$lib/git-profiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { projectFacts, projectHas } from '$lib/settings/index';
  import type { SettingsFocus } from '$lib/settings/sections';
  import { app, layout, projectMeta, projects, projectSettings, ui, worktreeSetup } from '$lib/stores';
  import MasterDetail from '../MasterDetail.svelte';
  import ProjectDetail from './ProjectDetail.svelte';

  const t = i18n.t;

  let selected = $state<string | null>(last ?? (layout.projectId || null));
  let renaming = $state(false);

  function select(id: string): void {
    selected = last = id;
    renaming = false;
  }

  // Opened at a project.
  $effect(() => {
    const asked = ui.settings.focus?.project;
    if (!asked) return;
    select(asked);
    ui.focusTaken();
  });

  let shown = $derived((app.projects.find((p) => p.id === selected) ?? app.projects[0])?.id ?? null);

  // Opened at a card not every project has (Search): at a project that has it, once. Whether one is
  // in a repository is read first, without showing it.
  let placed: SettingsFocus | null = null;
  $effect(() => {
    const focus = ui.settings.focus;
    if (!focus?.row || focus.project || focus === placed) return;
    const found = projectHas(
      focus.row,
      untrack(() => shown),
      app.projects.map((p) => ({
        id: p.id,
        facts: projectFacts(p, worktreeSetup.of(p.id), worktreeSetup.failed.has(p.id)),
      })),
    );
    if (!found) return;
    untrack(() => {
      if (!found.known) {
        void worktreeSetup.load(found.id);
        return;
      }
      placed = focus;
      if (found.id !== shown) select(found.id);
    });
  });

  // Whether a folder is there is looked at anew; a list that could not be read is tried once more.
  let rereading = $state(true);
  onMount(() => {
    void app.reloadProjects().then(() => (rereading = false));
  });

  /** What a project's page reads as it opens: its folder's settings, its repositories, its worktree setup. */
  function read(project: ProjectItem): void {
    const id = project.id;
    void projectSettings.load(id);
    void projectRepos.load(id);
    void worktreeSetup.load(id);
  }

  /** Its page has what it shows: each of them read, or why not; a missing folder shows no more. */
  function ready(project: ProjectItem): boolean {
    const id = project.id;
    const known = projectSettings.of(id);
    if (known === undefined && projectSettings.failed[id] === undefined) return false;
    if (known?.missing ?? project.missing) return true;
    return (
      projectRepos.of(id).state !== 'loading' &&
      (worktreeSetup.of(id) !== undefined || worktreeSetup.failed.has(id))
    );
  }

  async function add(): Promise<void> {
    const added = await projects.addFromPicker(true, true);
    if (added) select(added.id);
  }
</script>

<MasterDetail
  label={t('settings.nav.projects')}
  items={app.projects}
  {selected}
  onselect={select}
  onrename={(id) => {
    select(id);
    renaming = true;
  }}
  add={{ label: t('settings.projects.add'), run: () => void add(), busy: projects.busy }}
  item={(project) => ({
    label: project.name,
    ...(project.missing ? { tone: 'faint' as const } : {}),
  })}
  loading={!app.projectsRead && (app.loading || rereading)}
  failed={app.projectsRead || app.loading || rereading ? null : (app.projectsFailed ?? '')}
  onretry={() => void app.load()}
  {ready}
  {read}
>
  {#snippet mark(project: ProjectItem, size: 24 | 28)}
    {@const look = projectMeta.look(project)}
    <ProjectMark
      glyph={look.glyph}
      letters={look.letters}
      color={look.color}
      emoji={look.emoji}
      {size}
    />
  {/snippet}

  {#snippet detail(project)}
    <!-- Only the chosen project's page is renamed (F2 on its row): not the one that stays meanwhile.
         By its id, which a list read again leaves as it was. -->
    {@const id = project.id}
    <ProjectDetail
      {project}
      bind:renaming={
        () => renaming && id === shown,
        (next) => {
          if (id === shown) renaming = next;
        }
      }
    />
  {/snippet}
  {#snippet empty()}
    <div class="grid justify-items-start gap-3" data-projects-empty>
      <span class="text-muted">{t('settings.projects.none')}</span>
      <Button variant="primary" busy={projects.busy} onclick={() => void add()}>
        {t('settings.projects.add')}
      </Button>
    </div>
  {/snippet}
</MasterDetail>
