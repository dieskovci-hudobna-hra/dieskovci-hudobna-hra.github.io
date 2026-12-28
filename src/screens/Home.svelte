<script lang="ts">
  import { game } from '../lib/game.svelte'
  import Rings from '../lib/Rings.svelte'
  import { sound } from '../lib/sound.svelte'

  // QR kód vedie na adresu končiacu kódom hry, napríklad …/#KLMN
  const invited = location.hash.slice(1).toUpperCase()

  let name = $state(localStorage.getItem('letokruhy-meno') ?? '')
  let code = $state(/^[A-Z]{4}$/.test(invited) ? invited : '')
  let target = $state(10)
  let creating = $state(false)
  let error = $state('')
  let busy = $state(false)

  async function run(action: () => Promise<void>) {
    busy = true
    error = ''
    try {
      await action()
      if (name.trim()) localStorage.setItem('letokruhy-meno', name.trim())
      history.replaceState(null, '', location.pathname + location.search)
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault()
    // Hudba hrá spočiatku iba u toho, kto hru založil, aby v miestnosti nevznikla ozvena.
    sound.setEnabled(creating)
    void run(() => (creating ? game.create(name, target) : game.join(code, name)))
  }

  function speaker() {
    sound.setEnabled(true)
    void run(() => game.joinAsSpeaker(code))
  }

  function toggle() {
    creating = !creating
    error = ''
  }
</script>

<header>
  <Rings rings={5} seed={name.trim() || undefined} size={132} />
  <h1>Letokruhy</h1>
</header>

<form onsubmit={submit}>
  <label>
    Tvoje meno
    <input autocomplete="nickname" maxlength="20" required bind:value={name} />
  </label>

  {#if creating}
    <label>
      Koľko kartičiek treba na výhru
      <input type="number" inputmode="numeric" min="3" max="30" required bind:value={target} />
    </label>
  {:else}
    <label>
      Kód hry
      <input
        class="code"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        maxlength="4"
        pattern="[A-Za-z]{'{4}'}"
        title="Štyri písmená"
        required
        bind:value={code}
      />
    </label>
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <button class="primary" disabled={busy}>{creating ? 'Založiť hru' : 'Pripojiť sa'}</button>
  <button type="button" onclick={toggle}>{creating ? 'Mám kód hry' : 'Založiť novú hru'}</button>
  {#if !creating}
    <button
      type="button"
      class="quiet"
      disabled={busy || code.length !== 4}
      onclick={speaker}
    >
      Použiť toto zariadenie iba ako reproduktor
    </button>
  {/if}
</form>
