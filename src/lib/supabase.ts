import { createClient } from '@supabase/supabase-js'

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: key, VITE_FAMILY_EMAIL } = import.meta.env

export const configured = Boolean(url && key)
export const familyEmail = VITE_FAMILY_EMAIL ?? ''

// Bez nastavenia sa klient nepoužije, App ukáže návod.
export const supabase = createClient(url || 'http://localhost', key || 'chyba')
