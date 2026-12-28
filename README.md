# Letokruhy

Rodinná hudobná hra do prehliadača. Hrá ukážka pesničky a hráč na ťahu ju zaradí na svoju časovú os. Každý hrá na vlastnom mobile, spolu v jednej miestnosti alebo na diaľku.

## Pravidlá

1. Každý začína jednou náhodnou kartičkou s rokom a dvoma žetónmi. Hráči sa striedajú po ťahoch.
2. Hráč na ťahu počuje pesničku bez názvu a roku, vyberie jej miesto na svojej osi a potvrdí polohu.
3. Ak pritom správne napíše interpreta aj názov, získa ďalší žetón, aj keď poloha nesedí. Diakritika a drobné preklepy neprekážajú, pri interpretovi stačí priezvisko.
4. Kto má žetón, môže 20 sekúnd oponovať: položí ho na iné miesto osi hráča na ťahu. Na jedno miesto sa zmestí jeden žetón.
5. Skladba sa odhalí. Ak poloha sedí, kartička ostane hráčovi na ťahu. Ak nie, získa ju na svoju os ten, kto mal žetón na správnom mieste. Inak prepadá. Kto oponoval správne, tomu žetón ostane, ostatným sa minie.
6. Vyhráva, kto má prvý na osi 10 kartičiek vrátane začiatočnej. Počet sa dá pri založení hry zmeniť.

Pri rovnakom roku platí miesto pred aj za. Keď nikto iný nemá žetón, skladba sa odhalí hneď.

## Stav

- [x] kostra stránky: prihlásenie, založenie hry, pripojenie kódom alebo QR, zoznam hráčov
- [x] databáza a pravidlá hry
- [x] samotná hra: prehrávanie, časová os, oponovanie, odhalenie, výsledky
- [ ] vyskúšanie so skutočným Supabase a na skutočných mobiloch
- [ ] skript na prípravu MP3: 35-sekundové ukážky, kontrola rokov cez MusicBrainz, nahratie

## Ako to funguje

| Časť | Technológia |
| --- | --- |
| Stránka | Svelte, TypeScript, Vite; beží na GitHub Pages |
| Pravidlá hry a zoznam skladieb | funkcie v Supabase Postgres |
| Synchronizácia mobilov | Supabase Realtime |
| Ukážky | súkromný priečinok `snippets` v Supabase Storage |
| Prihlásenie | jeden spoločný rodinný účet, každý si potom zvolí meno |

Prehliadač nemá prístup k názvom ani rokom skladieb. Polohu aj tipovaný názov vyhodnocuje databáza a skladbu pošle až po odhalení. Celé to je v súbore [0001_letokruhy.sql](supabase/migrations/0001_letokruhy.sql).

## Prvé nastavenie

### 1. Projekt v Supabase

1. Na [supabase.com](https://supabase.com) sa zaregistruj a založ nový projekt v bezplatnom pláne, región zvoľ v Európe.
2. Heslo k databáze si ulož do správcu hesiel. Hra ho nepotrebuje.
3. Ak sa pri zakladaní zobrazí voľba **Enable Data API**, nechaj ju zapnutú. **Automatically expose new tables** môže byť vypnuté, databáza si prístupy nastaví sama.

### 2. Databáza

1. Otvor **SQL Editor**, vlož celý obsah súboru `supabase/migrations/0001_letokruhy.sql` a spusti ho. Spúšťa sa iba raz.
2. Skontroluj, že v **Table Editor** pribudli tabuľky `songs` a `rooms` a v **Storage** súkromný priečinok `snippets`.
3. Na vyskúšanie bez hudby spusti rovnako aj `supabase/skusobne-skladby.sql`.

### 3. Rodinný účet

1. V **Authentication**, v nastaveniach prihlasovania, vypni **Allow new users to sign up**. Vypnuté musí byť aj **Allow anonymous sign-ins**. Inak by sa k hre dostal ktokoľvek.
2. V **Authentication → Users** pridaj jedného používateľa s dlhším heslom a označ jeho e-mail ako potvrdený (*Auto Confirm User*).
3. E-mail bude viditeľný v kóde stránky, nepouži preto svoj osobný.

### 4. GitHub

1. V **Settings → Secrets and variables → Actions → Variables** pridaj cez **New repository variable**:

| Názov | Hodnota |
| --- | --- |
| `SUPABASE_URL` | adresa projektu `https://….supabase.co`, je v okne **Connect** |
| `SUPABASE_KEY` | verejný kľúč `sb_publishable_…`, je v okne **Connect** alebo v **Settings → API Keys** |
| `FAMILY_EMAIL` | e-mail rodinného účtu |

2. Keď je kód na GitHube, v **Settings → Pages** nastav pri **Source** možnosť **GitHub Actions**.
3. V záložke **Actions** otvor **Nasadenie** a spusti ho cez **Run workflow**. To isté sprav po každej zmene premenných.

Po každej zmene vo vetve `main` sa stránka otestuje a nasadí sama.

**Do repozitára nikdy nepatrí** hudba, rodinné heslo ani tajný kľúč Supabase (*secret*, *service_role*).

Bezplatný projekt Supabase sa po týždni bez používania uspí. Pred hraním ho skontroluj a prípadne obnov v administrácii.

## Vývoj

```sh
npm install
cp .env.example .env.local   # doplň tie isté tri hodnoty
npm run dev
npm test                     # pravidlá hry, netreba Supabase ani Docker
npm run check                # kontrola typov
```
