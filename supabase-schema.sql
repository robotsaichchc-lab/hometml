-- ============================================================
-- HOMETML — schema do banco para o Supabase (Postgres)
-- Cole tudo isto no Supabase: painel → SQL Editor → New query → Run.
-- Pode rodar de novo sem medo (usa IF NOT EXISTS / ON CONFLICT).
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  id             BIGSERIAL PRIMARY KEY,
  username       TEXT NOT NULL,
  username_lower TEXT UNIQUE NOT NULL,
  password_hash  TEXT NOT NULL,
  bio            TEXT DEFAULT '',
  status         TEXT DEFAULT '',
  coins          INTEGER DEFAULT 100,
  is_admin       INTEGER DEFAULT 0,
  infinite       INTEGER DEFAULT 0,
  theme          TEXT DEFAULT '',
  banned         INTEGER DEFAULT 0,
  muted          INTEGER DEFAULT 0,
  created_at     BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
  id          BIGSERIAL PRIMARY KEY,
  owner_id    BIGINT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT DEFAULT '',
  category    TEXT DEFAULT 'Casual',
  emoji       TEXT DEFAULT '🎮',
  grad        INTEGER DEFAULT 0,
  kind        TEXT DEFAULT 'showcase',  -- 'html' | 'zip' | 'showcase' | 'other'
  filename    TEXT,                     -- caminho no Supabase Storage (ex.: games/abc/jogo.html)
  entry       TEXT DEFAULT '',          -- arquivo inicial (index.html) para jogos em ZIP
  plays       INTEGER DEFAULT 0,
  featured    INTEGER DEFAULT 0,
  pinned      INTEGER DEFAULT 0,
  created_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id BIGINT NOT NULL,
  game_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE IF NOT EXISTS purchases (
  user_id BIGINT NOT NULL,
  item_id TEXT NOT NULL,
  PRIMARY KEY (user_id, item_id)
);

CREATE TABLE IF NOT EXISTS ratings (
  user_id BIGINT NOT NULL,
  game_id BIGINT NOT NULL,
  stars   INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         BIGSERIAL PRIMARY KEY,
  game_id    BIGINT NOT NULL,
  user_id    BIGINT NOT NULL,
  body       TEXT NOT NULL,
  parent_id  BIGINT DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS comment_likes (
  user_id    BIGINT NOT NULL,
  comment_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, comment_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  requester_id BIGINT NOT NULL,
  addressee_id BIGINT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'accepted'
  created_at   BIGINT NOT NULL,
  PRIMARY KEY (requester_id, addressee_id)
);

CREATE TABLE IF NOT EXISTS chat (
  id         BIGSERIAL PRIMARY KEY,
  game_id    BIGINT NOT NULL,
  user_id    BIGINT NOT NULL,
  body       TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_games_owner   ON games(owner_id);
CREATE INDEX IF NOT EXISTS idx_comments_game ON comments(game_id);
CREATE INDEX IF NOT EXISTS idx_chat_game     ON chat(game_id, id);
CREATE INDEX IF NOT EXISTS idx_ratings_game  ON ratings(game_id);

-- ============================================================
-- Chat em tempo real (Supabase Realtime)
-- O navegador escuta INSERT/DELETE nesta tabela. Leitura liberada;
-- escrever/apagar só pela API (que checa silenciado/banido).
-- ============================================================
ALTER TABLE chat ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='chat' AND policyname='chat_select_all') THEN
    CREATE POLICY chat_select_all ON chat FOR SELECT USING (true);
  END IF;
END $$;
ALTER TABLE chat REPLICA IDENTITY FULL;
DO $$ BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE chat;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

-- ============================================================
-- Dados de exemplo (só inserem se a tabela estiver vazia).
-- Senha de todas as contas demo: demo1234
-- ============================================================
INSERT INTO users (username, username_lower, password_hash, bio, coins, is_admin, created_at)
SELECT v.username, v.username_lower,
       '$2a$10$MPoLAg3gsQA2VpEy3VFH7OTAxV4Mr/mHjuapAw/PQigswA86s/Tq',
       'Criador(a) da comunidade HOMETML.', v.coins, v.is_admin,
       (EXTRACT(EPOCH FROM now())*1000)::bigint
FROM (VALUES
  ('HometmlTeam','hometmlteam',190,1),
  ('GuerraPix','guerrapix',190,0),
  ('VerdeVida','verdevida',230,0),
  ('SpeedKing','speedking',270,0),
  ('MuralhaForte','muralhaforte',310,0),
  ('FundoDaTerra','fundodaterra',350,0),
  ('ChefPro','chefpro',390,0),
  ('MarAberto','maraberto',430,0),
  ('AstroDev','astrodev',470,0),
  ('NoiteFria','noitefria',510,0),
  ('CalmaTotal','calmatotal',550,0),
  ('SabeTudo','sabetudo',590,0)
) AS v(username, username_lower, coins, is_admin)
WHERE NOT EXISTS (SELECT 1 FROM users);

INSERT INTO games (owner_id, title, description, category, emoji, grad, kind, plays, featured, created_at)
SELECT u.id, g.title, g.description, g.category, g.emoji, g.grad, 'showcase', g.plays,
       CASE WHEN g.plays > 4000 THEN 1 ELSE 0 END,
       (EXTRACT(EPOCH FROM now())*1000)::bigint
FROM (VALUES
  ('hometmlteam','Aventura Inicial','Um joguinho de demonstração da equipe HOMETML para começar sua coleção.','Aventura','🌟',0,4200),
  ('guerrapix','Batalha de Blocos','Monte sua base, recrute um esquadrão e domine a arena num combate em blocos cheio de ação.','Ação','⚔️',4,5121),
  ('verdevida','Fazenda Feliz','Plante, colha, crie animais e transforme um terreno abandonado na maior fazenda da região.','Simulação','🐮',2,2310),
  ('speedking','Corrida Maluca','Pegue o melhor carro, dispare pelas pistas e seja o primeiro a cruzar a linha de chegada.','Corrida','🏎️',1,1290),
  ('muralhaforte','Defesa do Castelo','Posicione torres, segure as ondas de inimigos e proteja o castelo até o último tijolo.','Estratégia','🏰',11,2010),
  ('fundodaterra','Mineração Pro','Cave fundo, encontre minérios raros, melhore suas ferramentas e fique rico.','Simulação','⛏️',6,1700),
  ('chefpro','Café da Esquina','Atenda clientes, monte o cardápio e faça seu cafezinho virar o ponto preferido da cidade.','Simulação','☕',7,1502),
  ('maraberto','Tesouro Pirata','Navegue por ilhas misteriosas, resolva pistas e desenterre o maior tesouro dos sete mares.','Aventura','🏴‍☠️',8,1108),
  ('astrodev','Salto Espacial','Pule entre plataformas flutuantes, desvie de meteoros e chegue ao fim da galáxia.','Plataforma','🚀',9,990),
  ('noitefria','Labirinto Sombrio','Encontre a saída de um labirinto escuro... mas você não está sozinho lá dentro.','Terror','🌑',5,678),
  ('calmatotal','Pesca Relax','Sente na beira do lago, jogue a linha e relaxe pescando peixes de todos os tipos.','Casual','🎣',5,320),
  ('sabetudo','Quiz Rápido','Responda perguntas de vários temas contra o relógio e prove que sabe de tudo.','Puzzle','🧠',10,540)
) AS g(owner_lower, title, description, category, emoji, grad, plays)
JOIN users u ON u.username_lower = g.owner_lower
WHERE NOT EXISTS (SELECT 1 FROM games);
