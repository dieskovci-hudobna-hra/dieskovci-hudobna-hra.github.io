<script lang="ts">
  import { game } from './game.svelte'
  import { sound } from './sound.svelte'

  /** Hráč pustí pesničku znova na všetkých zariadeniach, reproduktor iba na sebe. */
  let { player }: { player: boolean } = $props()

  const blocked = $derived(sound.enabled && sound.status === 'blocked')
  const failed = $derived(sound.enabled && sound.status === 'failed')
  const paused = $derived(sound.enabled && sound.status === 'paused')
  const playing = $derived(sound.enabled && sound.status === 'playing')
  const loading = $derived(sound.enabled && sound.status === 'loading')

  const label = $derived(
    !sound.enabled
      ? 'Zvuk je vypnutý'
      : {
          idle: 'Pesnička dohrala',
          loading: 'Načítavam…',
          playing: 'Hrá pesnička',
          paused: 'Pesnička stojí',
          blocked: 'Ťukni a pusti hudbu',
          failed: 'Nenačítala sa',
        }[sound.status],
  )

  function replay() {
    if (failed || !player) void sound.play()
    else void game.replay().catch(() => {})
  }
</script>

<div class={['player', blocked && 'attention']}>
  {#if sound.enabled}
    <button
      class="control"
      disabled={!playing && !paused && !blocked}
      onclick={playing ? sound.pause : paused ? sound.resume : sound.play}
    >
      <span class="round">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if paused || blocked}
            <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
          {:else}
            <path d="M8.5 6v12M15.5 6v12" stroke-width="4" />
          {/if}
        </svg>
      </span>
      {paused || blocked ? 'Pustiť' : 'Stop'}
    </button>
  {/if}
  {#if !blocked}
    <button class="control" onclick={replay}>
      <span class="round second">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12a7 7 0 1 0 2.4-5.3M5 4v4.5h4.5" />
        </svg>
      </span>
      {failed ? 'Skúsiť' : 'Znova'}
    </button>
  {/if}

  <div class="now">
    <!-- napísané je iba to, čo z tlačidiel nevidno; čítačka obrazovky povie každý stav -->
    <p role="status">
      {#if loading || failed}
        {label}
      {:else}
        <span class={['bars', !playing && 'still']} aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="hidden">{label}</span>
      {/if}
    </p>
    <div class="track" aria-hidden="true">
      <div class="done" style:transform="scaleX({sound.enabled ? sound.progress : 0})"></div>
    </div>
  </div>

  {#if player}
    <button
      class={['control', sound.enabled && 'on']}
      role="switch"
      aria-checked={sound.enabled}
      aria-label="Zvuk na tomto zariadení"
      onclick={() => sound.setEnabled(!sound.enabled)}
    >
      <span class="switch">
        <span class="knob">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
            {#if sound.enabled}
              <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
            {:else}
              <path d="m16 9.5 5 5m0-5-5 5" />
            {/if}
          </svg>
        </span>
      </span>
      Zvuk
    </button>
  {/if}
</div>

<style>
  .player {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    padding: 0.75rem 0.875rem;
    border-radius: 1rem;
    background: var(--spruce-light);
  }
  .control {
    flex: none;
    display: grid;
    justify-items: center;
    gap: 0.25rem;
    width: auto;
    min-height: 0;
    padding: 0;
    border: 0;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
  }
  svg {
    width: 1.5rem;
    height: 1.5rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.25;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .round {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    background: var(--lichen);
    color: var(--spruce);
  }
  .round.second {
    border: 2px solid var(--moss);
    background: var(--spruce);
    color: var(--lichen);
  }
  .control:hover:enabled .round {
    border-color: var(--lichen);
    background: #fff;
    color: var(--spruce);
  }
  .attention .round {
    background: var(--resin);
  }

  .now {
    flex: 1;
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  .now p {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 1.35rem;
    font-weight: 700;
    line-height: 1.25;
  }
  .track {
    height: 0.375rem;
    border-radius: 1rem;
    background: var(--spruce);
    overflow: hidden;
  }
  .done {
    height: 100%;
    background: var(--leaf);
    transform-origin: left;
    transition: transform 0.25s linear;
  }

  /* zelená znamená, že tu zvuk ide */
  .switch {
    display: flex;
    align-items: center;
    width: 4.25rem;
    height: 2.75rem;
    padding: 0.25rem;
    border-radius: 2rem;
    background: var(--spruce);
  }
  .knob {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 50%;
    background: var(--moss);
    color: var(--spruce);
    transition: transform 0.15s ease-out;
  }
  .on .switch {
    background: var(--leaf);
  }
  .on .knob {
    background: var(--spruce);
    color: var(--leaf);
    transform: translateX(1.5rem);
  }

  .bars {
    flex: none;
    display: flex;
    align-items: end;
    gap: 2px;
    height: 1rem;
  }
  .bars i {
    width: 4px;
    height: 100%;
    border-radius: 1px;
    background: var(--leaf);
    transform-origin: bottom;
    animation: bounce 0.9s ease-in-out infinite alternate;
  }
  .still i {
    background: var(--moss);
    transform: scaleY(0.3);
    animation: none;
  }
  .bars i:nth-child(2) {
    animation-delay: -0.6s;
  }
  .bars i:nth-child(3) {
    animation-delay: -0.3s;
  }
  @keyframes bounce {
    from {
      transform: scaleY(0.3);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bars i {
      animation: none;
    }
    .knob,
    .done {
      transition: none;
    }
  }
</style>
