<script lang="ts" module>
  import type { Card, Song } from './game.svelte'

  export interface Mark {
    position: number
    label: string
    /** žetón oponenta, inak kartička hráča na ťahu */
    chip: boolean
    /** null, kým sa skladba neodhalí */
    correct: boolean | null
  }

  /** Slovný opis miesta na osi, napríklad „medzi 1985 a 1999“. */
  export function describe(cards: Card[], position: number) {
    const before = cards[position - 1]?.year
    const after = cards[position]?.year
    if (before && after) return before === after ? `medzi dve z roku ${after}` : `medzi ${before} a ${after}`
    if (after) return `pred ${after}`
    return before ? `za ${before}` : 'na prázdnu os'
  }
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'

  let {
    cards,
    marks = [],
    song = null,
    songAt = 0,
    follow = false,
    choice = null,
    selected = $bindable(null),
    live = null,
  }: {
    cards: Card[]
    marks?: Mark[]
    /** odhalená skladba a miesto, kam patrí */
    song?: Song | null
    songAt?: number
    /** posunúť stránku k tomu, čo je na osi nové */
    follow?: boolean
    /** čo hráč práve ukladá; null, ak si os iba pozerá */
    choice?: 'kartička' | 'žetón' | null
    selected?: number | null
    /** kartička, ktorú naživo ukladá iný hráč */
    live?: { position: number | null; label: string } | null
  } = $props()

  /** kde je kartička, ktorá sa práve ukladá; null, kým je mimo osi */
  const spot = $derived(live ? live.position : selected)

  const slots = $derived(
    Array.from({ length: cards.length + 1 }, (_, position) => ({
      position,
      card: cards[position],
      marks: marks.filter((m) => m.position === position),
    })),
  )
  const accusative = $derived(choice === 'žetón' ? 'žetón' : 'kartičku')
  const free = (position: number) => !marks.some((m) => m.position === position)

  let axis: HTMLDivElement
  let board: HTMLDivElement
  let tray = $state<HTMLButtonElement>()
  let list: HTMLOListElement
  let flyer = $state<HTMLDivElement>()
  let held = $state<HTMLDivElement>()
  let drag = $state<{ x: number; y: number; moved: boolean } | null>(null)
  let start = { x: 0, y: 0 }

  function grab(event: PointerEvent) {
    if (event.button !== 0) return
    start = { x: event.clientX, y: event.clientY }
    drag = { ...start, moved: false }
    // Udalosti chytá celá os, lebo ťahaná kartička sa medzi miestami prekresľuje.
    axis.setPointerCapture(event.pointerId)
    requestAnimationFrame(scrollAtEdge)
  }

  function move(event: PointerEvent) {
    if (!drag) return
    const { clientX: x, clientY: y } = event
    // drobný pohyb pri ťuknutí ešte nie je ťahanie
    drag = { x, y, moved: drag.moved || Math.hypot(x - start.x, y - start.y) > 6 }
    if (drag.moved) snap()
  }

  /** Vyberie miesto podľa toho, stredy koľkých kartičiek už ukazovateľ minul. Nad osou a pod ňou výber zruší. */
  function snap() {
    if (!drag) return
    const { x, y } = drag
    const { top, bottom } = board.getBoundingClientRect()
    if (y < top || y > bottom) {
      selected = null
      return
    }
    const row = getComputedStyle(list).flexDirection === 'row'
    const origin = list.getBoundingClientRect()
    // offsetLeft a offsetTop nevnímajú animáciu, výber sa preto pri rozostupovaní kartičiek nerozkmitá
    const passed = [...list.querySelectorAll<HTMLElement>('[data-card]')].filter((card) =>
      row
        ? origin.left + card.offsetLeft - list.scrollLeft + card.offsetWidth / 2 < x
        : origin.top + card.offsetTop + card.offsetHeight / 2 < y,
    ).length
    if (free(passed)) selected = passed
  }

  /** Dlhú os pri ťahaní ku kraju posúva. */
  function scrollAtEdge() {
    if (!drag) return
    if (drag.moved) {
      const speed = (at: number, from: number, to: number) => (at < from + 60 ? -10 : at > to - 60 ? 10 : 0)
      const row = list.getBoundingClientRect()
      const whole = axis.getBoundingClientRect() // aj s miestom mimo osi
      if (scrollable) list.scrollLeft += speed(drag.x, row.left, row.right)
      // dole je pás s tlačidlom, preto sa posúva skôr
      else if (whole.bottom > innerHeight || whole.top < 0) scrollBy(0, speed(drag.y, 0, innerHeight - 60))
      snap()
    }
    requestAnimationFrame(scrollAtEdge)
  }

  /** Pustená kartička dosadne z miesta pod prstom tam, kam patrí. */
  async function drop() {
    const from = drag?.moved && held ? place(held) : null
    drag = null
    if (!from) return
    await tick()
    fly(from)
  }

  async function nudge(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      selected = null
      await tick()
      tray?.focus()
      return
    }
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key]
    if (!step || selected === null) return
    event.preventDefault()
    let next = selected + step
    while (next >= 0 && next <= cards.length && !free(next)) next += step
    if (next >= 0 && next <= cards.length) selected = next
  }

  // Posuvník pod širokou osou. Ten od prehliadača sa na niektorých zariadeniach skrýva.
  let width = $state(0)
  let view = $state.raw({ left: 0, width: 0, full: 0 })
  const scrollable = $derived(view.full > view.width + 1)
  function measure() {
    // pri odchode zo stránky môže zmena veľkosti prísť, až keď os zmizla
    if (list) view = { left: list.scrollLeft, width: list.clientWidth, full: list.scrollWidth }
  }
  $effect(() => {
    void [width, cards, spot, marks, song]
    measure()
  })

  const EASE = 'cubic-bezier(0.3, 0, 0.2, 1)'
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  /** pohupovanie kartičky a pluská napovedajú, čo robiť, iba do prvého výberu */
  let touched = $state(false)
  $effect(() => {
    if (selected !== null) touched = true
  })

  interface Spot {
    box: DOMRect
    icon: DOMRect
  }
  /** poloha na stránke, nie v okne, aby prelet neskazilo posúvanie stránky */
  function onPage(element: Element) {
    const { x, y, width, height } = element.getBoundingClientRect()
    return new DOMRect(x + scrollX, y + scrollY, width, height)
  }
  const place = (element: Element): Spot => ({
    box: onPage(element),
    icon: onPage(element.querySelector('.icon') ?? element),
  })

  /** Kartička preletí z miesta `from` na to, kde práve je. Letí jej kópia, naozajstná už čaká v cieli. */
  function fly(from: Spot) {
    const ghost = axis?.querySelector('.ghost')
    const icon = flyer?.firstElementChild
    if (!ghost || !flyer || !icon || still()) return
    const to = place(ghost)
    if (Math.hypot(from.icon.x - to.icon.x, from.icon.y - to.icon.y) < 2) return
    const timing = { duration: 420, easing: EASE }
    const px = (n: number) => `${n}px`
    for (const element of [flyer, icon]) for (const a of element.getAnimations()) a.cancel()
    flyer.animate(
      [from, to].map(({ box }) => ({
        visibility: 'visible', left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height),
      })),
      timing,
    )
    // cestou sa nadvihne a po dopade sa okolo nej rozíde kruh
    flyer.animate([{ scale: 1 }, { scale: 1.07 }, { scale: 1 }], timing)
    ghost.animate(
      [{ boxShadow: '0 0 0 0 var(--slot)' }, { boxShadow: '0 0 0 0.875rem transparent' }],
      { delay: timing.duration - 40, duration: 600, easing: 'ease-out' },
    )
    icon.animate(
      [from, to].map((s) => ({
        left: px(s.icon.x + s.icon.width / 2 - s.box.x), top: px(s.icon.y + s.icon.height / 2 - s.box.y),
      })),
      timing,
    )
    for (const a of ghost.getAnimations()) if (a.id === 'hide') a.cancel()
    ghost.animate([{ opacity: 0 }, { opacity: 0 }], { ...timing, id: 'hide' })
  }

  /** kde boli kartičky a miesta tesne pred zmenou výberu */
  let before: { ghost: Spot | null; items: Map<Element, DOMRect> } | null = null

  const items = () => [...list.children]
  $effect.pre(() => {
    void spot
    untrack(() => {
      if (!list) return
      const ghost = flyer?.getAnimations().length ? flyer : axis.querySelector('.ghost')
      before = {
        ghost: ghost && place(ghost),
        items: new Map(items().map((item) => [item, item.getBoundingClientRect()])),
      }
    })
  })
  /** kedy si pozorovateľ naposledy sám posúval stránku */
  let handled = -Infinity
  $effect(() => {
    if (!live) return
    const note = () => (handled = performance.now())
    const events = ['pointerdown', 'touchmove', 'wheel'] as const
    for (const event of events) addEventListener(event, note, { passive: true })
    return () => {
      for (const event of events) removeEventListener(event, note)
    }
  })

  /** Pozorovateľovi ide stránka za kartičkou, ak si ju práve neposúva sám. */
  function watchCard(card: Element) {
    if (spot === null || performance.now() - handled < 4000) return
    const box = card.getBoundingClientRect()
    const row = list.getBoundingClientRect()
    if (box.left < row.left || box.right > row.right) center(card)
    if (box.top < 56 || box.bottom > innerHeight - 56) {
      scrollBy({ top: box.top + box.height / 2 - innerHeight / 2, behavior: still() || document.hidden ? 'auto' : 'smooth' })
    }
  }

  $effect(() => {
    void spot
    untrack(() => {
      const was = before
      before = null
      if (!was) return
      const ghost = axis.querySelector('.ghost')
      if (ghost && live) watchCard(ghost)
      else if (!drag) ghost?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (still()) {
        // bez pohybu, ale zmenu aj tak treba vidieť
        if (!drag) ghost?.animate([{ opacity: 0 }, { opacity: 1 }], 400)
        return
      }
      // pri ťahaní je kartička pod prstom, preletí až po pustení
      if (!drag && was.ghost) fly(was.ghost)
      // ostatné sa plynulo rozostúpia
      for (const item of items()) for (const a of item.getAnimations()) if (a.id === 'shift') a.cancel()
      const moves = items().flatMap((item) => {
        const old = was.items.get(item)
        if (!old || item.querySelector('.ghost')) return []
        const now = item.getBoundingClientRect()
        const [x, y] = [old.x - now.x, old.y - now.y]
        return Math.hypot(x, y) < 1 ? [] : [{ item, x, y }]
      })
      for (const { item, x, y } of moves) {
        const shift = item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
          duration: 320, easing: EASE, id: 'shift',
        })
        shift.onfinish = measure // posunuté kartičky na chvíľu predĺžia aj obsah osi
      }
    })
  })

  /** Kým sa odhalená kartička nepresunie na správne miesto, pri tipoch ešte nevidno ✓ ani ✕. */
  let revealing = $state(untrack(() => !!song && !still()))
  const verdict = (mark: Mark) => (revealing ? null : mark.correct)

  function center(target: Element) {
    const middle = (element: Element) => {
      const box = element.getBoundingClientRect()
      return box.left + box.width / 2
    }
    list.scrollLeft += middle(target) - middle(list)
  }

  /** Ukáže kartičku tam, kam ju hráč uložil, a potom ju presunie, kam patrí. */
  function reveal(fresh: HTMLElement) {
    const guess = list.querySelector('.mark:not(.chip)')
    // najprv os bez kartičky a s tipom v strede, potom konečný stav; rozdiel je pohyb
    fresh.style.display = 'none'
    if (guess) center(guess)
    const old = new Map(items().map((item) => [item, item.getBoundingClientRect()]))
    const start = guess?.getBoundingClientRect()
    fresh.style.display = ''
    center(fresh)
    measure()
    const spots = spotsOf(fresh)

    const wrong = marks.some((m) => !m.chip && m.correct === false)
    const duration = wrong ? 1700 : 900
    const wait = wrong ? 0.45 : 0.4 // dovtedy kartička stojí na mieste tipu
    const animations = items().flatMap((item) => {
      const now = item.getBoundingClientRect()
      const from = item === fresh ? start : old.get(item)
      const x = !from ? 0 : from.x - now.x + (item === fresh ? (from.width - now.width) / 2 : 0)
      const y = !from ? 0 : from.y - now.y + (item === fresh ? (from.height - now.height) / 2 : 0)
      const move = `translate(${x}px, ${y}px)`
      if (item !== fresh) {
        if (Math.hypot(x, y) < 1) return []
        return item.animate(
          [{ transform: move }, { transform: move, offset: wait, easing: EASE }, { transform: 'translate(0, 0)' }],
          { duration },
        )
      }
      const turn = (angle: number) => `perspective(40rem) rotateX(${angle}deg)`
      return item.animate(
        [
          { transform: `${move} ${turn(-90)}`, opacity: 0, easing: 'ease-out' },
          { transform: `${move} ${turn(0)}`, opacity: 1, offset: wait * 0.55 },
          { transform: `${move} ${turn(0)}`, opacity: 1, offset: wait, easing: EASE },
          { transform: `translate(0, 0) ${turn(0)}`, opacity: 1 },
        ],
        { duration },
      )
    })
    for (const a of animations) a.pause()
    Promise.all(animations.map((a) => a.finished))
      .then(() => {
        revealing = false
        measure()
      })
      .catch(() => {}) // zrušené pri odchode zo stránky

    const stop = whenSeen(spots, () => {
      for (const a of animations) a.play()
    })
    return () => {
      stop()
      for (const a of animations) a.cancel()
    }
  }

  /**
   * Na mobile býva os pri výsledku pod okrajom. Keď si hráč prečíta, čo to bolo, stránka sa sama
   * posunie k miestam, o ktoré ide. Ak si ju medzitým posúva alebo na niečo ťuká, nechá ho tak.
   */
  function whenSeen(spots: { top: number; bottom: number; goal: number }, start: () => void) {
    // kraje zakrývajú prilepené popisy a tlačidlo; nová fáza začína vždy hore
    const [upper, lower] = [48, innerHeight - 128]
    if (spots.bottom <= lower) {
      start()
      return () => {}
    }
    const events = ['pointerdown', 'wheel', 'keydown'] as const
    let busy = false
    const leaveAlone = () => (busy = true)
    for (const event of events) addEventListener(event, leaveAlone, { passive: true })
    const release = () => {
      for (const event of events) removeEventListener(event, leaveAlone)
    }
    let timer = setTimeout(() => {
      release()
      if (busy || !follow) return start()
      // keď sa obe miesta naraz nezmestia, dôležitejšie je to správne
      const fits = spots.bottom - spots.top <= lower - upper
      const middle = fits ? (spots.top + spots.bottom) / 2 : spots.goal
      scrollTo({ top: middle - (upper + lower) / 2, behavior: still() || document.hidden ? 'auto' : 'smooth' })
      timer = setTimeout(start, 500)
    }, 1700)
    return () => {
      release()
      clearTimeout(timer)
    }
  }

  /** kde na stránke je tip hráča a správne miesto */
  function spotsOf(target: Element) {
    const boxes = [target, list.querySelector('.mark:not(.chip)') ?? target].map((e) => e.getBoundingClientRect())
    return {
      top: Math.min(...boxes.map((box) => box.top)) + scrollY,
      bottom: Math.max(...boxes.map((box) => box.bottom)) + scrollY,
      goal: boxes[0]!.top + boxes[0]!.height / 2 + scrollY,
    }
  }

  // Os začne pri tom, čo je na nej nové: pri odhalenej pesničke alebo pri tipe hráča.
  onMount(() => {
    const fresh = list.querySelector<HTMLElement>('.fresh')
    if (fresh && revealing) return reveal(fresh)
    const target = fresh ?? list.querySelector('.mark')
    if (!target) return
    center(target)
    if (fresh) fresh.animate([{ opacity: 0 }, { opacity: 0 }, { opacity: 1 }], 1200) // obmedzený pohyb
    return whenSeen(spotsOf(target), () => {})
  })

  /** kde na jazdci drží ukazovateľ; null, ak ho nedrží */
  let hold: number | null = null

  function holdBar(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button !== 0) return
    const bar = event.currentTarget.getBoundingClientRect()
    const thumb = (bar.width * view.width) / view.full
    const at = event.clientX - bar.left - (bar.width * view.left) / view.full
    hold = at >= 0 && at <= thumb ? at : thumb / 2 // vedľa jazdca: jazdec skočí pod ukazovateľ
    event.currentTarget.setPointerCapture(event.pointerId)
    slideBar(event)
  }

  function slideBar(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (hold === null) return
    const bar = event.currentTarget.getBoundingClientRect()
    list.scrollLeft = ((event.clientX - bar.left - hold) / bar.width) * view.full
  }

  // Po presune šípkou vznikne kartička na novom mieste, nech ostane vybratá.
  const keepFocus = (node: HTMLElement) => node.focus({ preventScroll: true })
