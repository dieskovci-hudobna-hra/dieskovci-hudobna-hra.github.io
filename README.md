# Letokruhy

Rodinná hudobná hra do prehliadača. Hrá ukážka pesničky a hráč na ťahu ju zaradí na svoju časovú os. Každý hrá na vlastnom mobile, spolu v jednej miestnosti alebo na diaľku.

## Pravidlá

1. Každý začína jednou náhodnou kartičkou s rokom a dvoma žetónmi. Hráči sa striedajú po ťahoch.
2. Hráč na ťahu počuje pesničku bez názvu a roku, vyberie jej miesto na svojej osi a potvrdí polohu.
3. Ak pritom správne napíše interpreta aj názov, získa ďalší žetón, aj keď poloha nesedí. Na diakritike, interpunkcii a drobných chybách nezáleží (`Britny Spirs`, `Koldplay`), pri interpretovi stačí priezvisko. Keď hra odpoveď neuzná, môže ju hneď po odhalení uznať ktorýkoľvek spoluhráč.
4. Ak sa hráčovi na ťahu pesnička nepáči, môže ju za žetón preskočiť a v tom istom ťahu hádať inú. Keď sa pesnička nenačíta a potvrdia to všetci hráči, vymení sa zadarmo.
5. Kto má žetón, môže 20 sekúnd oponovať: položí ho na iné miesto osi hráča na ťahu. Na jedno miesto sa zmestí jeden žetón.
6. Skladba sa odhalí. Ak poloha sedí, kartička ostane hráčovi na ťahu. Ak nie, získa ju na svoju os ten, kto mal žetón na správnom mieste. Inak prepadá. Kto oponoval správne, tomu žetón ostane, ostatným sa minie.
7. Vyhráva, kto má prvý na osi 10 kartičiek vrátane začiatočnej. Počet sa dá pri založení hry zmeniť.

Pri rovnakom roku platí miesto pred aj za. Keď nikto iný nemá žetón, skladba sa odhalí hneď.

## Stav

- [x] kostra stránky: prihlásenie, založenie hry, pripojenie kódom alebo QR, zoznam hráčov
- [x] databáza a pravidlá hry
- [x] samotná hra: prehrávanie, časová os, oponovanie, odhalenie, výsledky
- [x] skript na prípravu MP3: 35-sekundové ukážky, kontrola rokov cez MusicBrainz, nahratie

## Ako to funguje

| Časť | Technológia |
| --- | --- |
| Stránka | Svelte, TypeScript, Vite; beží na GitHub Pages |
| Pravidlá hry a zoznam skladieb | funkcie v Supabase Postgres |
| Synchronizácia mobilov | Supabase Realtime |
| Ukážky | súkromný priečinok `snippets` v Supabase Storage |
| Prihlásenie | jeden spoločný rodinný účet, každý si potom zvolí meno |

Prehliadač nemá prístup k názvom ani rokom skladieb. Polohu aj tipovaný názov vyhodnocuje databáza a skladbu pošle až po odhalení. Celé to je v priečinku [supabase/migrations](supabase/migrations).

## Pridávanie hudby

Treba Node.js a FFmpeg. Používaj iba hudbu, ktorú máš legálne, napríklad z vlastných CD alebo kúpené MP3.

1. V Supabase v **Settings → API Keys** skopíruj tajný kľúč `sb_secret_…` a ulož ho do súboru `.env.hudba` v priečinku projektu. Git tento súbor ignoruje, nikomu ho neposielaj:

   ```sh
   SUPABASE_URL=https://xxxxxxxx.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_xxxxxxxx
   ```

2. Hudobné súbory daj do priečinka `hudba/`. Najlepší názov je `Interpret - Názov.mp3` alebo `1985 - Interpret - Názov.mp3`, inak sa použijú značky v súbore.
3. Spusti `npm run hudba`. Skladby, ktoré už v hre sú, sa spárujú samy. Pri nových sa rok porovná s MusicBrainz.
4. Otvor `hudba/zoznam.csv` v tabuľkovom editore. Pri riadkoch `skontroluj` over údaje a stav prepíš na `ok`. Stĺpec `zaciatok` je sekunda, od ktorej sa ukážka strihá.
5. Spusti `npm run hudba:nahraj`. Nahrajú sa iba riadky so stavom `ok`, prerušené nahrávanie stačí spustiť znova.

Inú ukážku tej istej skladby nahráš tak, že zmeníš `zaciatok` a stav vrátiš na `ok`.

## Vývoj

```sh
npm install
cp .env.example .env.local   # doplň adresu projektu, verejný kľúč a e-mail
npm run dev
npm test                     # pravidlá hry, netreba Supabase ani Docker
npm run check                # kontrola typov
```

Keď v `supabase/migrations/` pribudne nový súbor, treba ho spustiť v Supabase skôr, než sa nasadí nová verzia stránky.
