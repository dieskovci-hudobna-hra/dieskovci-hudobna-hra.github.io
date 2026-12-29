<script lang="ts">
  // Jedna fáza ťahu. Playing ju pri každej zmene fázy vytvorí nanovo,
  // takže výber miesta ani rozpísaný tip neprejdú do ďalšej.
  import { onMount } from 'svelte'
  import Countdown from '../lib/Countdown.svelte'
  import { game, type GameState } from '../lib/game.svelte'
  import Timeline, { describe, type Mark } from '../lib/Timeline.svelte'

  let { room }: { room: GameState } = $props()

  const CHALLENGE_MS = 20_000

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
  const waiting = $derived((turn.waiting ?? []).filter((id) => id !== me?.id).map((id) => name(id)).join(', '))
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
    if (turn.position === null) return 'Tento ťah sme preskočili.'
    if (!result.winner) {
      return mine ? 'Škoda, patrí inam. Kartička ti ušla.' : `${active.name} je vedľa. Kartička ostáva bez majiteľa.`
    }
    if (result.winner === active.id) {
      return mine ? 'Výborne, kartička je tvoja!' : `${active.name} má pravdu a berie si kartičku.`
    }
    if (result.winner === me?.id) return 'Máš dobrý odhad, kartička je tvoja!'
    return mine
      ? `Škoda, patrí inam. Kartičku ti berie ${name(result.winner)}.`
      : `${name(result.winner)} má lepší odhad a berie si kartičku.`
  })
  const praise = $derived.by(() => {
    if (!result?.named) return ''
    const reward = mine ? 'máš žetón navyše' : `${active.name} má žetón navyše`
    if (!result.approvedBy) return mine ? `Túto poznáš, ${reward}!` : `${active.name} túto pesničku pozná a má žetón navyše.`
    if (result.approvedBy === me?.id) return `Uznané, ${reward}.`
    return `${name(result.approvedBy)} ${mine ? 'ti to uznáva' : 'to uznáva'}, ${reward}.`
  })

  /** Líšiť sa môžu iba veľkosťou písmen. */
  const sameSpelling = (a: string, b: string) => a.trim().toLocaleLowerCase('sk') === b.trim().toLocaleLowerCase('sk')

  let titleInput = $state<HTMLInputElement>()
  let confirmButton = $state<HTMLButtonElement>()

  // Nová fáza začína hore, tlačidlo z predošlej bolo až pod osou.
  onMount(() => window.scrollTo(0, 0))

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

{#snippet intro(text: string)}
  <div class="intro">
    <p>{text}</p>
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
  </div>
  {#if reporters.length}
    <p class="report" role="status">
      {#if me && reported.includes(me.id)}
        Keď potvrdia aj ostatní, že sa pesnička nenačítala, pustíme inú. Čaká sa na: {names(missing)}.
      {:else}
        Pesnička sa nenačítala ({names(reporters)}). Ak to potvrdia všetci, pustíme inú a nikoho to nestojí žetón.
      {/if}
    </p>
  {/if}
{/snippet}

{#if result}
  <div class="outcome">
    <div class="reveal">
      <p class="year">{result.year}</p>
      <p class="title">{result.title}</p>
      <p>{result.artist}</p>
    </div>
    <div class="verdict">
      <p role="status"><strong>{verdict}</strong></p>
      {#if answered}
        <dl>
          {@render answer('Interpret', result.artistGuess, result.artist, result.artistOk)}
          {@render answer('Názov', result.titleGuess, result.title, result.titleOk)}
        </dl>
        {#if praise}
          <p role="status">{praise}</p>
        {:else if room.status === 'revealed'}
          {#if mine}
            <p>Hre sa to nezdá, ale ostatní ti to ešte môžu uznať.</p>
          {:else if me}
            <p>Hre sa to nezdá. Čo povieš, uznáme to?</p>
            <button disabled={busy} onclick={() => run(game.approve)}>Uznať a dať žetón</button>
          {/if}
        {/if}
      {/if}
    </div>
  </div>
  <Timeline {cards} {marks} song={result} {songAt} />
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if me && room.status === 'revealed'}
    <div class="actions">
      <button class="primary" disabled={busy} onclick={() => run(game.next)}>Ďalšia pesnička</button>
    </div>
  {/if}
{:else if room.status === 'placing'}
  {#if mine}
    <form onsubmit={confirm}>
      {@render intro('Kam na tvojej osi pesnička patrí? Ak ju poznáš, pod osou napíš interpreta a názov.')}
      <Timeline {cards} choice="kartička" bind:selected />
      <fieldset>
        <legend>Poznáš ju? Za interpreta aj názov je žetón.</legend>
        <label>Interpret <input autocomplete="off" maxlength="80" bind:value={artist} onkeydown={enterMovesTo(() => titleInput)} /></label>
        <label>Názov <input autocomplete="off" maxlength="80" bind:value={title} bind:this={titleInput} onkeydown={enterMovesTo(() => confirmButton)} /></label>
      </fieldset>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button class="primary" bind:this={confirmButton} disabled={busy || selected === null}>
          {selected === null ? 'Najprv vyber miesto' : `Potvrdiť polohu ${describe(cards, selected)}`}
        </button>
      </div>
    </form>
  {:else}
    {@render intro(`Počúvaj aj ty. Ak ${active.name} podľa teba vyberie zlé miesto, polož žetón na to správne.`)}
    <Timeline {cards} />
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if room.me?.host}
      <button class="quiet" disabled={busy} onclick={() => run(game.skip)}>Preskočiť tento ťah</button>
    {/if}
  {/if}
{:else}
  <Countdown deadline={game.deadline} total={CHALLENGE_MS} />
  <p>
    {#if canChallenge}
      Myslíš, že patrí inam? Polož tam žetón. Ak máš pravdu, berieš kartičku a žetón ti ostane.
    {:else if mine}
      Teraz sa ukáže, či ti ostatní veria.
    {:else if room.me?.responded}
      Dobre, tvoj tip máme.
    {:else if me}
      Nemáš žetón, tentoraz sa len pozeraj.
    {:else}
      Patrí podľa vás inam? Položte tam žetón.
    {/if}
    {#if waiting}Čaká sa na: {waiting}.{/if}
  </p>
  <Timeline {cards} {marks} choice={canChallenge ? 'žetón' : null} bind:selected />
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

<style>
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
  .intro {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1.5rem;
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
  fieldset {
    display: grid;
    gap: 0.75rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 0.75rem;
    padding: 0;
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
    fieldset {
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
