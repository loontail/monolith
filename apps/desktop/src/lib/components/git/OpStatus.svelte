<script lang="ts">
  // What a checkout has to say, with what can be done about it: in the Git tab a card in the
  // graph's corner (what runs, with its phase, its bar and Cancel; a failure until it is closed; for
  // a moment how a long operation ended), in the panel a notice. What a pill or a node of the graph
  // shows where it was started (`repo.live`) the card leaves to it, and says it to a screen reader
  // alone; scrolled out of view, the card says it again. What is unfinished is the banner's
  // over the commit panel (OpBanner).
  import { Button, Notice, StatusCard, type IconComponent, type Tone } from '@monolith/design-system';
  import { Ban, CircleCheck, Info, TriangleAlert } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitOps } from '$lib/git';
  import { openRepo } from '$lib/git/open';
  import type { RunningOp } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { DONE_MS, type StripState } from '$lib/git/strip';
  import { gitUi } from '$lib/git/ui.svelte';
  import { ACTION_WORDS, doneText, failureText, runText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { outMs } from '@monolith/design-system/motion';
  import { cn } from '@monolith/design-system/utils';
  import { FailureActs } from './failureActs.svelte';
  import Working from './Working.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** `card`: the Git tab's, in the corner of the graph; `notice`: the panel's, in its column. */
    look: 'card' | 'notice';
    /** Where it stands in what holds it (the notice on a panel's 16 px line among sections). */
    class?: string;
  }

  let { projectId, repo, look, class: className }: Props = $props();
  const t = i18n.t;

  /** The panel says nothing of what went well; what is unfinished is the banner's. */
  let strip = $derived.by(() => {
    const now = look === 'card' ? repo.card : repo.strip;
    return now?.kind === 'unfinished' ? null : now;
  });

  function phase(run: RunningOp): string {
    if (run.phase !== null && run.percent !== null)
      return t('git.strip.percent', { phase: visibleText(run.phase), percent: run.percent });
    return visibleText(run.phase ?? run.line ?? '');
  }

  /** The card's: what runs now; its figure stands apart. */
  const step = (run: RunningOp): string => visibleText(run.phase ?? run.line ?? '');

  /** What a state without words of its own says: the notice's words, the card's line. */
  function wordsOf(state: StripState): string {
    switch (state.kind) {
      case 'waiting':
        return t('git.strip.waiting');
      case 'keptOut':
        return t(state.files.length === 1 ? 'git.dialog.keptOut' : 'git.dialog.keptOutMany', {
          files: list(state.files),
        });
      case 'submodules':
        return t('git.strip.submodules', { paths: list(state.paths) });
      case 'detached':
        return t('git.strip.detached', { label: visibleText(state.label) });
      default:
        return '';
    }
  }

  // ---- A failure's button ----

  let failed = $derived(strip?.kind === 'failed' ? strip : null);
  const acts = new FailureActs(() => ({
    projectId,
    repo,
    failed,
    where: look === 'notice' ? 'panel' : 'tab',
  }));

  async function showStash() {
    repo.dismiss();
    await repo.knownRefs();
    const oid = repo.refs?.stashes[0]?.oid;
    if (oid) repo.select({ kind: 'stash', oid });
    // The panel has no column for it: the Git tab shows its details.
    if (look === 'notice') openRepo(projectId, repo, oid !== undefined);
  }

  const list = (names: readonly string[]) => names.map(visibleText).join(', ');

  let icon = $derived<IconComponent>(
    strip?.kind === 'failed'
      ? Ban
      : strip?.kind === 'running'
        ? Working
        : strip?.kind === 'waiting' || strip?.kind === 'keptOut'
          ? TriangleAlert
          : strip?.kind === 'done'
            ? CircleCheck
            : Info,
  );
  let tone = $derived<Tone>(
    strip?.kind === 'failed'
      ? 'error'
      : strip?.kind === 'waiting' || strip?.kind === 'keptOut'
        ? 'attention'
        : strip?.kind === 'done'
          ? 'ok'
          : strip?.kind === 'running'
            ? 'info'
            : 'muted',
  );
  let closes = $derived(
    strip !== null && ['failed', 'waiting', 'keptOut', 'submodules', 'done'].includes(strip.kind),
  );
  let role = $derived<'status' | 'alert'>(strip?.kind === 'failed' ? 'alert' : 'status');

  /** The card's line: what it is about. */
  let title = $derived.by((): string => {
    switch (strip?.kind) {
      case undefined:
        return '';
      case 'failed':
        return t('git.card.failed', { what: runText(strip.op, repo) });
      case 'running':
        return runText(strip.run.op, repo);
      case 'done':
        return visibleText(doneText(strip.op, strip.before, strip.note));
      default:
        return strip ? wordsOf(strip) : '';
    }
  });
  /** What the card says under its line. */
  let under = $derived.by((): string => {
    switch (strip?.kind) {
      case 'failed':
        return visibleText(failureText(strip.failure, strip.op, repo));
      case 'running':
        return step(strip.run);
      default:
        return '';
    }
  });
  /** What runs, on the card: its corner's mark is Cancel. */
  let run = $derived(strip?.kind === 'running' ? strip.run : null);
  let percent = $derived(run && run.phase !== null ? run.percent : null);
  let cardActions = $derived(
    strip !== null && ['failed', 'waiting', 'submodules', 'detached'].includes(strip.kind),
  );

  /** What a pill or a node of the graph shows: the card leaves it to them. */
  let inPlace = $derived.by(() => {
    if (look !== 'card') return false;
    if (strip?.kind === 'running') return repo.live.shown(strip.run.op);
    if (strip?.kind === 'failed') return repo.live.shown(strip.op);
    // What it says beyond "done" (a branch brought up to its remote's) only the card says.
    if (strip?.kind === 'done') return !strip.note && repo.live.shown(strip.op);
    return false;
  });

  /** What went well fades out as its time ends. */
  let leaving = $state(false);
  $effect(() => {
    leaving = false;
    if (strip?.kind !== 'done') return;
    const timer = setTimeout(() => (leaving = true), DONE_MS - outMs());
    return () => clearTimeout(timer);
  });
