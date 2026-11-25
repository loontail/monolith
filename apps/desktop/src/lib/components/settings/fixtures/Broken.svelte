<script lang="ts" module>
  /** Whether the page throws when it is shown (a test turns it off). */
  export const broken = { on: true };
</script>

<script lang="ts">
  if (broken.on) throw new Error('no such thing');
</script>

<p>Shown</p>