</script>

{#snippet row(card: Song, fresh: boolean)}
  <li class={['card', fresh && 'fresh']} data-card={fresh ? undefined : ''}>
    <span class="year">{card.year}</span>
    <span class="song"><strong>{card.title}</strong><span>{card.artist}</span></span>
  </li>
{/snippet}

<div
  class={['axis', choice === 'žetón' && 'for-token', choice && !touched && !drag && 'hint', live && 'watching']}
  role="group"
  aria-label="Časová os"
  bind:this={axis}
  onpointermove={move}
  onpointerup={drop}
  onpointercancel={drop}
>
  {#if choice && selected === null}
    <button
      type="button"
      class={['ghost', 'tray', choice === 'žetón' && 'token', drag?.moved && 'lifted']}
      tabindex="-1"
      bind:this={tray}
      aria-label={choice}
      onpointerdown={grab}
      onclick={() => {}}
    >
      <span class="icon" aria-hidden="true">?</span>
    </button>
  {:else if choice}
    <!-- prázdne miesto, kam sa dá kartička potiahnuť späť; os vďaka nemu pri výbere neposkočí -->
    <div class="tray"></div>
  {:else if live}
    <div class={['tray', spot === null && 'ghost live']} aria-hidden="true">
      {#if spot === null}<span class="icon">?</span>{/if}
    </div>
  {/if}

  <div class="board" bind:this={board}>
    <p class="end older">staršie</p>
    <ol bind:this={list} bind:clientWidth={width} onscroll={measure}>
      {#each slots as { position, card, marks: here } (position)}
        <li class={['slot', choice && 'open', (here.length || (live && spot === position)) && 'marked']}>
          {#each here as mark (mark.label)}
            <div
              class={[
                'mark', mark.chip && 'chip', verdict(mark) === false && 'wrong',
                song ? verdict(mark) !== null && 'judged' : 'landing',
              ]}
            >
              <span class="icon" aria-hidden="true">{verdict(mark) === null ? '?' : verdict(mark) ? '✓' : '✕'}</span>
              <span>{mark.label}</span>
              {#if verdict(mark) !== null}<span class="hidden">{verdict(mark) ? 'správne' : 'nesprávne'}</span>{/if}
            </div>
          {:else}
            {#if choice && selected === position}
              <button
                type="button"
                class={['ghost', choice === 'žetón' && 'token', drag?.moved && 'lifted']}
                aria-label="Tvoj výber: {accusative} {describe(cards, position)}. Šípkami ho posunieš, klávesom Escape vrátiš."
                onpointerdown={grab}
                onkeydown={nudge}
                {@attach keepFocus}
              >
                <span class="icon" aria-hidden="true">?</span>
              </button>
            {:else if choice}
              <button
                type="button"
                class="place"
                style:--order={position}
                aria-label="Položiť {accusative} {describe(cards, position)}"
                onclick={() => (selected = position)}
              >
                <span class="plus">+</span>
              </button>
            {:else if live && spot === position}
              <div class="ghost live">
                <span class="icon" aria-hidden="true">?</span>
                <span>{live.label}</span>
              </div>
            {/if}
          {/each}
        </li>
        {#if song && songAt === position}{@render row(song, true)}{/if}
        {#if card}{@render row(card, false)}{/if}
      {/each}
    </ol>
    <p class="end newer">novšie</p>
    {#if scrollable}
      <div
        class="bar"
        aria-hidden="true"
        onpointerdown={holdBar}
        onpointermove={slideBar}
        onpointerup={() => (hold = null)}
        onpointercancel={() => (hold = null)}
      >
        <div class="thumb" style:left="{(100 * view.left) / view.full}%" style:width="{(100 * view.width) / view.full}%"></div>
      </div>
    {/if}
  </div>
</div>

<!-- mimo osi: position fixed by sa v nej v starších prehliadačoch počítalo od osi, nie od okna -->
{#if drag?.moved}
  <div
    class={['held', choice === 'žetón' && 'token']}
    style:left="{drag.x}px"
    style:top="{drag.y}px"
    aria-hidden="true"
    bind:this={held}
  >?</div>
{/if}
{#if choice || live}
  <div class={['flyer', choice === 'žetón' && 'token']} aria-hidden="true" bind:this={flyer}><span class="icon">?</span></div>
{/if}

<style>
  /* Úzka os ide zhora nadol, široká zľava doprava. Rozhoduje miesto, nie druh zariadenia. */
  .axis {
    container-type: inline-size;
    display: grid;
    gap: 0.75rem;
    --slot: var(--resin);
    --toward-axis: 0.625rem;
  }
  .for-token {
    --slot: var(--jay);
  }
  .board {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
    padding: 0 0.75rem;
    border-radius: 1rem;
    background: color-mix(in srgb, #000 16%, var(--spruce));
    isolation: isolate;
  }
  ol {
    position: relative; /* polohy kartičiek (offsetLeft) sa merajú od nej */
    display: flex;
    flex-direction: column;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Pri dlhej zvislej osi držia oba smery na okrajoch obrazovky, kartičky sa posúvajú popod ne. */
  .end {
    position: sticky;
    z-index: 2;
    top: 0;
    bottom: 0;
    margin: 0 -0.75rem;
    padding: 0.5rem 1rem;
    border-radius: 1rem;
    background: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  /* pod osou býva prilepený pás s tlačidlom */
  .axis:has(~ :global(.actions)) .newer {
    bottom: calc(4rem + max(0.75rem, env(safe-area-inset-bottom)));
  }
  /* staršie do tepla, novšie do chladna, iba náznakom */
  .older {
    color: #cbb491;
  }
  .newer {
    color: #93bccb;
  }
  .older::before {
    content: '↑ ';
  }
  .newer::before {
    content: '↓ ';
  }

  .card {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.75rem;
    padding: 0.4rem 0.75rem;
    border-radius: 0.75rem;
    background: var(--spruce-light);
  }
  .year {
    flex: none;
    width: 3.25rem;
    font-size: 1.375rem;
    font-weight: 800;
    line-height: 1.2;
    text-align: center;
    color: var(--resin);
  }
  .song {
    display: grid;
    min-width: 0;
    font-size: 0.9375rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .fresh {
    position: relative;
    z-index: 1; /* pri presune ide ponad ostatné */
    margin-bottom: 0.5rem;
    background: var(--lichen);
    color: var(--spruce);
  }
  .fresh .year {
    color: inherit;
  }

  /* medzera medzi kartičkami, cez ktorú prechádza čiara osi */
  .slot {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0.5rem;
  }
  .slot::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 2.3125rem;
    width: 2px;
    background: var(--moss);
    opacity: 0.5;
  }
  .open::before,
  .marked::before {
    display: none;
  }
  .slot > * {
    position: relative;
  }
  .place {
    display: flex;
    align-items: center;
    min-height: 2.75rem;
    margin: 0.3125rem 0;
    padding: 0 0.75rem 0 1.3125rem;
    border: 0;
    background: color-mix(in srgb, var(--moss) 9%, transparent);
  }
  .plus,
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 1.875rem;
    height: 1.875rem;
    font-weight: 800;
    line-height: 1;
  }
  .plus {
    color: var(--slot);
    font-size: 1.375rem;
    font-weight: 600;
  }
  .place:hover {
    background: color-mix(in srgb, var(--slot) 16%, transparent);
  }
  .icon {
    border-radius: 0.375rem;
    background: var(--resin);
    color: var(--spruce);
  }

  .mark {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.75rem;
    padding: 0 0.75rem 0 1.4375rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .chip .icon {
    border-radius: 50%;
    background: var(--jay);
  }
  .wrong {
    opacity: 0.75;
  }

  .ghost {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    margin: 0.375rem 0;
    padding: 0.4rem 0.75rem 0.4rem 1.3125rem;
    border: 2px solid var(--resin);
    background: var(--resin);
    color: var(--spruce);
    text-align: left;
    cursor: grab;
    touch-action: none; /* prst kartičku ťahá, nie posúva stránku */
    user-select: none;
  }
  /* na osi zaberie presne toľko ako voľné miesto, aby sa pri výbere nič neposunulo */
  .ghost:not(.tray) {
    min-height: 2.75rem;
    margin-block: 0.3125rem;
    padding-block: 0;
    scroll-margin-block: 3rem 8rem; /* kraje zakrývajú prilepené popisy a tlačidlo */
  }
  .ghost .icon,
  .flyer .icon {
    background: var(--spruce);
    color: var(--resin);
  }
  .ghost.token {
    border-color: var(--jay);
    background: var(--jay);
  }
  .ghost.token .icon,
  .flyer.token .icon {
    border-radius: 50%;
    color: var(--jay);
  }
  .ghost.lifted {
    border-style: dashed;
    border-color: var(--spruce);
    cursor: grabbing;
  }
  .tray {
    min-height: 4.125rem;
    margin: 0;
    border-radius: 0.75rem;
  }
  .tray:not(.ghost) {
    background: color-mix(in srgb, var(--moss) 9%, transparent);
  }
  .held {
    position: fixed;
    z-index: 10;
    display: grid;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    margin: -4.75rem 0 0 -1.75rem; /* nad prstom, aby ju bolo vidieť */
    border: 3px solid var(--spruce);
    border-radius: 0.75rem;
    background: var(--resin);
    color: var(--spruce);
    font-size: 1.75rem;
    font-weight: 800;
    pointer-events: none;
  }
  .held.token {
    border-radius: 50%;
    background: var(--jay);
  }
  .live {
    border-radius: 0.75rem;
    font-weight: 700;
    cursor: default;
    touch-action: auto;
    overflow-wrap: anywhere;
  }
  /* kým druhý hráč háda, kartička žije aj vtedy, keď ňou práve nehýbe */
  .live .icon {
    animation: think 1.4s ease-in-out infinite;
  }
  @keyframes think {
    50% {
      opacity: 0.45;
    }
  }
  /* miesto pre kartičku je pripravené vopred, aby obsah pod osou neposkočil */
  .watching ol:not(:has(.live)) {
    padding-bottom: 2.875rem;
  }
  .flyer {
    position: absolute;
    z-index: 10;
    visibility: hidden; /* ukáže ju iba prelet */
    border-radius: 0.75rem;
    background: var(--resin);
    box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.45);
    font-weight: 700;
    pointer-events: none;
  }
  .flyer.token {
    background: var(--jay);
  }
  .flyer .icon {
    position: absolute;
    translate: -50% -50%;
  }

  @media (prefers-reduced-motion: no-preference) {
    .hint .ghost.tray {
      animation: nudge 1.8s ease-in-out infinite;
    }
    .place {
      animation: appear 0.2s ease-out;
    }
    .hint .place {
      animation:
        appear 0.2s ease-out,
        glow 1.8s ease-in-out calc(0.35s + var(--order) * 0.12s) infinite;
    }
    .landing {
      animation: land 0.6s 0.3s cubic-bezier(0.3, 1.4, 0.5, 1) backwards;
    }
    .tray.live {
      animation: hover 2.6s ease-in-out infinite;
    }
    .judged {
      transition: opacity 0.25s;
    }
    .judged .icon {
      animation: pop 0.25s ease-out;
    }
  }
  @keyframes nudge {
    50% {
      transform: translateY(var(--toward-axis));
    }
  }
  /* druhý hráč ešte len rozmýšľa, kam s ňou */
  @keyframes hover {
    0%,
    100% {
      transform: translateX(-0.375rem) rotate(-0.6deg);
    }
    50% {
      transform: translateX(0.375rem) rotate(0.6deg);
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  @keyframes glow {
    40% {
      background-color: color-mix(in srgb, var(--slot) 20%, transparent);
    }
    80% {
      background-color: color-mix(in srgb, var(--moss) 9%, transparent);
    }
  }
  @keyframes land {
    from {
      opacity: 0;
      transform: translateY(-2rem) scale(1.25);
    }
  }
  @keyframes pop {
    from {
      transform: scale(0.5);
    }
    60% {
      transform: scale(1.25);
    }
  }

  @container (min-width: 44rem) {
    .board {
      position: relative;
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0.5rem;
      padding: 0.75rem 1rem 1.5rem; /* dole je miesto na posuvník, aby os pri ňom neposkočila */
    }
    .bar {
      position: absolute;
      inset: auto 1rem 0;
      height: 1.5rem;
      cursor: pointer;
      touch-action: none;
    }
    .bar::before,
    .thumb {
      content: '';
      position: absolute;
      top: 0.5rem;
      height: 0.5rem;
      border-radius: 0.25rem;
    }
    .bar::before {
      width: 100%;
      background: rgb(0 0 0 / 0.25);
    }
    .thumb {
      background: var(--moss);
    }
    .bar:hover .thumb {
      background: var(--lichen);
    }
    ol {
      grid-column: 1 / -1;
      flex-direction: row;
      justify-content: safe center;
      align-items: stretch;
      min-height: 10.5rem;
      padding: 0.3125rem; /* miesto na rámik vybranej kartičky */
      overflow-x: auto;
      scrollbar-width: none; /* nahrádza ho .bar */
      scroll-padding-inline: 8rem; /* pri vybranom mieste vidno aj susednú kartičku */
    }
    .watching ol:not(:has(.live)) {
      padding-bottom: 0.3125rem;
    }
    /* popisy koncov idú nad os, jeden vľavo a druhý vpravo */
    .end {
      position: static;
      margin: 0;
      padding: 0 0.25rem;
    }
    .newer {
      grid-area: 1 / 2;
    }
    .older::before {
      content: '← ';
    }
    .newer::before {
      content: none;
    }
    .newer::after {
      content: ' →';
    }
    .tray {
      grid-row: 2;
      justify-self: center;
      width: auto;
      min-width: 7rem; /* rovnako široké plné aj prázdne */
      min-height: 3.5rem;
      justify-content: center;
      padding-inline: 1rem;
      --toward-axis: -0.375rem; /* tu je kartička pod osou */
    }

    .card {
      flex: 1 1 0;
      flex-direction: column;
      justify-content: center;
      gap: 0.5rem;
      min-width: 7.5rem; /* keď sa toľko nezmestí, os sa posúva */
      max-width: 13rem;
      padding: 0.75rem 0.5rem;
      text-align: center;
    }
    .fresh {
      margin: 0 0.75rem 0 0;
    }
    .year {
      width: auto;
      font-size: 2.25rem;
    }
    .song {
      gap: 0.25rem;
      overflow-wrap: break-word;
      text-wrap: balance;
    }

    .slot {
      flex: none;
      justify-content: center;
      min-width: 0.75rem;
    }
    /* voľné miesta sa roztiahnu, keď je kartičiek málo */
    .open {
      flex: 0.5 1 2.25rem;
      min-width: min-content;
      max-width: 8rem;
    }
    .slot::before {
      inset: calc(50% - 1px) 0 auto 0;
      width: auto;
      height: 2px;
    }
    .place {
      flex: 1;
      justify-content: center;
      width: auto;
      min-width: 2.75rem;
      margin: 0 0.1875rem;
      padding: 0;
    }
    .plus {
      width: 1.5rem;
      height: 1.5rem;
    }
    .ghost:not(.tray),
    .mark {
      flex-direction: column;
      justify-content: center;
      gap: 0.5rem;
      width: auto;
      min-width: 7rem;
      margin: 0 0.1875rem;
      padding: 0.5rem;
      text-align: center;
    }
    .ghost:not(.tray) {
      flex: 1;
      min-height: 0;
      margin-block: 0;
      scroll-margin-block: 0;
    }
    .mark {
      min-width: 5.5rem;
    }
  }
</style>
