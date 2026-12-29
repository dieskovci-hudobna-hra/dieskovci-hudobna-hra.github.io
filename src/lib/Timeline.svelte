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
  import { onMount, tick } from 'svelte'

  let {
    cards,
    marks = [],
    song = null,
    songAt = 0,
    choice = null,
    selected = $bindable(null),
  }: {
    cards: Card[]
    marks?: Mark[]
    /** odhalená skladba a miesto, kam patrí */
    song?: Song | null
    songAt?: number
    /** čo hráč práve ukladá; null, ak si os iba pozerá */
    choice?: 'kartička' | 'žetón' | null
    selected?: number | null
  } = $props()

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
    const passed = [...list.querySelectorAll('[data-card]')].filter((element) => {
      const box = element.getBoundingClientRect()
      return row ? box.left + box.width / 2 < x : box.top + box.height / 2 < y
    }).length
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
    if (next >= 0 && next <= cards.length) await choose(next)
  }

  async function choose(position: number) {
    selected = position
    await tick()
    list.querySelector('.ghost')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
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
    void [width, cards, selected, marks, song]
    measure()
  })

  // Os začne pri tom, čo je na nej nové: pri odhalenej pesničke alebo pri tipe hráča.
  onMount(() => {
    const target = list.querySelector('.fresh') ?? list.querySelector('.mark')
    if (!target) return
    const middle = (element: Element) => {
      const box = element.getBoundingClientRect()
      return box.left + box.width / 2
    }
    list.scrollLeft += middle(target) - middle(list)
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
  class={['axis', choice === 'žetón' && 'for-token']}
  role="group"
  aria-label="Časová os"
  bind:this={axis}
  onpointermove={move}
  onpointerup={() => (drag = null)}
  onpointercancel={() => (drag = null)}
>
  {#if choice && selected === null}
    <button
      type="button"
      class={['ghost', 'tray', choice === 'žetón' && 'token', drag?.moved && 'lifted']}
      tabindex="-1"
      bind:this={tray}
      onpointerdown={grab}
      onclick={() => {}}
    >
      <span class="icon" aria-hidden="true">?</span>
      <span>Potiahni {accusative} na os alebo ťukni na miesto</span>
    </button>
  {:else if choice}
    <!-- prázdne miesto, kam sa dá kartička potiahnuť späť; os vďaka nemu pri výbere neposkočí -->
    <div class="tray"></div>
  {/if}

  <div class="board" bind:this={board}>
    <p class="end older">staršie</p>
    <ol bind:this={list} bind:clientWidth={width} onscroll={measure}>
      {#each slots as { position, card, marks: here } (position)}
        <li class={['slot', choice && 'open', here.length && 'marked']}>
          {#each here as mark (mark.label)}
            <div class={['mark', mark.chip && 'chip', mark.correct === false && 'wrong']}>
              <span class="icon" aria-hidden="true">{mark.correct === null ? '?' : mark.correct ? '✓' : '✕'}</span>
              <span>{mark.label}</span>
              {#if mark.correct !== null}<span class="hidden">{mark.correct ? 'správne' : 'nesprávne'}</span>{/if}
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
                <span>{describe(cards, position)}</span>
              </button>
            {:else if choice}
              <button
                type="button"
                class="place"
                aria-label="Položiť {accusative} {describe(cards, position)}"
                onclick={() => choose(position)}
              >
                <span class="plus">+</span>
              </button>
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

  {#if drag?.moved}
    <div class={['held', choice === 'žetón' && 'token']} style:left="{drag.x}px" style:top="{drag.y}px" aria-hidden="true">?</div>
  {/if}
</div>

<style>
  /* Úzka os ide zhora nadol, široká zľava doprava. Rozhoduje miesto, nie druh zariadenia. */
  .axis {
    container-type: inline-size;
    display: grid;
    gap: 0.75rem;
    --slot: var(--resin);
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
    z-index: 1;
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
  .ghost .icon {
    background: var(--spruce);
    color: var(--resin);
  }
  .ghost.token {
    border-color: var(--jay);
    background: var(--jay);
  }
  .ghost.token .icon {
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
  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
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
      min-width: 27rem; /* rovnako široké plné aj prázdne */
      min-height: 3.5rem;
      justify-content: center;
      padding-inline: 1rem;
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
    }
    .mark {
      min-width: 5.5rem;
    }
  }
</style>
