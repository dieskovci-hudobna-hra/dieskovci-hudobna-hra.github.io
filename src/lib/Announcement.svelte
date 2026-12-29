<script lang="ts">
  // Krátke ohlásenie cez celú obrazovku, aby zmenu hráča alebo fázy nikto neprehliadol.
  import { onDestroy } from 'svelte'
  import type { GameState } from './game.svelte'
  import Rings from './Rings.svelte'

  let { room, winner }: {
    room: GameState
    /** nadpis na konci hry */
    winner: string
  } = $props()

  const SHOW_MS = 1700
  /** najprv nech sa odkryje pesnička, až potom víťaz */
  const WINNER_DELAY_MS = 1800

  let notice = $state.raw<{ id: number; text: string; seed: string; rings: number } | null>(null)
  let id = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: { round: number; status: GameState['status']; player: string | undefined } | null = null

  onDestroy(() => clearTimeout(timer))

  /** Nové ohlásenie vždy nahradí predošlé, nikdy sa neukladajú do radu. */
  function announce(text: string, seed: string, rings: number, delay = 0) {
    clearTimeout(timer)
    notice = null
    timer = setTimeout(() => {
      notice = { id: ++id, text, seed, rings }
      timer = setTimeout(() => (notice = null), SHOW_MS)
    }, delay)
  }

  $effect(() => {
    const { round, status, turn } = room
    const before = last
    last = { round, status, player: turn?.player }
    const active = room.players.find((p) => p.id === turn?.player)
    if (!turn || !active) return
    const mine = active.id === room.me?.id
    const name = mine ? 'Si na ťahu' : `Na ťahu je ${active.name}`

    if (!before) {
      // Po obnovení stránky uprostred ťahu sa nič nezmenilo, ohlási sa iba ťah, ktorý sa práve začal.
      const justStarted = status === 'placing' && turn.endsIn != null && (turn.phaseMs ?? 0) - turn.endsIn < 2500
      if (justStarted) announce(name, active.name, active.timeline.length)
      return
    }
    if (status === 'placing' && round !== before.round) {
      const swapped = before.status === 'placing' && before.player === active.id && round === before.round + 1
      announce(swapped ? 'Iná pesnička' : name, active.name, active.timeline.length)
    } else if (status === 'challenging' && before.status !== 'challenging' && !mine) {
      announce(`${active.name} má tip`, active.name, active.timeline.length)
    } else if (status === 'finished' && before.status !== 'finished') {
      const best = room.players.toSorted((a, b) => b.timeline.length - a.timeline.length)[0]!
      announce(winner, best.name, best.timeline.length, WINNER_DELAY_MS)
    }
  })
</script>

{#if notice}
  {#key notice.id}
    <div class="announcement" style:--show="{SHOW_MS}ms" aria-hidden="true">
      <div class="rings"><Rings rings={notice.rings} seed={notice.seed} size={168} /></div>
      <p>{notice.text}</p>
    </div>
  {/key}
{/if}

<style>
  .announcement {
    position: fixed;
    z-index: 20;
    inset: 0;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 1.5rem;
    padding: 1.5rem;
    background: color-mix(in srgb, var(--spruce) 95%, transparent);
    text-align: center;
    pointer-events: none; /* pod ním sa dá normálne ťukať */
    animation: veil var(--show) both;
  }
  p {
    max-width: 100%;
    font-size: clamp(2.5rem, 11vw, 5rem);
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
    animation: rise 0.45s 0.08s cubic-bezier(0.2, 0.9, 0.3, 1.2) backwards;
  }
  .rings {
    animation: grow 0.6s cubic-bezier(0.2, 0.9, 0.3, 1.2) backwards;
  }
  @keyframes veil {
    0%,
    100% {
      opacity: 0;
    }
    14%,
    76% {
      opacity: 1;
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(1.5rem);
    }
  }
  @keyframes grow {
    from {
      transform: scale(0.35) rotate(-50deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    p,
    .rings {
      animation: none;
    }
  }
</style>