</script>

{#snippet button(
  label: string,
  onclick: (event: MouseEvent) => void,
  more: { quiet?: boolean; why?: string; off?: boolean } = {},
)}
  <Button variant={more.quiet ? 'quiet' : 'ghost'} size="sm" why={more.why} disabled={more.off} {onclick}>
    {label}
  </Button>
{/snippet}

{#snippet words()}
  {#if strip?.kind === 'failed'}
    <span>{visibleText(failureText(strip.failure, strip.op, repo))}</span>
  {:else if strip?.kind === 'running'}
    <!-- What runs, and under it its phase, as the banner and the card have them: a phase that changes
         its length as it goes never moves what runs, nor the lists under the notice. -->
    <span class="block">{runText(strip.run.op, repo)}</span>
    {#if phase(strip.run)}
      <span class="mt-0.5 block text-label text-muted" data-git-strip-phase>{phase(strip.run)}</span>
    {/if}
  {:else if strip}
    <span>{wordsOf(strip)}</span>
  {/if}
{/snippet}

<!-- The card's quieter line. -->
{#snippet said()}{under}{/snippet}

{#snippet actions()}
  {#if strip?.kind === 'failed'}
    {#if acts.action !== 'none'}{@render button(t(ACTION_WORDS[acts.action]), () => acts.act(), {
        quiet: true,
      })}{/if}
    {#if strip.failure.output && acts.action !== 'output'}
      {@render button(t('git.strip.output'), () => acts.showOutput())}
    {/if}
  {:else if strip?.kind === 'running'}
    {@const running = strip.run}
    {@render button(t('git.cancel'), () => void gitOps.cancel(running), {
      off: running.cancelled || running.id === null || !running.cancellable,
    })}
  {:else if strip?.kind === 'waiting'}
    {@render button(t('git.strip.showStash'), () => void showStash(), { quiet: true })}
  {:else if strip?.kind === 'submodules'}
    {@const paths = [...strip.paths]}
    {@render button(t('git.strip.update'), () => void repo.act({ op: 'submoduleUpdate', paths }), {
      quiet: true,
      off: repo.busy('index'),
    })}
  {:else if strip?.kind === 'detached'}
    {@const from = strip.label}
    {@render button(
      t('git.strip.createBranch'),
      (e) =>
        gitUi.toggleNewBranch({
          repo,
          start: null,
          from,
          anchor: e.currentTarget as HTMLElement,
          align: 'start',
        }),
      { quiet: true },
    )}
  {/if}
{/snippet}

{#if strip && inPlace}
  <!-- Seen where it runs; heard from here. A failure is told by its popup. -->
  {#if strip.kind !== 'failed'}<span class="sr-only" role="status" data-git-said>{title}</span>{/if}
{:else if strip && look === 'card'}
  <!-- It fades in as a whole; another state is another card, so that a failure is told. -->
  <div
    class={cn(
      'absolute right-3.5 bottom-3.5 z-float w-notice max-w-[calc(100%-2*--spacing(3.5))] animate-in fade-in-0',
      leaving && 'animate-out fade-out-0 fill-mode-forwards',
      className,
    )}
    data-git-card
  >
    {#key strip.kind}
      <StatusCard
        icon={run ? undefined : icon}
        {tone}
        {role}
        {title}
        figure={percent === null ? undefined : `${percent}%`}
        progress={percent}
        progressLabel={run ? step(run) || title : undefined}
        actions={cardActions ? actions : undefined}
        onclose={run ? () => void gitOps.cancel(run) : closes ? () => repo.dismiss() : undefined}
        closeLabel={run ? t('git.cancel') : undefined}
        closeOff={run ? run.cancelled || run.id === null || !run.cancellable : false}
        class="w-full"
        data-git-strip={strip.kind}
        children={under ? said : undefined}
      />
    {/key}
  </div>
{:else if strip && strip.kind !== 'done'}
  <Notice
    {icon}
    {tone}
    {role}
    {actions}
    onclose={closes ? () => repo.dismiss() : undefined}
    data-git-strip={strip.kind}
    class={className}
  >
    {@render words()}
  </Notice>
{/if}
