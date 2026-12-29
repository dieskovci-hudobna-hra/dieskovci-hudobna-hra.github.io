<script lang="ts">
  import type { Session } from '@supabase/supabase-js'
  import { onMount } from 'svelte'
  import { game } from './lib/game.svelte'
  import { configured, supabase } from './lib/supabase'
  import Home from './screens/Home.svelte'
  import Lobby from './screens/Lobby.svelte'
  import Login from './screens/Login.svelte'
  import Playing from './screens/Playing.svelte'

  let session = $state.raw<Session | null | undefined>(undefined)

  onMount(() => {
    if (!configured) return
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      const signedIn = !session && next
      session = next
      // volania na Supabase priamo z tejto funkcie by sa zasekli
      if (signedIn) setTimeout(() => void game.restore())
    })
    return () => data.subscription.unsubscribe()
  })
</script>

<main class={[game.state && game.state.status !== 'lobby' && 'wide']}>
  {#if !configured}
    <h1>Hudobná hra</h1>
    <p>Stránka funguje, ale chýba jej adresa a verejný kľúč projektu v Supabase.</p>
  {:else if session === null}
    <Login />
  {:else if session === undefined || game.restoring}
    <p role="status">Načítavam…</p>
  {:else if game.restoreError}
    <p class="error" role="alert">{game.restoreError}</p>
    <button class="primary" onclick={game.restore}>Skúsiť znova</button>
  {:else if !game.state}
    <Home />
  {:else if game.state.status === 'lobby'}
    <Lobby state={game.state} />
  {:else}
    <Playing state={game.state} />
  {/if}
</main>
