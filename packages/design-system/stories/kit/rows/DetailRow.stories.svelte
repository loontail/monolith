<script module lang="ts">
  // DetailRow: the unfolded part of the row above it, on its own ground, with no line between them.
  // Shown under a row that unfolds, with a few lines, with blocks of its own, and with long words.
  import { defineMeta } from '@storybook/svelte-vite';
  import DetailRow from '../../../src/DetailRow.svelte';
  import ItemRow from '../../../src/ItemRow.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/DetailRow',
    component: DetailRow,
  });
</script>

<!-- Under the row it unfolds, between two others. -->
<Story name="Under its row" asChild>
  <Card>
    <ItemRow mark="done" title="cargo build" value="12s" chevron="right" onclick={keep} />
    <ItemRow mark="failed" title="cargo test" value="41s" chevron="down" selected onclick={keep} />
    <DetailRow>
      <p class="text-muted">2 tests failed in crates/runtime.</p>
      <p class="mono text-error">session::tests::opens_twice</p>
    </DetailRow>
    <ItemRow mark="done" title="cargo fmt" value="1s" chevron="right" onclick={keep} />
  </Card>
</Story>

<!-- Its content: one line, a block of its own, long words that wrap. -->
<Story name="Content" asChild>
  <Rows>
    <Row name="one line">
      <Card>
        <ItemRow title="Rule" detail="Allow Bash(git status)" />
        <DetailRow>Added by you on 2026-12-01.</DetailRow>
      </Card>
    </Row>
    <Row name="blocks">
      <Card>
        <ItemRow title="Request" value="200" />
        <DetailRow>
          <div class="grid gap-1">
            <span class="text-muted">Headers</span>
            <span class="mono">content-type: application/json</span>
          </div>
          <div class="grid gap-1">
            <span class="text-muted">Body</span>
            <span class="mono">{'{ "ok": true }'}</span>
          </div>
        </DetailRow>
      </Card>
    </Row>
    <Row name="long, 260 px">
      <Card width={260}>
        <ItemRow title="Error" />
        <DetailRow>
          <span class="mono wrap-anywhere">
            C:\Users\&lt;user&gt;\code\projects\atlas\crates\runtime\src\session.rs:42:13 could not be read
          </span>
        </DetailRow>
      </Card>
    </Row>
  </Rows>
</Story>
