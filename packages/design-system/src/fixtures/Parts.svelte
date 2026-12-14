<script lang="ts">
  // Parts that answer keys and clicks (parts.dom.test.ts), each alone.
  import type { Gate } from '../base/gate.svelte';
  import Button from '../Button.svelte';
  import CardList from '../CardList.svelte';
  import CodeBlock from '../CodeBlock.svelte';
  import DiffRows from '../DiffRows.svelte';
  import ErrorState from '../ErrorState.svelte';
  import { Clock } from '../icons';
  import ItemRow from '../ItemRow.svelte';
  import NoticeCard from '../NoticeCard.svelte';
  import QuestionStrip from '../QuestionStrip.svelte';
  import RadioGroup from '../RadioGroup.svelte';
  import ResizeHandle from '../ResizeHandle.svelte';
  import Tabs from '../Tabs.svelte';
  import type { DiffLine } from '../types';

  type Props = {
    part:
      | 'tabs'
      | 'tabs-held'
      | 'resize'
      | 'resize-held'
      | 'fold'
      | 'options'
      | 'question'
      | 'notice'
      | 'diff'
      | 'error'
      | 'code';
    log: (what: string) => void;
    rows?: readonly DiffLine[];
    /** The file of the diff's rows. */
    path?: string;
    cap?: number;
    shown?: boolean;
  };

  let { part, log, rows = [], path, cap, shown = true }: Props = $props();

  let tab = $state<'loaded' | 'usage' | 'log'>('loaded');
  let width = $state(300);
  let answer = $state('one');
  let open = $state(true);
  let remember = $state(false);

  const TABS = [
    { value: 'loaded', label: 'Loaded' },
    { value: 'usage', label: 'Usage' },
    { value: 'log', label: 'Log', why: 'Nothing was logged' },
  ] as const;
</script>

{#if part === 'tabs'}
  <Tabs bind:value={tab} label="Context" items={TABS} controls="panel" />
  <div id="panel">{tab}</div>
{:else if part === 'tabs-held'}
  <Tabs value={tab} label="Context" items={TABS} onchange={(to) => log(to)} />
{:else if part === 'resize'}
  <ResizeHandle
    axis="x"
    bind:value={width}
    min={200}
    max={400}
    default={280}
    label="Side bar"
    onkeydown={(e: KeyboardEvent) => {
      if (e.key === 'F2') log('own F2');
    }}
    onend={(to) => log(`end ${to}`)}
  />
{:else if part === 'resize-held'}
  <ResizeHandle
    axis="y"
    value={width}
    min={200}
    max={400}
    default={280}
    reverse
    label="Terminal"
    onchange={(to) => log(`change ${to}`)}
    onend={(to) => log(`end ${to}`)}
  />
{:else if part === 'fold'}
  <CardList label="Instructions" fold bind:open><p id="inside">CLAUDE.md</p></CardList>
  <CardList label="Held" fold open onfold={(to) => log(`fold ${to}`)}><p id="held">x</p></CardList>
{:else if part === 'options'}
  <RadioGroup bind:value={answer} label="Auth method">
    <CardList>
      <ItemRow option="one" title="Device code" detail="Works on every machine" />
      <ItemRow option="two" title="Browser" />
      <ItemRow option="three" title="Token" why="Set by your organization" />
    </CardList>
  </RadioGroup>
{:else if part === 'question'}
  <button id="elsewhere" type="button">elsewhere</button>
  {#if shown}
    <QuestionStrip icon={Clock} settleMs={120} bind:remember>
      example.org asks for the camera
      {#snippet actions(gate: Gate)}
        <Button size="strip" onclick={() => log('no')}>Block</Button>
        <Button
          size="strip"
          disabled={!gate.armed}
          onclick={(e: MouseEvent) => gate.takes(e) && log(remember ? 'yes, always' : 'yes')}
        >
          Allow
        </Button>
      {/snippet}
    </QuestionStrip>
  {/if}
{:else if part === 'notice'}
  {#if shown}
    <NoticeCard
      icon={Clock}
      action={{ label: 'Undo', onclick: () => log('undo') }}
      onclose={() => log('close')}
    >
      Archived
    </NoticeCard>
  {/if}
{:else if part === 'diff'}
  <DiffRows {rows} {path} label="session.rs" {cap} style="color: red" onunfold={(i) => log(`unfold ${i}`)} />
{:else if part === 'error'}
  <ErrorState
    title="Broken"
    text="Why"
    details="E_RAW 17"
    actions={[{ label: 'Try again', onclick: () => log('again') }]}
  />
{:else}
  <CodeBlock code="let x = 1;" language="rust" />
{/if}
