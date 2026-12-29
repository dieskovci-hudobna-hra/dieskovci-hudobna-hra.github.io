<script lang="ts">
  import { onDestroy } from 'svelte'
  import { prefersReducedMotion } from 'svelte/motion'
  import Announcement from '../lib/Announcement.svelte'
  import { game, type GameState } from '../lib/game.svelte'
  import Rings from '../lib/Rings.svelte'
  import { sound } from '../lib/sound.svelte'
  import SoundBar from '../lib/SoundBar.svelte'
  import Timeline from '../lib/Timeline.svelte'
  import Turn from './Turn.svelte'

  let { state: room }: { state: GameState } = $props()

  let error = $state('')

  const finished = $derived(room.status === 'finished')
  const chips = $derived(room.players.find((p) => p.id === room.me?.id)?.chips ?? 0)
  const tokens = (n: number) => `${n} ${n === 1 ? 'žetón' : n > 1 && n < 5 ? 'žetóny' : 'žetónov'}`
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
    document.title = 'Si na ťahu! – Hudobná hra'
    navigator.vibrate?.(200)
    return () => (document.title = 'Hudobná hra')
  })

  /** Číslo alebo žetón, ktorý sa práve zmenil, krátko poskočí. Pri otvorení stránky sa neprehrá. */
  function pop(_node: Element, { size = 1.5 }: { size?: number } = {}) {
    const still = prefersReducedMotion.current
    return {
      duration: 450,
      css: (t: number) => {
        const scale = size > 1 ? 1 + (size - 1) * Math.sin(Math.PI * t) * (1 - t * 0.4) : size + (1 - size) * t
        return `opacity: ${Math.min(1, 0.3 + t * 1.4)};${still ? '' : ` transform: scale(${scale})`}`
      },
    }
  }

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
  <div class="head">
    {#key heading}<h1 aria-live="polite">{heading}</h1>{/key}
    {#if room.me}
      <p class="mine" aria-label="tvoje žetóny: {chips}">
        {#each Array.from({ length: Math.min(chips, 6) }) as _, i (i)}
          <span class="token" transition:pop={{ size: 0 }}></span>
        {/each}
        {#key chips}<span class="number" in:pop>{tokens(chips)}</span>{/key}
      </p>
    {/if}
  </div>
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
    <p>Novú hru spustí {host}.</p>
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
        {#key player.timeline.length}
          <span class="count" aria-label="kartičky: {player.timeline.length} z {room.target}" in:pop>
            {player.timeline.length}/{room.target}
          </span>
        {/key}
        {#key player.chips}
          <span class="chips" aria-label="žetóny: {player.chips}" in:pop>{player.chips}</span>
        {/key}
      </summary>
      <Timeline cards={player.timeline} />
    </details>
  {/each}
  </div>
</section>

<button class="quiet" onclick={leave}>Odísť z hry</button>

<Announcement {room} winner={heading} />

<style>
  h1 {
    font-size: clamp(2.125rem, 6vw, 2.75rem);
    overflow-wrap: anywhere;
    animation: arrive 0.45s ease-out backwards;
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateX(-1rem);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    h1 {
      animation-name: fade-in;
    }
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .mine {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 1.5rem;
    font-weight: 700;
    color: var(--jay);
  }
  .token {
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: var(--jay);
    box-shadow: inset 0 0 0 0.1875rem var(--jay), inset 0 0 0 0.3125rem var(--spruce);
  }
  .number {
    display: inline-block;
    transform-origin: left;
  }
  .token + .number {
    margin-left: 0.25rem;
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
    .head {
      justify-content: start;
      gap: 1.5rem;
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
</style>
