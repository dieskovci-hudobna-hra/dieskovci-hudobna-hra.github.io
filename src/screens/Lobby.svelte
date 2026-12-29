<script lang="ts">
  import { renderSVG } from 'uqr'
  import { game, type GameState } from '../lib/game.svelte'
  import Rings from '../lib/Rings.svelte'
  import { sound } from '../lib/sound.svelte'

  let { state: room }: { state: GameState } = $props()

  let error = $state('')
  let busy = $state(false)

  const link = $derived(`${location.origin}${location.pathname}#${room.code}`)
  const qr = $derived(renderSVG(link, { border: 2, blackColor: '#12312b', whiteColor: '#e6efe4' }))
  const host = $derived(room.players.find((p) => p.host)?.name)

  async function start() {
    sound.unlock()
    busy = true
    error = ''
    try {
      await game.start()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
</script>

<section class="invite">
  <div class="qr" role="img" aria-label="QR kód na pripojenie do hry">{@html qr}</div>
  <h1 class="code">{room.code}</h1>
</section>

<h2>Hráči ({room.players.length})</h2>
<ul>
  {#each room.players as player (player.id)}
    <li>
      <Rings rings={3} seed={player.name} />
      <span>{player.name}{player.id === room.me?.id ? ' (ty)' : ''}</span>
    </li>
  {/each}
</ul>

{#if room.me}
  <label class="sound">
    <input type="checkbox" checked={sound.enabled} onchange={(e) => sound.setEnabled(e.currentTarget.checked)} />
    Hudba na tomto zariadení
  </label>
{/if}

{#if error}<p class="error" role="alert">{error}</p>{/if}

{#if room.me?.host}
  <button class="primary" disabled={busy} onclick={start}>Začať hru</button>
{:else}
  <p role="status">{room.me ? '' : 'Reproduktor. '}Hru spustí {host}.</p>
{/if}
<button class="quiet" onclick={() => void game.leave()}>Odísť z hry</button>

<style>
  .invite {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.25rem;
  }
  .qr {
    width: 11rem;
    border-radius: 0.75rem;
    overflow: hidden;
  }
  .qr :global(svg) {
    display: block;
  }
  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 1.25rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .sound {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.75rem;
  }
  .sound input {
    width: 1.5rem;
    min-height: 1.5rem;
    accent-color: var(--resin);
  }
</style>
