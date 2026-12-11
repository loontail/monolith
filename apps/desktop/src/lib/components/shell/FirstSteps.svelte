<script lang="ts">
  // What New chat cannot start without: a row with one action for each thing that is
  // missing, each with its own sign (the program a terminal's, an account the AI accounts' sparkle as
  // in Settings, a project a folder). A thing that came turns into a check and its name; with the last one the card goes and
  // the focus is in the composer. The program is looked for again whenever the window gets the focus.
  import { tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { Button, CardList, ItemRow, type IconComponent } from '@monolith/design-system';
  import { Check, Folder, Sparkle, SquareTerminal } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { accounts, app, cli, link, linkAccount, links, projects, win } from '$lib/stores';
  import { addProject } from './actions';

  const t = i18n.t;

  /**
   * The vendor's page about installing and updating the program (the core's `programs.rs` names the
   * same). Monolith's browser refuses the AI vendors' hosts, so only the system browser is offered.
   */
  const SETUP = 'https://code.claude.com/docs/en/setup';
  const PROGRAM = 'Claude Code';

  interface Step {
    readonly id: 'program' | 'account' | 'project';
    readonly icon: IconComponent;
    /** What is missing; null: it is there. */
    readonly missing: string | null;
    /** What came. */
    readonly name: string;
    readonly action: { label: string; primary: boolean; busy?: boolean; run: () => void };
  }

  /**
   * What is wrong with the program, read as Settings › About reads it (`programs.rs`): the install
   * the launches would take, else the first one new enough that they could not start, else the first
   * one with a version, which is too old. Null while nothing is known to be wrong.
   */
  let program = $derived.by((): { text: string; old: boolean } | null => {
    const info = cli.info;
    if (!info || (info.meetsGate && info.selected !== null)) return null;
    const { candidates } = info;
    const found =
      candidates.find((c) => c.meetsGate) ?? candidates.find((c) => c.version !== null) ?? candidates[0];
    if (found && !found.meetsGate && found.version !== null)
      return { text: t('shell.first.old', { version: found.version, required: info.gate }), old: true };
    // "Not installed" says itself; any other reason, also a search that could not run, is said.
    const reason = info.problemCode === 'noInstallation' ? null : info.problem;
    if (!found && reason === null) return { text: t('shell.first.program'), old: false };
    return { text: t('shell.first.broken', { problem: reason ?? info.problem ?? '' }), old: false };
  });

  let steps = $derived.by((): Step[] => [
    {
      id: 'program',
      icon: SquareTerminal,
      missing: program?.text ?? null,
      name: `${PROGRAM} ${cli.info?.version ?? ''}`.trim(),
      action: {
        label: program?.old ? t('settings.about.update') : t('settings.about.install'),
        primary: false,
        run: () => links.request(SETUP, { pane: false }),
      },
    },
    {
      id: 'account',
      icon: Sparkle,
      missing: accounts.live.length === 0 ? t('shell.command.linkAccount') : null,
      name: accounts.live[0]?.profile.label ?? '',
      action: { label: t('shell.first.link'), primary: true, run: () => linkAccount() },
    },
    {
      id: 'project',
      icon: Folder,
      missing: app.projects.length === 0 ? t('shell.first.project') : null,
      name: app.projects[0]?.name ?? '',
      action: {
        label: t('shell.first.add'),
        primary: true,
        busy: projects.busy,
        run: () => void addProject(),
      },
    },
  ]);

  /** Nothing is missing only because it was not read yet. */
  let known = $derived(
    app.projectsRead && accounts.ready && (!cli.available || cli.info !== null || cli.error !== null),
  );
  let missing = $derived(known ? steps.filter((step) => step.missing !== null) : []);
  /** What was missing while the card is there. */
  const asked = new SvelteSet<Step['id']>();
  let rows = $derived(steps.filter((step) => step.missing !== null || asked.has(step.id)));
  /** The card went; the focus goes to the composer as soon as no dialog has it. */
  let finished = $state(false);

  $effect(() => {
    const ids = missing.map((step) => step.id);
    untrack(() => {
      if (ids.length > 0) for (const id of ids) asked.add(id);
      else if (asked.size > 0) {
        asked.clear();
        finished = true;
      }
    });
  });

  $effect(() => {
    if (!finished || link.kind !== null) return;
    finished = false;
    void tick().then(() => {
      if (modalOpen()) return;
      document
        .querySelector<HTMLElement>('[data-tab-view]:not([inert]) [data-composer] textarea')
        ?.focus({ preventScroll: true });
    });
  });

  $effect(() => {
    if (win.focused && untrack(() => program !== null)) void untrack(() => cli.load());
  });
</script>

{#if missing.length > 0}
  <CardList density="page" aria-label={t('shell.first.label')} data-first-steps>
    {#each rows as step (step.id)}
      <div class="grid min-h-row-2" data-step={step.id} data-measure="first-step">
        {#if step.missing === null}
          <ItemRow icon={Check} title={step.name} />
        {:else}
          <ItemRow icon={step.icon}>
            {#snippet title()}
              <!-- What is wrong with the program can be long (a path, the system's words): it wraps
                   rather than being cut. -->
              <span
                class={step.id === 'program' ? 'text-attention whitespace-normal wrap-anywhere' : undefined}
              >
                {step.missing}
              </span>
            {/snippet}
            {#snippet trailing()}
              <Button
                size="sm"
                variant={step.action.primary ? 'primary' : 'quiet'}
                busy={step.action.busy}
                aria-label="{step.action.label}: {step.missing}"
                onclick={step.action.run}
              >
                {step.action.label}
              </Button>
            {/snippet}
          </ItemRow>
        {/if}
      </div>
    {/each}
  </CardList>
{/if}
