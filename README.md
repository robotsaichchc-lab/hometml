# HOMETML — versão Netlify + Supabase

Plataforma de jogos hospedada **de graça**: o site (frontend) fica no **Netlify**, e o **Supabase** cuida do banco de dados, dos arquivos dos jogos e do chat em tempo real. A API roda como uma **Netlify Function** (Express).

> Esta entrega é a **Etapa 1**: contas/login, navegação, jogos de exemplo, avaliações, comentários, loja, moedas, admin e amigos — tudo no ar. O **envio de jogos** (Etapa 2) e o **chat em tempo real** (Etapa 3) entram nas próximas etapas.

---

## Passo a passo (faça uma vez)

### 1) Criar o projeto no Supabase
1. Entre em [supabase.com](https://supabase.com) → **New project**.
2. Dê um nome, **escolha uma senha do banco** (anote essa senha!) e crie. Espere ~2 min.

### 2) Criar as tabelas
1. No projeto: menu lateral → **SQL Editor** → **New query**.
2. Abra o arquivo **`supabase-schema.sql`** deste projeto, copie **tudo** e cole no editor.
3. Clique em **Run**. Deve aparecer "Success". Isso cria as tabelas e os jogos/contas de exemplo (senha das contas demo: **demo1234**).

### 3) Criar o bucket de arquivos (já deixa pronto para a Etapa 2)
1. Menu lateral → **Storage** → **New bucket**.
2. Nome: **`games`**. Marque **Public bucket** (leitura pública). Crie.

### 4) Pegar as chaves do Supabase
Você vai precisar de 3 coisas (menu **Project Settings**, ícone de engrenagem):

| O que | Onde achar |
|---|---|
| **Project URL** (`https://xxxx.supabase.co`) | Settings → **API** → *Project URL* |
| **anon key** (chave pública) | Settings → **API** → *Project API keys* → **anon / public** |
| **Connection string** (banco) | Settings → **Database** → **Connection string** → aba **Transaction** (pooler, porta **6543**) |

> ⚠️ Use a string da aba **Transaction / pooler (porta 6543)** — é a recomendada para funções serverless. Ela tem o formato:
> `postgresql://postgres.xxxx:[SUA-SENHA]@aws-0-...pooler.supabase.com:6543/postgres`
> Troque `[SUA-SENHA]` pela senha do banco que você definiu no passo 1.

### 5) Subir o código para o GitHub
Na pasta deste projeto:
```bash
git init
git add .
git commit -m "HOMETML Netlify + Supabase"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/hometml.git
git push -u origin main
```
(Crie antes um repositório vazio em github.com/new.)

### 6) Criar o site no Netlify
1. Entre em [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project** → conecte o GitHub e escolha o repositório.
2. As configurações de build já vêm do `netlify.toml` (publish `public`, functions `netlify/functions`). É só seguir.

### 7) Configurar as variáveis de ambiente no Netlify
No site: **Site configuration → Environment variables → Add a variable**. Adicione:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | a Connection string do passo 4 (com a senha no lugar de `[SUA-SENHA]`) |
| `SUPABASE_URL` | o Project URL do passo 4 |
| `SUPABASE_ANON_KEY` | a anon key do passo 4 |
| `STORAGE_BUCKET` | `games` |
| `JWT_SECRET` | qualquer texto aleatório e longo (ex.: gere em [generate-secret.now.sh/64](https://generate-secret.now.sh/64)) |

### 8) Publicar
**Deploys → Trigger deploy → Deploy site** (ou faça um novo `git push`). Em ~1 min você recebe a URL `https://SEU-SITE.netlify.app`.

Pronto! Abra o site e faça login com uma conta de exemplo (ex.: usuário **HometmlTeam**, senha **demo1234** — essa é admin). Crie a sua conta também. Para virar admin na sua conta, digite o código **`123!@#`** no campo de chat (ou onde indicado).

---

## O que funciona agora (Etapa 1)
- Criar conta / login / "manter conectado" / sair
- Perfil (bio, status), perfis de outros usuários
- Navegar e abrir jogos (os 12 de exemplo)
- Favoritar, avaliar (1–5 estrelas), comentar e curtir comentários
- Loja, moedas, temas, emblemas, destaque de jogo
- Admin (moedas infinitas, fixar jogo, dar moedas, banir/silenciar)
- Amigos (pedir, aceitar, remover)

## Próximas etapas
- **Etapa 2 — Enviar jogos:** o navegador envia o arquivo direto para o Supabase Storage e os jogos rodam a partir de lá.
- **Etapa 3 — Chat em tempo real:** via Supabase Realtime (o navegador escuta a tabela `chat`).

---

## Problemas comuns
- **Erro 500 nas chamadas /api:** quase sempre é a `DATABASE_URL`. Confirme que é a string do **pooler (porta 6543)** e que a **senha** está certa.
- **Login não "gruda" (cai ao recarregar):** confirme que o site é HTTPS (o Netlify é) — o cookie é seguro por padrão.
- **"relation does not exist":** o `supabase-schema.sql` não rodou. Volte ao passo 2.
- **Mudou variável de ambiente:** é preciso **refazer o deploy** para valer.

## Estrutura
```
.
├── netlify.toml                 # build + rotas (/api → função, SPA)
├── package.json                 # dependências da função
├── supabase-schema.sql          # cole no SQL Editor do Supabase
├── lib/
│   └── db.js                    # camada de dados (Postgres / pg)
├── netlify/functions/
│   └── api.js                   # toda a API (Express + serverless-http)
└── public/
    └── index.html               # o site (frontend)
```
