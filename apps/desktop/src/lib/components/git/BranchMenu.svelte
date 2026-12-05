<script lang="ts">
  // Finding a branch to switch to, or making one. `pick` only chooses:
  // "Cherry-pick onto". The list draws its first rows, and more as its end comes into sight. A branch
  // is drawn as its pill is: HEAD's with a check, a computer for one here, a cloud where its remote's
  // stands at the same commit, how many commits there are to push and to pull; the remotes' group
  // has only what is not here too, by its name without the remote's (another remote than the one
  // after it).
  import type { Attachment } from 'svelte/attachments';
  import { PickList, Popover } from '$lib/components/ui';
  import { Branch, Check, Cloud, FolderGit2, Laptop } from '$lib/components/ui/icons';
  import type { LocalRef } from '$lib/git/api';
  import { dashed, validName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import SyncCount from './SyncCount.svelte';

  interface Props {
    repo: RepoState;
    mode: 'switch' | 'pick';
    open?: boolean;
    title?: string;
    anchor?: HTMLElement | null;
    offset?: number;
    alignOffset?: number;
    /** A local branch. */
    onpick: (branch: LocalRef) => void;
    /** A remote branch, by its remote and its name. */
    onremote?: (remote: string, name: string) => void;
    oncreate?: (name: string) => void;
  }

  let {
    repo,
    mode,
    open = $bindable(false),
    title,
    anchor = null,
    offset = 6,
    alignOffset = 0,
    onpick,
    onremote,
    oncreate,
  }: Props = $props();
  const t = i18n.t;
  /** Rows drawn at first, and how many more each time the end of the list comes near. */
  const STEP = 40;
  /** How near, px. */
  const NEAR = 160;

  let typed = $state('');
  $effect(() => {
    if (!open) return;
    typed = '';
    void repo.needRefs();
  });

  let text = $derived(typed.trim().toLocaleLowerCase());
  const has = (name: string) => name.toLocaleLowerCase().includes(text);
  let allLocals = $derived((repo.refs?.locals ?? []).filter((b) => has(b.name)));
  let here = $derived(new Set((repo.refs?.locals ?? []).map((b) => b.name)));
  let several = $derived((repo.refs?.remotes.length ?? 0) > 1);
  let allRemotes = $derived(
    mode === 'pick'
      ? []
      : (repo.refs?.remotes ?? [])
          .flatMap((group) =>
            group.branches.map((b) => ({
              remote: group.name,
              name: b.name,
              full: `${group.name}/${b.name}`,
            })),
          )
          .filter((b) => !here.has(b.name) && has(b.full)),
  );
  /** A local branch at the same commit as the remote branch it follows: one pill, a computer and a cloud. */
  const even = (b: LocalRef) => b.upstream !== null && !b.gone && b.ahead === 0 && b.behind === 0;
  /** How many rows are drawn, for what is typed now: the local ones first. */
  let asked = $state.raw({ text: '', count: STEP });
  let count = $derived(asked.text === text ? asked.count : STEP);
  let locals = $derived(allLocals.slice(0, count));
  let remotes = $derived(allRemotes.slice(0, Math.max(0, count - allLocals.length)));
  let cut = $derived(count < allLocals.length + allRemotes.length);
  /**
   * After the drawn rows: asks for more once they are near the foot of the list, and again after each
   * step while they still are (`drawn` gives a new one).
   */
  const nearEnd =
    (drawn: number): Attachment<HTMLElement> =>
    (el) => {
      if (typeof IntersectionObserver === 'undefined') return;
      const seen = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) asked = { text, count: drawn + STEP };
        },
        { root: el.parentElement, rootMargin: `0px 0px ${NEAR}px 0px` },
      );
      seen.observe(el);
      return () => seen.disconnect();
    };
  let name = $derived(typed.trim());
  let fresh = $derived(
    mode === 'switch' &&
      oncreate !== undefined &&
      validName(name) &&
      !(repo.refs?.locals ?? []).some((b) => b.name === name),
  );

  /**
   * Nine rows under the words of their group, or eight and the row that makes one: the list ends at a
   * row's foot and keeps about its height while a name is typed.
   */
  let listPx = $derived(PickList.listPx(fresh ? { rows: 8, labels: 1, adds: 1 } : { rows: 9, labels: 1 }));

  function done(run: () => void) {
    // Before it closes: closing ends what opened it, and the props it gave.
    run();
    open = false;
  }

  /** While it is typed, a space of a new branch's name is a dash. */
  function onbeforeinput(event: InputEvent & { currentTarget: HTMLInputElement }) {
    if (mode !== 'switch' || event.data === null || !/\s/u.test(event.data)) return;
    event.preventDefault();
    event.currentTarget.setRangeText(
      dashed(event.data),
      event.currentTarget.selectionStart ?? typed.length,
      event.currentTarget.selectionEnd ?? typed.length,
      'end',
    );
    typed = event.currentTarget.value;
  }
</script>

<Popover.Root bind:open>
  <Popover.Content
    width={340}
    {anchor}
    {offset}
    {alignOffset}
    label={title ?? t('git.branch')}
    data-git-branches
  >
    {#if title}<Popover.Head {title} />{/if}
    <PickList.Root bind:value={typed} label={title ?? t('git.branch')}>
      <PickList.Field
        placeholder={mode === 'switch' ? t('git.pick.field') : t('git.pick.fieldOnly')}
        maxlength={255}
        {onbeforeinput}
      />
      <PickList.List max={listPx}>
        {#if repo.refs === null && repo.refsError}
          <PickList.Failed text={repo.refsError.message} onretry={() => void repo.needRefs()} />
        {:else if repo.refs === null}
          <PickList.Loading />
        {/if}
        {#if locals.length > 0}
          <PickList.Group label={t('git.local')}>
            {#each locals as b (b.name)}
              <PickList.Item
                value="local {b.name}"
                label={b.name}
                icon={b.current ? Check : Branch}
                onselect={() => done(() => onpick(b))}
              >
                {#snippet right()}
                  <Laptop size={14} />
                  {#if b.worktree}<FolderGit2 size={14} />{/if}
                  {#if even(b)}<Cloud size={14} />{/if}
                  {#if b.ahead}<SyncCount way="push" n={b.ahead} />{/if}
                  {#if b.behind}<SyncCount way="pull" n={b.behind} />{/if}
                {/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/if}
        {#if remotes.length > 0}
          <PickList.Group label={t('git.remote')}>
            {#each remotes as b (b.full)}
              <PickList.Item
                value="remote {b.full}"
                label={b.name}
                detail={several ? b.remote : undefined}
                icon={Cloud}
                onselect={() => done(() => onremote?.(b.remote, b.name))}
              />
            {/each}
          </PickList.Group>
        {/if}
        {#if cut}
          <div class="h-px" aria-hidden="true" data-git-branches-more {@attach nearEnd(count)}></div>
        {/if}
        <PickList.Empty />
        {#snippet adds()}
          {#if fresh}
            <PickList.Add
              label={t('git.pick.create', { name })}
              onselect={() => done(() => oncreate?.(name))}
            />
          {/if}
        {/snippet}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
