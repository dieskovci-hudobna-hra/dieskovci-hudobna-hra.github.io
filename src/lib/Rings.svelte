<script lang="ts">
  // Prierez kmeňom. Každý má podľa semienka (mena) trochu iný tvar.
  let { rings, seed = 'letokruhy', size = 48 }: { rings: number; seed?: string; size?: number } = $props()

  const STEPS = 48

  const phases = $derived.by(() => {
    let h = 2166136261
    for (const ch of seed) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619)
    return [2, 3, 5].map((waves) => {
      h = Math.imul(h ^ (h >>> 15), 2246822519)
      return { waves, shift: ((h >>> 0) / 2 ** 32) * Math.PI * 2 }
    })
  })

  function ring(radius: number) {
    let d = ''
    for (let i = 0; i < STEPS; i++) {
      const a = (i / STEPS) * Math.PI * 2
      const wobble = phases.reduce((sum, p) => sum + Math.sin(a * p.waves + p.shift) / p.waves, 0)
      const r = radius * (1 + wobble * 0.055)
      d += `${i ? 'L' : 'M'}${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`
    }
    return d + 'Z'
  }

  const paths = $derived(
    Array.from({ length: rings }, (_, i) => ring(9 + ((i + 1) / rings) * 36 * Math.min(1, 0.3 + rings / 8))),
  )
</script>

<svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
  <path d={ring(8)} fill="currentColor" />
  {#each paths as d}
    <path {d} fill="none" stroke="currentColor" stroke-width={rings > 10 ? 1.6 : 2.6} />
  {/each}
</svg>

<style>
  svg {
    display: block;
    flex: none;
    color: var(--resin);
  }
</style>
