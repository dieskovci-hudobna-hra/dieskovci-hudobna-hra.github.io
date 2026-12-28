<script lang="ts">
  // Jedna fáza ťahu. Playing ju pri každej zmene fázy vytvorí nanovo,
  // takže výber miesta ani rozpísaný tip neprejdú do ďalšej.
  import Countdown from '../lib/Countdown.svelte'
  import { game, type GameState } from '../lib/game.svelte'
  import Timeline, { type Mark } from '../lib/Timeline.svelte'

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
  const songAt = $derived(marks.find((m) => m.correct)?.position ?? low)

  const gets = (id: string) => (id === me?.id ? 'získavaš ty' : `získava ${name(id)}`)
  const verdict = $derived.by(() => {
    if (!result) return ''
    if (turn.position === null) return 'Ťah sa preskočil, kartička prepadá.'
    if (!result.winner) return 'Poloha nesedí, kartička prepadá.'
    if (result.winner === active.id) return `Poloha sedí. Kartičku ${gets(active.id)}.`
    return `Poloha nesedí, žetón áno. Kartičku ${gets(result.winner)}.`
  })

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
  <div class="reveal">
    <p class="year">{result.year}</p>
    <p class="title">{result.title}</p>
    <p>{result.artist}</p>
  </div>
  <div role="status">
    <p><strong>{verdict}</strong></p>
    {#if result.named}
      <p>Interpret aj názov sedia. Žetón {gets(active.id)}.</p>
    {:else if result.artistGuess || result.titleGuess}
      <p>Tip „{[result.artistGuess, result.titleGuess].filter(Boolean).join(' – ')}“ na žetón nestačí.</p>
    {/if}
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
      <p>Ťukni, kam na tvojej osi pesnička patrí. Ak ju poznáš, pod osou napíš interpreta a názov.</p>
      <Timeline {cards} choice="kartička" bind:selected />
      <fieldset>
        <legend>Poznáš ju? Za interpreta aj názov je žetón.</legend>
        <label>Interpret <input autocomplete="off" maxlength="80" bind:value={artist} /></label>
        <label>Názov <input autocomplete="off" maxlength="80" bind:value={title} /></label>
      </fieldset>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button class="primary" disabled={busy || selected === null}>
          {selected === null ? 'Najprv vyber miesto' : 'Potvrdiť polohu'}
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
      Hotovo, čaká sa na ostatných.
    {:else if me}
      Nemáš žetón, tentoraz oponovať nemôžeš.
    {:else}
      Kto si myslí, že pesnička patrí inam, môže tam položiť žetón.
    {/if}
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
</style>
