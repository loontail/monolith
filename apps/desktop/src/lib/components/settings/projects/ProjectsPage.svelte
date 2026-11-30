<script lang="ts" module>
  /** The project looked at last, for the next time. */
  let last: string | null = null;
</script>

<script lang="ts">
  // Settings, Projects: the projects by name, and what is
  // kept about the chosen one. Add project is the switcher's Open a folder…: the system's folder
  // picker, then the new project's card (AddedProjectDialog, over this window too).
  import { onMount, untrack } from 'svelte';
  import { Button } from '$lib/components/ui';
  import { Folder } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { projectFacts, projectHas } from '$lib/settings/index';
  import type { SettingsFocus } from '$lib/settings/sections';
  import { app, layout, projects, ui, worktreeSetup } from '$lib/stores';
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
    icon: Folder,
    ...(project.missing ? { tone: 'faint' as const } : {}),
  })}
  loading={!app.projectsRead && (app.loading || rereading)}
  failed={app.projectsRead || app.loading || rereading ? null : (app.projectsFailed ?? '')}
  onretry={() => void app.load()}
>
  {#snippet detail(project)}
    <ProjectDetail {project} bind:renaming />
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
