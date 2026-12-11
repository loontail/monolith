<script module lang="ts">
  // The body of a commit's message (CommitBody): text only, its addresses as links, six lines until
  // More; lines git wrapped joined again, lists that hang, code as a well; Git's comment lines at its
  // end, a merge's "# Conflicts:" block as the files it names. As Commit details has it, 360 wide.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitBody from '$lib/components/git/CommitBody.svelte';

  const WRAPPED = [
    'The PTY refused sizes past its limits and the terminal kept the old one. Clamp',
    'the size before it is sent, and say so in the status line when it was clamped.',
    '',
    'Seen with a 4K monitor at 100 %: see https://example.com/issues/412 for the',
    'pictures.',
  ].join('\n');
  const LONG = [
    'Read on the async pool',
    '',
    'What changed:',
    '- the reads of the history go through the pool, not a thread of their own',
    '- a read that is cancelled frees its slot at once',
    '- the slow path logs how long it waited',
    '',
    '1. measure',
    '2. change',
    '3. measure again',
    '',
    '    let pool = Pool::new(4);',
    '    pool.read(path).await?;',
    '',
    'Refs: #398, #401',
  ].join('\n');
  const CONFLICTS = [
    '# Conflicts:',
    '#\tcrates/runtime/src/session.rs',
    '#\tREADME.md',
    '#\tdocs/adr/0030.md',
  ].join('\n');

  const { Story } = defineMeta({
    title: 'App/Git/CommitBody',
    component: CommitBody,
    render: template,
    args: { text: WRAPPED, comments: '' },
    argTypes: { text: { control: 'text' }, comments: { control: 'text' } },
  });
</script>

{#snippet template(args: { text: string; comments?: string })}
  <div class="w-[360px]"><CommitBody text={args.text} comments={args.comments} /></div>
{/snippet}

<Story name="Lines git wrapped, a link" />
<Story name="Longer than six lines" args={{ text: LONG }} />
<Story name="A merge's conflicts" args={{ text: "Merge branch 'task/git-hunks'", comments: CONFLICTS }} />
<Story name="Only the conflicts" args={{ text: '', comments: CONFLICTS }} />
<Story
  name="A word too long for its line"
  args={{ text: 'crates/runtime/src/a/path/that/goes/on/and/on/without/a/space/session_resize_clamp.rs' }}
/>
