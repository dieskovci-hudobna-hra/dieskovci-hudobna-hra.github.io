<script lang="ts">
  // Jedna fáza ťahu. Playing ju pri každej zmene fázy vytvorí nanovo,
  // takže výber miesta ani rozpísaný tip neprejdú do ďalšej.
  import { onMount } from 'svelte'
  import { prefersReducedMotion } from 'svelte/motion'
  import Countdown from '../lib/Countdown.svelte'
  import { game, type GameState } from '../lib/game.svelte'
  import Rings from '../lib/Rings.svelte'
  import Timeline, { type Mark } from '../lib/Timeline.svelte'

  let { room }: { room: GameState } = $props()

  let selected = $state<number | null>(null)
  let artist = $state('')
  let title = $state('')
  let error = $state('')
  let busy = $state(false)

  const turn = $derived(room.turn!)
  const active = $derived(room.players.find((p) => p.id === turn.player)!)
  const me = $derived(room.players.find((p) => p.id === room.me?.id))
  const mine = $derived(me?.id === active.id)
  const result = $derived(turn.result)
  const waiting = $derived(room.players.filter((p) => p.id !== me?.id && turn.waiting?.includes(p.id)))
  const winner = $derived(room.players.find((p) => p.id === result?.winner))
  // „Nenačítala sa“: hlásenie platí, až keď ho potvrdí každý, kto je v hre
  const reported = $derived(turn.reported ?? [])
  const reporters = $derived(room.players.filter((p) => !p.left && reported.includes(p.id)))
  const missing = $derived(room.players.filter((p) => !p.left && !reported.includes(p.id)))
  const names = (players: typeof room.players) => players.map((p) => p.name).join(', ')
  const canChallenge = $derived(
    room.status === 'challenging' && !!me && !mine && me.chips > 0 && !room.me?.responded,
  )

  // Po odhalení ukazujeme os tak, ako vyzerala pri tipovaní.
  const cards = $derived(active.timeline.filter((c) => c.round < room.round))
  const low = $derived(result ? cards.filter((c) => c.year < result.year).length : 0)
  const high = $derived(result ? cards.filter((c) => c.year <= result.year).length : 0)
  const fits = (position: number) => (result ? position >= low && position <= high : null)
  const name = (id: string) => room.players.find((p) => p.id === id)?.name ?? ''

  const marks = $derived.by(() => {
    const list: Mark[] = turn.challenges.map((c) => ({
      position: c.position, label: name(c.player), chip: true, correct: fits(c.position),
    }))
    if (turn.position !== null) {
      list.unshift({ position: turn.position, label: active.name, chip: false, correct: fits(turn.position) })
    }
    return list
  })
  const answered = $derived(!!result && !!(result.artistGuess || result.titleGuess))
  const songAt = $derived(marks.find((m) => m.correct)?.position ?? low)

  // Hra nevie, či hrá muž alebo žena, preto sú vety bez minulého času (nie „uhádol“).
  const verdict = $derived.by(() => {
    if (!result) return ''
    if (turn.position === null) return 'Ťah sme preskočili.'
    if (!result.winner) return mine ? 'Vedľa!' : `${active.name} je vedľa.`
    return result.winner === me?.id ? 'Kartička je tvoja!' : `Kartičku berie ${name(result.winner)}.`
  })
  const praise = $derived.by(() => {
    if (!result?.named) return ''
    return `${result.approvedBy ? 'Uznané, ' : ''}${mine ? '' : `${active.name} `}+1 žetón`
  })

  // Kto čaká, vidí naživo, čo hráč na ťahu robí. Čo píše, sa neposiela.
  const activity = $derived(game.activity?.round === room.round ? game.activity : null)
  const watchedAt = $derived.by(() => {
    const at = activity?.position ?? null
    return at !== null && at >= 0 && at <= cards.length ? at : null
  })
  const doing = $derived(activity?.typing ? 'Píše odpoveď' : watchedAt !== null ? 'Vyberá miesto' : 'Počúva')

  let typing = $state(false)
  let pause: ReturnType<typeof setTimeout> | undefined
  function writes() {
    typing = true
    clearTimeout(pause)
    pause = setTimeout(() => (typing = false), 1500)
  }
  $effect(() => {
    if (mine && room.status === 'placing') game.share(selected, typing)
  })

  /** Líšiť sa môžu iba veľkosťou písmen. */
  const sameSpelling = (a: string, b: string) => a.trim().toLocaleLowerCase('sk') === b.trim().toLocaleLowerCase('sk')

  let titleInput = $state<HTMLInputElement>()
  let confirmButton = $state<HTMLButtonElement>()

  // Nová fáza začína hore, tlačidlo z predošlej bolo až pod osou.
  onMount(() => window.scrollTo({ top: 0, behavior: prefersReducedMotion.current ? 'auto' : 'smooth' }))

  // Keď čas vyprší, vybraté miesto sa odošle samo. Bez výberu ťah uzavrie databáza.
  let sent = false
  $effect(() => {
    if (!mine || room.status !== 'placing' || turn.endsIn == null) return
    const timer = setTimeout(() => {
      if (sent || busy || selected === null) return
      sent = true
      submit()
    }, Math.max(0, game.deadline - performance.now()) + 50)
    return () => clearTimeout(timer)
  })

  /** Enter v políčku nesmie omylom potvrdiť polohu, iba prejde ďalej. */
  function enterMovesTo(target: () => HTMLElement | undefined) {
    return (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      target()?.focus()
    }
  }

  async function run(action: () => Promise<void>) {
    busy = true
    error = ''
    try {
      await action()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }

  function swap() {
    if (window.confirm('Naozaj chceš dať žetón za inú pesničku?')) void run(game.swap)
  }

  function confirm(event: SubmitEvent) {
    event.preventDefault()
    submit()
  }

  function submit() {
    const position = selected
    if (position !== null) void run(() => game.place(position, artist, title))
  }
</script>

{#snippet answer(label: string, guess: string, truth: string, ok: boolean)}
  <dt>{label}</dt>
  <dd class={[ok && 'ok']}>
    {guess || '(nič)'} <span>{ok ? '✓' : '✕'}</span>
    {#if !sameSpelling(guess, truth)}<small>správne {truth}</small>{/if}
  </dd>
{/snippet}

{#snippet activityOf(players: typeof room.players, text: string)}
  <p class="busy">
    {#each players as player (player.id)}<Rings rings={player.timeline.length} seed={player.name} size={36} busy />{/each}
    {#key text}<span>{text}</span>{/key}
  </p>
{/snippet}

{#snippet options()}
  {#if me}
    <div class="options">
      {#if mine}
        <button type="button" disabled={busy || me.chips < 1} onclick={swap}>Preskočiť za žetón</button>
      {/if}
      {#if !reported.includes(me.id)}
        <button type="button" disabled={busy} onclick={() => run(game.report)}>
          {reporters.length ? 'Nenačítala sa ani mne' : 'Nenačítala sa'}
        </button>
      {/if}
    </div>
  {/if}
  {#if reporters.length}
    <p class="report" role="status">
      {#if me && reported.includes(me.id)}
        Čaká sa na: {names(missing)}
      {:else}
        Nenačítala sa: {names(reporters)}
      {/if}
    </p>
  {/if}
{/snippet}

{#snippet countdown(label: string, tone: 'resin' | 'jay' | 'moss')}
  {#if turn.endsIn != null}
    <Countdown deadline={game.deadline} total={turn.phaseMs ?? turn.endsIn} {label} {tone} urgent={room.status === 'placing'} />
  {/if}
{/snippet}

<div class="phase">
  {#if result}
    {#if room.status === 'revealed'}{@render countdown('Čas do ďalšieho ťahu', 'moss')}{/if}
    <div class="outcome">
      <div class="reveal">
        <p class="year">{result.year}</p>
        <p class="title">{result.title}</p>
        <p>{result.artist}</p>
      </div>
      <div class="verdict">
        <p class="won" role="status">
          {#if winner}<Rings rings={winner.timeline.length} seed={winner.name} size={56} grow />{/if}
          <strong>{verdict}</strong>
        </p>
        {#if answered}
          <dl>
            {@render answer('Interpret', result.artistGuess, result.artist, result.artistOk)}
            {@render answer('Názov', result.titleGuess, result.title, result.titleOk)}
          </dl>
          {#if praise}
            <p role="status">{praise}</p>
          {:else if room.status === 'revealed' && me && !mine}
            <button disabled={busy} onclick={() => run(game.approve)}>Uznať a dať žetón</button>
          {/if}
        {/if}
      </div>
    </div>
    <Timeline {cards} {marks} song={result} {songAt} follow={room.status === 'revealed'} />
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if mine && room.status === 'revealed'}
      <div class="actions">
        <button class="primary" disabled={busy} onclick={() => run(game.next)}>Ďalšia pesnička</button>
      </div>
    {/if}
  {:else if room.status === 'placing'}
    {@render countdown('Čas na hádanie', 'resin')}
    {#if mine}
      <form onsubmit={confirm}>
        {@render options()}
        <Timeline {cards} choice="kartička" bind:selected />
        <div class="guess">
          <label>Interpret <input autocomplete="off" maxlength="80" bind:value={artist} oninput={writes} onkeydown={enterMovesTo(() => titleInput)} /></label>
          <label>Názov <input autocomplete="off" maxlength="80" bind:value={title} bind:this={titleInput} oninput={writes} onkeydown={enterMovesTo(() => confirmButton)} /></label>
        </div>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <div class="actions">
          <button class="primary" bind:this={confirmButton} disabled={busy || selected === null}>
            Potvrdiť
          </button>
        </div>
      </form>
    {:else}
      <div class="watch">
        {@render activityOf([active], doing)}
        {@render options()}
      </div>
      <Timeline {cards} live={{ position: watchedAt, label: active.name }} />
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if room.me?.host}
        <button class="quiet" disabled={busy} onclick={() => run(game.skip)}>Preskočiť tento ťah</button>
      {/if}
    {/if}
  {:else}
    {@render countdown('Čas na oponovanie', 'jay')}
    {#if waiting.length}
      {@render activityOf(waiting, `${names(waiting)} ${waiting.length > 1 ? 'rozmýšľajú' : 'rozmýšľa'}`)}
    {/if}
    <Timeline {cards} {marks} choice={canChallenge ? 'žetón' : null} bind:selected follow />
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if canChallenge}
      <div class="actions">
        <button
          class="primary"
          disabled={busy || selected === null || marks.some((m) => m.position === selected)}
          onclick={() => run(() => game.challenge(selected))}
        >
          Položiť žetón
        </button>
        <button disabled={busy} onclick={() => run(() => game.challenge(null))}>Neoponujem</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .phase {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.25rem;
    /* iba priehľadnosť: posun by pokazil ťahanie kartičky, ktorá má pevnú polohu */
    animation: fade-in 0.4s ease-out;
  }
  /* pesnička sa odkryje ako otočená kartička, výsledok príde až po nej */
  .reveal {
    animation: uncover 0.65s 0.15s cubic-bezier(0.2, 0.8, 0.3, 1.15) backwards;
  }
  .reveal p:not(.year) {
    animation: fade-in 0.4s 0.6s backwards;
  }
  .verdict {
    animation: settle 0.45s 1s ease-out backwards;
  }
  @keyframes uncover {
    from {
      opacity: 0;
      transform: perspective(50rem) rotateX(-90deg);
    }
    30% {
      opacity: 1;
    }
  }
  @keyframes settle {
    from {
      opacity: 0;
      transform: translateY(0.75rem);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .reveal,
    .verdict {
      animation-name: fade-in;
    }
  }
  .reveal {
    padding: 1rem 1.25rem 1.25rem;
    border-radius: 1rem;
    background: var(--lichen);
    color: var(--spruce);
    overflow-wrap: anywhere;
  }
  .year {
    font-size: 4.5rem;
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.03em;
  }
  .verdict {
    display: grid;
    align-content: center;
    gap: 0.75rem;
  }
  .verdict strong {
    font-size: 1.25rem;
    line-height: 1.3;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.75rem;
    margin: 0;
  }
  dt {
    color: var(--moss);
  }
  dd {
    margin: 0;
    font-weight: 700;
    color: var(--berry);
    overflow-wrap: anywhere;
  }
  dd.ok {
    color: var(--lichen);
  }
  dd small {
    display: block;
    color: var(--lichen);
    font-size: 0.9375rem;
    font-weight: 400;
  }
  dd.ok span {
    color: var(--leaf);
  }
  .title {
    margin-top: 0.5rem;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .watch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .busy,
  .won {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .busy {
    font-weight: 700;
  }
  .busy span {
    animation: fade-in 0.3s;
  }
  .won {
    flex-wrap: nowrap;
    gap: 0.75rem;
  }
  .options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .options button {
    width: auto;
    min-height: 2.75rem;
    padding: 0.25rem 0.875rem;
    border: 0;
    background: color-mix(in srgb, var(--moss) 9%, transparent);
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .options button:hover:enabled {
    background: var(--spruce-light);
  }
  .report {
    color: var(--resin);
  }
  .guess {
    display: grid;
    gap: 0.75rem;
  }
  .actions {
    position: sticky;
    bottom: 0;
    display: flex;
    gap: 0.75rem;
    margin: 0 -1.25rem;
    padding: 0.75rem 1.25rem max(0.75rem, env(safe-area-inset-bottom));
    background: var(--spruce);
  }
  .actions button:not(.primary) {
    background: var(--spruce);
  }
  .outcome {
    display: grid;
    gap: 1.25rem;
  }

  @media (min-width: 60rem) {
    .outcome {
      grid-template-columns: minmax(20rem, 2fr) 3fr;
      gap: 2rem;
    }
    .verdict button {
      justify-self: start;
      width: auto;
    }
    .guess {
      grid-template-columns: 1fr 1fr;
      width: min(100%, 48rem);
      margin: 0 auto;
    }
    .actions {
      justify-content: center;
    }
    .actions button {
      max-width: 24rem;
    }
  }
</style>
