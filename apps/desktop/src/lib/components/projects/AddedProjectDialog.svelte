<script lang="ts">
  // The card of a project just added (Open a folder…, New folder…, Clone a repository…): the user
  // names it and gives it its icon and colour (the pencil on its square opens the icon's dialog over
  // the card), and sets what its new chats and commits start with: the AI account of its next new
  // chat (New chat's own pick in this project), the Git profile of its repository where it is one,
  // and the browser profile its pages open as. The picks are made at once, as in Settings › Projects;
  // Done keeps the name, Later leaves the name as the folder gave it. The project is added already:
  // nothing here takes it back. Monolith never trusts the folder for the user: the card only says
  // that its first chat asks first.
  import { untrack } from 'svelte';
  import {
    BrowserProfileMark,
    Button,
    CardList,
    Dialog,
    Field,
    Input,
    Menu,
    MonoText,
    Pressable,
    ProjectMark,
    SettingRow,
  } from '$lib/components/ui';
  import { Branch, Pencil, Shield } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { projectRepos } from '$lib/git-profiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { MAX_PROJECT_NAME, projectNameProblem } from '$lib/projects/name';
  import { accounts, app, browser, projectMeta, projects, sessions } from '$lib/stores';
  import AccountMark from '../accounts/AccountMark.svelte';
  import AccountMenu from '../accounts/AccountMenu.svelte';
  import ProfileSelect from '../git-profiles/ProfileSelect.svelte';

  const t = i18n.t;
  const form = $props.id();
  /** New chat's draft, whose pick of an account in this project the card makes. */
  const home = sessions.home;
  /** The browser menu's value of "Last used". */
  const LAST = 'last';

  let project = $derived(projects.added ? app.project(projects.added) : undefined);
  let name = $state('');
  let failed = $state<string | null>(null);
  let busy = $state(false);
  let browserOpen = $state(false);

  // What the project has when the card opens; its repositories and the browser profiles are read.
  let opened: string | null = null;
  $effect.pre(() => {
    const id = project?.id ?? null;
    if (id === opened) return;
    opened = id;
    if (!project) return;
    name = project.name;
    failed = null;
    untrack(() => {
      void projectRepos.load(id as string);
      void browser.ensure();
    });
  });

  // Its branch, where its folder is a repository.
  $effect(() => {
    const id = project?.id;
    if (id && !project?.missing) return git.attach(id);
  });
  let branch = $derived(project ? (git.view(project.id, 'panel')?.brief?.head.label ?? null) : null);

  let look = $derived(project ? projectMeta.look(project) : null);
  let typed = $derived(name.trim());
  let problem = $derived(failed ?? projectNameProblem(typed, t));

  let account = $derived(
    project ? accounts.resolve(home.pickFor(project.id), project.id, app.sessions) : null,
  );
  let known = $derived(project ? projectRepos.of(project.id) : null);
  /** The one repository of its folder; with none or several, Settings › Projects sets theirs. */
  let repo = $derived(known?.state === 'ready' && known.repos.length === 1 ? known.repos[0] : null);
  let chosenBrowser = $derived(project ? browser.projectProfile(project.id) : null);
  let currentBrowser = $derived(browser.profiles.find((p) => p.id === chosenBrowser) ?? null);

  function close(): void {
    if (busy) return;
    projects.added = null;
  }

  /** The icon's dialog, over the card. */
  function editLook(): void {
    if (project) projectMeta.editing = { id: project.id };
  }

  async function done(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!project || busy) return;
    if (projectNameProblem(typed, t) !== null) return;
    if (typed !== project.name) {
      busy = true;
      const refused = await projects.rename(project.id, typed, true);
      busy = false;
      if (refused !== null) {
        failed = refused;
        return;
      }
    }
    projects.added = null;
  }

  async function pickBrowser(profile: string | null): Promise<void> {
    browserOpen = false;
    if (!project || profile === chosenBrowser) return;
    await browser.setProjectProfile(project.id, profile);
  }
</script>

