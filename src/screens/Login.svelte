<script lang="ts">
  import Rings from '../lib/Rings.svelte'
  import { familyEmail, supabase } from '../lib/supabase'

  let email = $state(familyEmail)
  let password = $state('')
  let error = $state('')
  let busy = $state(false)

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    busy = true
    error = ''
    const result = await supabase.auth.signInWithPassword({ email, password })
    busy = false
    if (!result.error) return
    error =
      result.error.code === 'invalid_credentials'
        ? 'Heslo nesedí. Skús ho napísať znova.'
        : 'Prihlásenie zlyhalo. Skontroluj internet a skús to znova.'
  }
</script>

<header>
  <Rings rings={7} size={132} />
  <h1>Letokruhy</h1>
  <p>Počúvaj, zaraď pesničku na svoju časovú os a nechaj svoj strom rásť.</p>
</header>

<form onsubmit={submit}>
  {#if !familyEmail}
    <label>E-mail <input type="email" autocomplete="username" required bind:value={email} /></label>
  {/if}
  <label>
    Rodinné heslo
    <input type="password" autocomplete="current-password" required bind:value={password} />
  </label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button class="primary" disabled={busy}>Prihlásiť sa</button>
</form>
