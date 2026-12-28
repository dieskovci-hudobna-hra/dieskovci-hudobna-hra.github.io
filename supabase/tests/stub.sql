-- Minimum zo Supabase, aby sa migrácia dala skúšať v obyčajnom Postgrese.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create publication supabase_realtime;
create schema storage;
create schema extensions;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant usage on schema public, storage to anon, authenticated, service_role;
grant select on storage.objects to anon, authenticated;
-- Supabase štandardne otvára nové tabuľky aj funkcie všetkým rolám API.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
