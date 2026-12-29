<script lang="ts">
  let { deadline, total, label, tone = 'moss', urgent = false }: {
    /** koniec v čase performance.now() */
    deadline: number
    total: number
    /** pre čítačku obrazovky */
    label: string
    tone?: 'resin' | 'jay' | 'moss'
    /** posledných 10 sekúnd sčervenie */
    urgent?: boolean
  } = $props()

  let now = $state(performance.now())
  const left = $derived(Math.max(0, Math.min(total, deadline - now)))
  const share = $derived(total > 0 ? left / total : 0)
  const hurry = $derived(urgent && left <= 10_000)

  $effect(() => {
    const timer = setInterval(() => (now = performance.now()), 200)
    return () => clearInterval(timer)
  })

  /** Keď sa odpočet odsunie mimo obrazovky, zastúpi ho pásik na jej hornom okraji. */
  let inView = $state(true)
  function watch(node: HTMLElement) {
    const observer = new IntersectionObserver((entries) => (inView = entries.at(-1)!.isIntersecting))
    observer.observe(node)
    return () => observer.disconnect()
  }
</script>

<div class="countdown" role="timer" aria-label={label} style:--tone="var(--{hurry ? 'berry' : tone})" {@attach watch}>
  <span class={[hurry && 'hurry']}>{Math.ceil(left / 1000)} s</span>
  <div class="track"><div class="bar" style:transform="scaleX({share})"></div></div>
  <div class={['edge', inView && 'away']} aria-hidden="true"><div class="bar" style:transform="scaleX({share})"></div></div>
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
    min-width: 3.25rem;
  }
  .hurry {
    color: var(--berry);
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
    background: var(--tone);
    transform-origin: left;
    transition:
      transform 0.2s linear,
      background-color 0.4s;
  }
  .edge {
    position: fixed;
    z-index: 5;
    inset: env(safe-area-inset-top) 0 auto;
    height: 0.375rem;
    background: var(--spruce-light);
    pointer-events: none;
    transition: opacity 0.2s;
  }
  .away {
    opacity: 0;
  }
</style>
