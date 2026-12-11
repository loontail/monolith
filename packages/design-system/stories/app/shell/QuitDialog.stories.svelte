<script module lang="ts">
  // "Quit Monolith?" (the app's QuitDialog): what a quit would lose, the chats with why each would lose
  // work (QuitReason) and the files no save holds; before a restart into the app's update, "Restart
  // to update?". It opens when the core asks, here as the mocks' core asks (dev/mocks/lifetime.ts).
  // The reasons alone too.
  import { defineMeta } from '@storybook/svelte-vite';
  import { userEvent } from 'storybook/test';
  import QuitDialog from '$lib/components/QuitDialog.svelte';
  import QuitReason from '$lib/components/QuitReason.svelte';
  import type { QuitReason as Reason } from '$lib/quit/model';
  import { asInWindow, devHooks, find, wait, type QuitChat } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/QuitDialog',
    component: QuitDialog,
    parameters: { frame: 'bare', mocks: 'demo,act,run,attach:mr1,open:m1' },
  });

  const of = (sessionId: string, title: string, ...busy: string[]): QuitChat => ({ sessionId, title, busy });
  const CHATS = [
    of('m1', 'Map the session runtime', 'turn'),
    of('mr1', 'Keep the dev server up', 'background', 'schedule'),
    of('m2', '', 'card'),
    of('mx', 'Nightly audit', 'schedule'),
  ];
  const MANY = Array.from({ length: 14 }, (_, i) =>
    of(`many${i}`, `A chat with a long title that says what it does, number ${i + 1}`, 'turn'),
  );

  /** The core asks what a quit would lose (with `update`, before a restart into that version). */
  const asked = (chats: QuitChat[], update?: string) =>
    asInWindow(async () => {
      devHooks().__monolithDevLifetime?.quit(chats, update);
      await wait(200);
    });

  const NOW = Date.UTC(2026, 11, 11, 18, 30);
  const REASONS: Reason[] = [
    { kind: 'needsYou' },
    { kind: 'works' },
    { kind: 'task', title: 'pnpm dev --port 5173', more: 0 },
    { kind: 'task', title: 'cargo watch -x test', more: 2 },
    { kind: 'task', title: `rm -rf build${String.fromCharCode(0x202e)}/gpj.exe`, more: 0 },
    { kind: 'background' },
    { kind: 'watcher' },
    { kind: 'schedule', at: null },
    { kind: 'schedule', at: NOW + 3_600_000 },
  ];
</script>

{#snippet dialog()}
  <div class="h-screen"><QuitDialog /></div>
{/snippet}

<Story name="Chats would lose work" parameters={{ setup: asked(CHATS) }} template={dialog} />

<Story name="Restart to update" parameters={{ setup: asked(CHATS, '0.2.0') }} template={dialog} />

<Story name="Many chats" parameters={{ setup: asked(MANY) }} template={dialog} />

<Story
  name="Stopping"
  parameters={{ setup: asked(CHATS) }}
  play={async () => userEvent.click(await find('[data-quit-confirm]'))}
  template={dialog}
/>

<Story name="The reasons" parameters={{ frame: 'island', mocks: 'ref', start: false }}>
  {#snippet template()}
    <ul class="grid gap-2 text-label">
      {#each REASONS as why, i (i)}
        <li class="flex gap-3">
          <span class="w-24 text-faint">{why.kind}</span><span><QuitReason {why} /></span>
        </li>
      {/each}
    </ul>
  {/snippet}
</Story>
