<script lang="ts" module>
  export interface Mark {
    position: number
    label: string
    /** žetón oponenta, inak kartička hráča na ťahu */
    chip: boolean
    /** null, kým sa skladba neodhalí */
    correct: boolean | null
  }
</script>

<script lang="ts">
  import type { Card, Song } from './game.svelte'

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

  function place(position: number) {
    const before = cards[position - 1]?.year
    const after = cards[position]?.year
    if (before && after) return `medzi ${before} a ${after}`
    if (after) return `pred ${after}`
    return before ? `za ${before}` : 'na prázdnu os'
  }
</script>

{#snippet row(card: Song, fresh: boolean)}
  <div class={['card', fresh && 'fresh']}>
    <span class="year">{card.year}</span>
    <span class="song"><strong>{card.title}</strong>{card.artist}</span>
  </div>
{/snippet}

<ol>
  {#each slots as { position, card, marks: here } (position)}
    <li>
      {#each here as mark (mark.label)}
        <div class={['mark', mark.chip && 'chip', mark.correct === false && 'wrong']}>
          <span class="icon" aria-hidden="true">{mark.correct === null ? '?' : mark.correct ? '✓' : '✕'}</span>
          {mark.label}
          {#if mark.correct !== null}<span class="hidden">{mark.correct ? 'správne' : 'nesprávne'}</span>{/if}
        </div>
      {:else}
        {#if choice}
          <button
            type="button"
            class={['slot', selected === position && 'chosen']}
            aria-pressed={selected === position}
            aria-label="Položiť {choice === 'žetón' ? 'žetón' : 'kartičku'} {place(position)}"
            onclick={() => (selected = position)}
          >
            {#if selected === position}
              {choice === 'žetón' ? 'Sem dávam žetón' : 'Sem patrí pesnička'}
            {:else}
              <span class="plus">+</span>
            {/if}
          </button>
        {/if}
      {/each}
      {#if song && songAt === position}{@render row(song, true)}{/if}
      {#if card}{@render row(card, false)}{/if}
    </li>
  {/each}
</ol>

<style>
  ol {
    position: relative;
    display: grid;
    gap: 0.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* samotná os prechádza stredom letopočtov */
  ol::before {
    content: '';
    position: absolute;
    inset: 0.5rem auto 0.5rem 2.375rem;
    width: 2px;
    background: var(--moss);
    opacity: 0.6;
  }
  li {
    position: relative;
    display: grid;
    gap: 0.375rem;
  }
  li:empty {
    display: none;
  }
  .card,
  .mark,
  .slot {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.75rem;
    border-radius: 0.75rem;
  }
  .card {
    padding: 0.4rem 0.75rem;
    background: var(--spruce-light);
  }
  .year {
    flex: none;
    width: 3.25rem;
    font-size: 1.375rem;
    font-weight: 800;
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
    background: var(--lichen);
    color: var(--spruce);
  }
  .fresh .year {
    color: inherit;
  }
  .mark {
    padding: 0.25rem 0.75rem 0.25rem 1.5rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 1.875rem;
    height: 1.875rem;
    border-radius: 0.375rem;
    background: var(--resin);
    color: var(--spruce);
    font-weight: 800;
  }
  .chip .icon {
    border-radius: 50%;
    background: var(--jay);
  }
  .wrong {
    color: var(--moss);
  }
  .slot {
    justify-content: flex-start;
    padding: 0 0.75rem 0 1.5rem;
    border: 0;
    text-align: left;
  }
  .plus {
    display: grid;
    place-items: center;
    width: 1.875rem;
    height: 1.875rem;
    border: 2px solid var(--moss);
    border-radius: 50%;
    background: var(--spruce);
    font-size: 1.25rem;
    line-height: 1;
  }
  .chosen {
    padding-left: 1.25rem;
    background: var(--resin);
    color: var(--spruce);
  }
  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
