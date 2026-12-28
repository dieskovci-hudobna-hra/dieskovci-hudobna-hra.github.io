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

  const gets = (id: string) => (id === me?.id ? 'získavaš ty' : `získava ${name(id)}`)
  const verdict = $derived.by(() => {
    if (!result) return ''
    if (turn.position === null) return 'Ťah sa preskočil, kartička prepadá.'
    if (!result.winner) return 'Poloha nesedí, kartička prepadá.'
    if (result.winner === active.id) return `Poloha sedí. Kartičku ${gets(active.id)}.`
    return `Poloha nesedí, žetón áno. Kartičku ${gets(result.winner)}.`
  })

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

  function confirm(event: SubmitEvent) {
    event.preventDefault()
    const position = selected
    if (position !== null) void run(() => game.place(position, artist, title))
  }
</script>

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
          <dt>Interpret</dt>
          <dd class={[result.artistOk && 'ok']}>{result.artistGuess || 'bez odpovede'} {result.artistOk ? '✓' : '✕'}</dd>
          <dt>Názov</dt>
          <dd class={[result.titleOk && 'ok']}>{result.titleGuess || 'bez odpovede'} {result.titleOk ? '✓' : '✕'}</dd>
        </dl>
        {#if result.approvedBy}
          <p role="status">Odpoveď uznáva {name(result.approvedBy)}. Žetón {gets(active.id)}.</p>
        {:else if result.named}
          <p role="status">Odpoveď je správna. Žetón {gets(active.id)}.</p>
        {:else if room.status === 'revealed'}
          {#if mine}
            <p>Hra odpoveď neuznala. Ak je podľa ostatných správna, môžu ju uznať oni.</p>
          {:else if me}
            <p>Hra odpoveď neuznala. Je podľa teba správna?</p>
            <button disabled={busy} onclick={() => run(game.approve)}>Uznať odpoveď a dať žetón</button>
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
      <p>Kam na tvojej osi pesnička patrí? Ak ju poznáš, pod osou napíš interpreta a názov.</p>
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
    <p>Počúvaj aj ty. Keď {active.name} potvrdí polohu, môžeš oponovať žetónom.</p>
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
      Patrí pesnička inam? Polož tam svoj žetón. Ak máš pravdu, kartička je tvoja a žetón ti ostane.
    {:else if mine}
      Ostatní teraz môžu tvojej polohe oponovať.
    {:else if room.me?.responded}
      Hotovo.
    {:else if me}
      Nemáš žetón, tentoraz oponovať nemôžeš.
    {:else}
      Kto si myslí, že pesnička patrí inam, môže tam položiť žetón.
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
  .title {
    margin-top: 0.5rem;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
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
