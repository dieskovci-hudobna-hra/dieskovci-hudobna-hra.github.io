<script lang="ts">
  let { deadline, total }: { deadline: number; total: number } = $props()

  let now = $state(performance.now())
  const left = $derived(Math.max(0, deadline - now))

  $effect(() => {
    const timer = setInterval(() => (now = performance.now()), 200)
    return () => clearInterval(timer)
  })
</script>

<div class="countdown" role="timer" aria-label="Čas na oponovanie">
  <span>{Math.ceil(left / 1000)} s</span>
  <div class="track"><div class="bar" style:transform="scaleX({Math.min(1, left / total)})"></div></div>
</div>

<style>
  .countdown {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 1.25rem;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  span {
    min-width: 2.75rem;
  }
  .track {
    flex: 1;
    height: 0.5rem;
    border-radius: 1rem;
    background: var(--spruce-light);
    overflow: hidden;
  }
  .bar {
    height: 100%;
    background: var(--jay);
    transform-origin: left;
    transition: transform 0.2s linear;
  }
</style>
