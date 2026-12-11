<script lang="ts">
  // "Replace in 12 files?": what is replaced by what, the first six files with
  // their folders (with a regular expression each with its first new line, as the core makes it),
  // and what is left out. Nothing is written without the click on Replace.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, CardList, CutParts, CutText, Dialog, ELLIPSIS } from '@monolith/design-system';
  import { FileTypeIcon } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { workspace } from '$lib/workspace';
  import { lineOf } from '$lib/workspace/filesPanel.svelte';
  import { type FoundFile, pathKey } from '$lib/workspace/find/merge';
  import { planFiles, type ReplacePlan } from '$lib/workspace/find/plan';
  import type { FindSession } from '$lib/workspace/find/session.svelte';
  import { splitPath } from '$lib/workspace/quickOpen';

  interface Props {
    plan: ReplacePlan | null;
    session: FindSession;
    onconfirm: (plan: ReplacePlan) => void;
    oncancel: () => void;
  }

  let { plan, session: s, onconfirm, oncancel }: Props = $props();
  const t = i18n.t;

  /** Files listed by name. */
  const SHOWN = 6;

  let count = $derived(plan ? planFiles(plan) : 0);
  let paths = $derived(plan ? [...plan.editors.map((e) => e.path), ...plan.disk.map((f) => f.path)] : []);
  let shown = $derived(
    paths
      .slice(0, SHOWN)
      .map((p) => s.files.find((f) => pathKey(f.path) === pathKey(p)))
      .filter((f): f is FoundFile => f !== undefined),
  );
  let regex = $derived(s.ran?.options.regex ?? false);

  /** Of a new line shown: as much as of a result's line. */
  const LINE_UNITS = 240;

  /**
   * With a regular expression: each file's first new line, the core's replace of the line itself,
   * from where its result's text starts (what comes before the first match stays as it is).
   */
  let lines = $state.raw<Record<string, { text: string; cut: boolean }>>({});
  $effect(() => {
    const ran = s.ran;
    const options = ran?.options;
    if (!plan || !regex || !ran || !options) return;
    const replacement = s.replacement;
    const preserve = s.preserveCase;
    const files = shown;
    let live = true;
    void Promise.all(
      files.map(async (f) => {
        const first = f.lines[0];
        if (!first) return null;
        // The whole line, as the replace sees it (the preview is cut and without its indent).
        const text = await lineOf(ran.root, f.path, first.line);
        if (text === null) return null;
        const r = await workspace
          .wsReplaceText({ ...options, only: null, context: 0 }, replacement, preserve, text, [1])
          .catch(() => null);
        if (r?.status !== 'ok') return null;
        const from = first.previewStart;
        return [
          pathKey(f.path),
          { text: r.data.text.slice(from, from + LINE_UNITS), cut: first.cutBefore },
        ] as const;
      }),
    ).then((done) => {
      if (live) lines = Object.fromEntries(done.filter((d) => d !== null));
    });
    return () => {
      live = false;
    };
  });
</script>

<Dialog
  open={plan !== null}
  title={count === 1 ? t('find.confirm.titleOne') : t('find.confirm.title', { n: count })}
  description={s.replacement === '' ? t('find.confirm.delete') : undefined}
  size="lg"
  initialFocus="primary"
  onclose={oncancel}
  data-replace-dialog
>
  {#if s.replacement !== ''}
    <div class="flex min-w-0 flex-col gap-1 font-mono text-code" data-replace-words>
      <CutText
        text={s.ran?.options.pattern ?? s.query}
        tip
        class="rounded-xs bg-diff-del px-1.5 line-through"
      />
      <CutText text={s.replacement} tip class="rounded-xs bg-diff-add px-1.5" />
    </div>
  {/if}
  <CardList>
    {#each shown as file (file.path)}
      {@const parts = splitPath(file.path)}
      {@const line = lines[pathKey(file.path)]}
      <div class="flex min-w-0 flex-col gap-0.5 px-card-in py-2" data-replace-file={file.path}>
        <span class="flex min-w-0 items-center gap-icon">
          <FileTypeIcon name={parts.name} />
          <CutText text={visibleText(parts.name)} tip />
          <CutText
            text={visibleText(parts.dir.replace(/\/$/u, ''))}
            at="start"
            tip
            class="flex-1 text-faint"
          />
        </span>
        {#if regex && line !== undefined}
          <!-- Under the name, past the 16 px icon and its gap. -->
          <CutParts
            parts={[
              ...(line.cut ? [{ text: ELLIPSIS, class: 'text-faint' }] : []),
              { text: visibleText(line.text) },
            ]}
            pre
            tip
            class="pl-[calc(--spacing(4)+var(--space-icon))] font-mono text-code text-muted"
            data-replace-line
          />
        {/if}
      </div>
    {/each}
    {#if count > SHOWN}
      <div class="px-card-in py-2 text-muted">{t('find.confirm.more', { n: count - SHOWN })}</div>
    {/if}
  </CardList>
  {#if plan && plan.leftOut > 0}
    <p class="text-muted">
      {plan.leftOut === 1 ? t('find.confirm.leftOutOne') : t('find.confirm.leftOut', { n: plan.leftOut })}
    </p>
  {/if}
  {#if s.summary?.limitHit}<p class="text-muted">{t('find.confirm.limit')}</p>{/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={oncancel} data-safe>{t('ui.cancel')}</Button>
    <Button
      variant="primary"
      hint="Enter"
      onclick={() => {
        if (plan) onconfirm(plan);
      }}
      data-replace-confirm
    >
      {t('find.confirm.action')}
    </Button>
  {/snippet}
</Dialog>
