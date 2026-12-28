<script lang="ts">
  import { game } from './game.svelte'
  import { sound } from './sound.svelte'

  /** Hráč pustí pesničku znova na všetkých zariadeniach, reproduktor iba na sebe. */
  let { player }: { player: boolean } = $props()

  const label = $derived(
    {
      idle: 'Hudba hrá na tomto zariadení.',
      loading: 'Načítavam pesničku…',
      playing: 'Hrá pesnička.',
      blocked: 'Prehliadač čaká, kým hudbu povolíš.',
      failed: 'Pesničku sa nepodarilo načítať.',
    }[sound.status],
  )
</script>

<div class="bar">
  {#if sound.enabled}
    <p role="status">{label}</p>
    {#if sound.status === 'blocked'}
      <button class="primary" onclick={sound.play}>Pustiť hudbu</button>
    {:else if sound.status === 'failed'}
      <button onclick={sound.play}>Skúsiť znova</button>
    {/if}
  {/if}
  <div class="buttons">
    {#if player}
      <button onclick={() => void game.replay().catch(() => {})}>Pustiť znova</button>
    {:else if sound.status !== 'blocked' && sound.status !== 'failed'}
      <button onclick={sound.play}>Pustiť znova</button>
    {/if}
    {#if player}
      <button onclick={() => sound.setEnabled(!sound.enabled)}>
        {sound.enabled ? 'Vypnúť zvuk tu' : 'Hrať zvuk aj tu'}
      </button>
    {/if}
  </div>
</div>

<style>
  .bar {
    display: grid;
    gap: 0.5rem;
  }
  .buttons {
    display: flex;
    gap: 0.75rem;
  }
  .buttons button {
    min-height: 2.75rem;
    padding: 0.4rem 0.75rem;
  }
</style>
