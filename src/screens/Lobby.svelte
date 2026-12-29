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

  // čas na hádanie v sekundách
  const PRESETS = [60, 90, 120]
  const inWords = (seconds: number) => (seconds % 60 ? `${seconds} s` : `${seconds / 60} min`)
  let choosingOwn = $state(false)
  const own = $derived(choosingOwn || !PRESETS.includes(room.guessSeconds))

  /** posledná zmena času; hra sa spustí, až keď je uložená */
  let saving: Promise<void> = Promise.resolve()

  function setTime(seconds: number) {
    error = ''
    saving = game.setGuessTime(seconds).catch((e: Error) => {
      error = e.message
    })
  }

  function setPreset(seconds: number) {
    choosingOwn = false
    setTime(seconds)
  }

  function setOwn(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget
    if (input.reportValidity()) setTime(input.valueAsNumber)
  }

  async function start() {
    sound.unlock()
    busy = true
    error = ''
    try {
      await saving
      if (!error) await game.start()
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

{#if room.me?.host && room.guessSeconds}
  <fieldset>
    <legend>Čas na hádanie</legend>
    <div class="times">
      {#each PRESETS as seconds (seconds)}
        <label class="time">
          <input
            type="radio"
            name="cas"
            class="hidden"
            checked={!own && room.guessSeconds === seconds}
            onchange={() => setPreset(seconds)}
          />
          <span>{inWords(seconds)}</span>
        </label>
      {/each}
      <label class="time">
        <input type="radio" name="cas" class="hidden" checked={own} onchange={() => (choosingOwn = true)} />
        <span>Iný</span>
      </label>
    </div>
    {#if own}
      <label class="own">
        <input
          type="number"
          inputmode="numeric"
          min="15"
          max="600"
          required
          aria-label="Čas na hádanie v sekundách"
          value={room.guessSeconds}
          onchange={setOwn}
        />
        sekúnd
      </label>
    {/if}
  </fieldset>
{:else if room.guessSeconds}
  <p>Čas na hádanie: <strong>{inWords(room.guessSeconds)}</strong></p>
{/if}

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
  fieldset {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 0.5rem;
    padding: 0;
    font-weight: 600;
  }
  .times {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.25rem;
    padding: 0.25rem;
    border-radius: 0.875rem;
    background: var(--spruce-light);
  }
  .time {
    position: relative;
    cursor: pointer;
  }
  .time span {
    display: grid;
    place-items: center;
    min-height: 2.75rem;
    border-radius: 0.625rem;
    transition: background-color 0.2s;
  }
  .time:hover span {
    background: color-mix(in srgb, var(--moss) 20%, transparent);
  }
  .time input:checked + span {
    background: var(--resin);
    color: var(--spruce);
  }
  .time input:focus-visible + span {
    outline: 3px solid var(--lichen);
    outline-offset: 2px;
  }
  .own {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .own input {
    width: 7rem;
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
