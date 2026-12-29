<script lang="ts">
  import { onDestroy } from 'svelte'
  import { game, type GameState } from '../lib/game.svelte'
  import Rings from '../lib/Rings.svelte'
  import { sound } from '../lib/sound.svelte'
  import SoundBar from '../lib/SoundBar.svelte'
  import Timeline from '../lib/Timeline.svelte'
  import Turn from './Turn.svelte'

  let { state: room }: { state: GameState } = $props()

  let error = $state('')

  const finished = $derived(room.status === 'finished')
  const active = $derived(room.players.find((p) => p.id === room.turn?.player))
  const host = $derived(room.players.find((p) => p.host)?.name)
  const best = $derived(Math.max(...room.players.map((p) => p.timeline.length)))
  const winners = $derived(room.players.filter((p) => p.timeline.length === best))
  const ranking = $derived(
    finished ? room.players.toSorted((a, b) => b.timeline.length - a.timeline.length) : room.players,
  )
  const heading = $derived.by(() => {
    if (finished) {
      if (winners.length > 1) return `Remíza: ${winners.map((p) => p.name).join(', ')}`
      return winners[0]?.id === room.me?.id ? 'Vyhrávaš!' : `Vyhráva ${winners[0]?.name}!`
    }
    return active?.id === room.me?.id ? 'Si na ťahu' : `Na ťahu je ${active?.name}`
  })

  $effect(() => {
    if (sound.enabled && room.turn) void sound.sync(room.turn.audio, room.turn.plays)
  })

  // Z hry sa dá odísť viacerými cestami: tlačidlom, návratom do čakárne alebo v inej karte.
  onDestroy(() => sound.stop())

  const myTurn = $derived(room.status === 'placing' && !!room.me && active?.id === room.me.id)
  $effect(() => {
    if (!myTurn) return
    // upozorní aj toho, kto má práve otvorenú inú kartu alebo mobil na stole
    document.title = 'Si na ťahu! – Letokruhy'
    navigator.vibrate?.(200)
    return () => (document.title = 'Letokruhy')
  })

  async function playAgain() {
    error = ''
    try {
      await game.playAgain()
    } catch (e) {
      error = (e as Error).message
    }
  }

  function leave() {
    if (room.me && !finished && !confirm('Naozaj chceš odísť? Svoje kartičky tým stratíš.')) return
    void game.leave()
  }
</script>

<div class="top">
  <h1>{heading}</h1>
  <SoundBar player={!!room.me} />
</div>

{#if room.turn}
  {#key `${room.round} ${room.turn.result ? 'result' : room.status}`}
    <Turn {room} />
  {/key}
{/if}

{#if finished}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if room.me?.host}
    <button class="primary" onclick={playAgain}>Hrať znova</button>
  {:else}
    <p>Novú hru môže spustiť {host}.</p>
  {/if}
{/if}

<section>
  <h2>{finished ? 'Poradie' : 'Osi hráčov'}</h2>
  <div class="players">
  {#each ranking as player (player.id)}
    <details class={[player.left && 'left']}>
      <summary>
        <Rings rings={player.timeline.length} seed={player.name} size={44} />
        <span class="name">
          {player.name}{player.id === room.me?.id ? ' (ty)' : ''}{player.left ? ' (odchod z hry)' : ''}
        </span>
        <span class="count" aria-label="kartičky: {player.timeline.length} z {room.target}">
          {player.timeline.length}/{room.target}
        </span>
        <span class="chips" aria-label="žetóny: {player.chips}">{player.chips}</span>
      </summary>
      <Timeline cards={player.timeline} />
    </details>
  {/each}
  </div>
  <p class="legend"><span class="chips"></span> žetóny na oponovanie</p>
</section>

<button class="quiet" onclick={leave}>Odísť z hry</button>

<style>
  h1 {
    overflow-wrap: anywhere;
  }
  .top,
  .players {
    display: grid;
    gap: 0.5rem;
  }
  .top {
    gap: 1.25rem;
  }
  @media (min-width: 60rem) {
    .top {
      grid-template-columns: 1fr 24rem;
      align-items: center;
    }
    .players {
      grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr));
      gap: 0.5rem 2.5rem;
      align-items: start;
    }
  }
  section {
    display: grid;
    gap: 0.5rem;
    padding-top: 1rem;
    border-top: 2px solid var(--spruce-light);
  }
  summary {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    font-weight: 600;
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  details[open] summary {
    margin-bottom: 0.5rem;
  }
  .left {
    opacity: 0.55;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .count {
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .chips {
    display: inline-grid;
    place-items: center;
    width: 1.875rem;
    height: 1.875rem;
    border-radius: 50%;
    background: var(--jay);
    color: var(--spruce);
    font-weight: 800;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--moss);
    font-size: 0.9375rem;
  }
</style>
