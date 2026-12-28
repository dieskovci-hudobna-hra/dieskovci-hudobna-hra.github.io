-- Skladby bez hudby na vyskúšanie hry na mobiloch, kým nie sú nahraté MP3.
-- Hra pri nich ukáže "Pesničku sa nepodarilo načítať", všetko ostatné funguje.
-- Pred hraním naostro ich zmaž:
--   delete from public.songs where audio_path like 'skuska-%';

insert into public.songs (artist, title, year, audio_path)
select artist, title, year, 'skuska-' || gen_random_uuid() || '.mp3'
from (values
  ('The Rolling Stones', '(I Can''t Get No) Satisfaction', 1965),
  ('The Beatles', 'Hey Jude', 1968),
  ('John Lennon', 'Imagine', 1971),
  ('Queen', 'Bohemian Rhapsody', 1975),
  ('ABBA', 'Dancing Queen', 1976),
  ('Gloria Gaynor', 'I Will Survive', 1978),
  ('Survivor', 'Eye of the Tiger', 1982),
  ('Toto', 'Africa', 1982),
  ('Eurythmics', 'Sweet Dreams (Are Made of This)', 1983),
  ('Bon Jovi', 'Livin'' on a Prayer', 1986),
  ('Rick Astley', 'Never Gonna Give You Up', 1987),
  ('Nirvana', 'Smells Like Teen Spirit', 1991),
  ('Elán', 'Voda, čo ma drží nad vodou', 1997),
  ('Britney Spears', '...Baby One More Time', 1998),
  ('Cher', 'Believe', 1998),
  ('Eminem', 'Lose Yourself', 2002),
  ('OutKast', 'Hey Ya!', 2003),
  ('Coldplay', 'Viva la Vida', 2008),
  ('Adele', 'Rolling in the Deep', 2010),
  ('Gotye', 'Somebody That I Used to Know', 2011),
  ('Pharrell Williams', 'Happy', 2013),
  ('Luis Fonsi', 'Despacito', 2017),
  ('Ed Sheeran', 'Shape of You', 2017),
  ('The Weeknd', 'Blinding Lights', 2019)
) as s (artist, title, year);