{#snippet accountChip(props: Record<string, unknown>)}
  {#if account}
    <Button {...props} variant="select" size="sm" chevron class="max-w-[220px] shrink-0" data-added-account>
      <span class="flex min-w-0 items-center gap-2">
        <AccountMark {account} size={18} />
        <span class="truncate">{visibleText(account.profile.label)}</span>
      </span>
    </Button>
  {/if}
{/snippet}

<Dialog
  open={project !== undefined}
  title={project ? t('project.added.title', { name: plainTitle(project.name) }) : ''}
  size="sm"
  steady
  {busy}
  onclose={close}
  data-added-project
>
  {#if project && look}
    <form id={form} class="grid gap-4" onsubmit={done}>
      <p class="-mt-2 text-muted">{t('project.added.lead')}</p>
      <div class="flex min-w-0 items-end gap-3">
        <Pressable
          aria-label={t('project.look.changeOf', { name: plainTitle(project.name) })}
          class="relative grid shrink-0 place-items-center rounded-md"
          onclick={editLook}
          data-added-icon
        >
          <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} size={44} />
          <span
            class="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-sm border border-line-strong surface-card text-muted"
            aria-hidden="true"
          >
            <Pencil size={12} />
          </span>
        </Pressable>
        <Field label={t('project.added.name')} error={problem} class="min-w-0 flex-1">
          {#snippet children({ id, describedby, invalid })}
            <Input
              {id}
              bind:value={() => name, (text) => ((name = text), (failed = null))}
              aria-describedby={describedby}
              {invalid}
              maxlength={MAX_PROJECT_NAME}
              spellcheck={false}
              autocomplete="off"
              data-added-name
            />
          {/snippet}
        </Field>
      </div>
      <p class="-mt-1.5 flex min-w-0 items-center gap-1.5 text-label text-faint" data-added-where>
        <MonoText text={visibleText(project.path)} path class="min-w-0 shrink" />
        {#if branch}
          <span aria-hidden="true">·</span>
          <Branch size={12} class="shrink-0" />
          <span class="truncate">{visibleText(branch)}</span>
        {/if}
      </p>

      <CardList density="settings" data-added-defaults>
        {#if account}
          <SettingRow label={t('project.added.account')} data-added-row="account">
            <AccountMenu
              current={account}
              mode="new"
              align="end"
              offset={6}
              onpick={(id) => home.pickAccount(id, project.id)}
              chip={accountChip}
            />
          </SettingRow>
        {/if}
        {#if repo}
          <SettingRow label={t('project.added.git')} data-added-row="git">
            <ProfileSelect {repo} name={repo.name} disabled={repo.error !== null} />
          </SettingRow>
        {/if}
        {#if browser.status !== null}
          <SettingRow label={t('project.added.browser')} data-added-row="browser">
            <Menu.Root kind="pick" bind:open={browserOpen}>
              <Menu.Trigger>
                {#snippet child({ props })}
                  <Button
                    {...props}
                    variant="select"
                    size="sm"
                    chevron
                    class="max-w-[220px] shrink-0"
                    data-added-browser={currentBrowser?.id ?? LAST}
                  >
                    <span class="flex min-w-0 items-center gap-2">
                      {#if currentBrowser}<BrowserProfileMark
                          label={currentBrowser.label}
                          color={currentBrowser.color}
                          glyph={currentBrowser.glyph}
                          size={18}
                        />{/if}
                      <span class="truncate">
                        {currentBrowser
                          ? visibleText(currentBrowser.label)
                          : t('settings.projects.browser.lastUsed')}
                      </span>
                    </span>
                  </Button>
                {/snippet}
              </Menu.Trigger>
              <Menu.Content width={230} align="end" label={t('project.added.browser')}>
                <Menu.Picks value={currentBrowser?.id ?? LAST} label={t('project.added.browser')}>
                  <Menu.Pick value={LAST} onselect={() => void pickBrowser(null)}>
                    {t('settings.projects.browser.lastUsed')}
                  </Menu.Pick>
                  {#each browser.profiles as profile (profile.id)}
                    <Menu.Pick value={profile.id} onselect={() => void pickBrowser(profile.id)}>
                      {#snippet leading()}
                        <BrowserProfileMark
                          label={profile.label}
                          color={profile.color}
                          glyph={profile.glyph}
                          size={18}
                        />
                      {/snippet}
                      {visibleText(profile.label)}
                    </Menu.Pick>
                  {/each}
                </Menu.Picks>
              </Menu.Content>
            </Menu.Root>
          </SettingRow>
        {/if}
      </CardList>

      <p class="flex gap-2.5 text-label text-muted" data-added-trust>
        <Shield size={16} class="mt-px shrink-0" />
        <span>{t('project.added.trust')}</span>
      </p>
    </form>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('project.added.later')}</Button>
    <Button type="submit" {form} variant="primary" {busy}>{t('project.added.done')}</Button>
  {/snippet}
</Dialog>
