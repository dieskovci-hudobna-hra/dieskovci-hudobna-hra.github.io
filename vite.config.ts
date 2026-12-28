import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // relatívne cesty fungujú na GitHub Pages bez ohľadu na názov repozitára
  base: './',
  plugins: [svelte()],
  test: { include: ['supabase/tests/**/*.test.ts', 'scripts/**/*.test.ts'] },
})
