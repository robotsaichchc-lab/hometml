/* netlify/functions/api.js — toda a API da HOMETML numa Netlify Function (Express) */
const express = require('express');
const serverless = require('serverless-http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const db = require('../../lib/db');

const SECRET = process.env.JWT_SECRET || 'troque-isto-em-producao';
const REWARD_PUBLISH = 50;
const ADMIN_CODE = '123!@#';
const FEATURE_PRICE = 200;

const SHOP = [
  { id: 'feature_game', name: 'Destaque na Vitrine', emoji: '⭐', price: FEATURE_PRICE, type: 'feature', desc: 'Destaca um jogo seu na vitrine, com selo especial.' },
  { id: 'theme_gold',   name: 'Tema Dourado',  emoji: '✨', price: 150, type: 'theme', grad: 4, desc: 'Deixa o topo do seu perfil dourado.' },
  { id: 'theme_ocean',  name: 'Tema Oceano',   emoji: '🌊', price: 150, type: 'theme', grad: 8, desc: 'Um tema azul de oceano para o seu perfil.' },
  { id: 'theme_forest', name: 'Tema Floresta', emoji: '🌲', price: 150, type: 'theme', grad: 2, desc: 'Um tema verde de floresta para o seu perfil.' },
  { id: 'theme_galaxy', name: 'Tema Galáxia',  emoji: '🌌', price: 250, type: 'theme', grad: 9, desc: 'Um tema roxo de galáxia para o seu perfil.' },
  { id: 'emblem_crown',   name: 'Emblema Coroa',    emoji: '👑', price: 120, type: 'emblem', badge: '👑', desc: 'Mostra uma coroa no seu perfil.' },
  { id: 'emblem_diamond', name: 'Emblema Diamante', emoji: '💎', price: 120, type: 'emblem', badge: '💎', desc: 'Mostra um diamante no seu perfil.' },
  { id: 'emblem_rocket',  name: 'Emblema Foguete',  emoji: '🚀', price: 120, type: 'emblem', badge: '🚀', desc: 'Mostra um foguete no seu perfil.' },
  { id: 'emblem_fire',    name: 'Emblema Fogo',     emoji: '🔥', price: 120, type: 'emblem', badge: '🔥', desc: 'Mostra uma chama no seu perfil.' },
  { id: 'chat_flair', name: 'Flair de Chat', emoji: '😎', price: 130, type: 'chat', desc: 'Seu nome no chat fica colorido com um 😎.' }
];
function shopItem(id) { return SHOP.find(s => s.id === id) || null; }

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

// captura erros de handlers async (Express 4 não faz isso sozinho)
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ---------- auth helpers ---------- */
async function userFromReq(req) {
  const t = req.cookies && req.cookies.token;
  if (!t) return null;
  try { const u = await db.getUserById(jwt.verify(t, SECRET).uid); return (u && !u.banned) ? u : null; }
  catch (e) { return null; }
}
function issueCookie(res, user, remember) {
  const token = jwt.sign({ uid: user.id }, SECRET, { expiresIn: remember ? '30d' : '12h' });
  const opts = { httpOnly: true, sameSite: 'lax', path: '/' };
  if (remember) opts.maxAge = 30 * 24 * 3600 * 1000;
  if (process.env.COOKIE_SECURE !== '0') opts.secure = true; // Netlify é HTTPS
  res.cookie('token', token, opts);
}
async function mePayload(u) {
  if (!u) return null;
  const owned = await db.ownedItems(u.id);
  const emblems = SHOP.filter(s => s.type === 'emblem' && owned.includes(s.id)).map(s => s.badge);
  const themeItem = SHOP.find(s => s.id === u.theme && s.type === 'theme');
  return {
    id: u.id, username: u.username, bio: u.bio, status: u.status, joined: u.created_at,
    coins: u.coins, infinite: !!u.infinite, isAdmin: !!u.is_admin,
    theme: u.theme || '', themeGrad: themeItem ? themeItem.grad : null,
    owned, emblems, chatFlair: owned.includes('chat_flair')
  };
}
function shapeGame(g, favSet) {
  return {
    id: g.id, title: g.title, description: g.description, category: g.category,
    emoji: g.emoji, grad: g.grad, kind: g.kind, owner: g.owner, plays: g.plays,
    created_at: g.created_at,
    playable: g.kind === 'html' || (g.kind === 'zip' && !!g.entry),
    file: g.filename || '', entry: g.entry || '',
    featured: !!g.featured, pinned: !!g.pinned,
    rating: g.rating || 0, ratingCount: g.rating_count || 0,
    favorited: favSet ? favSet.has(g.id) : false
  };
}
function chatPayload(c) {
  return { id: c.id, gameId: c.game_id, author: c.author, authorIsAdmin: !!c.author_admin, body: c.body, created_at: c.created_at };
}
const requireAuth = wrap(async (req, res, next) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Faça login primeiro.' });
  req.user = u; next();
});
const requireAdmin = wrap(async (req, res, next) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Faça login primeiro.' });
  if (!u.is_admin) return res.status(403).json({ error: 'Apenas admin.' });
  req.user = u; next();
});

/* ---------- config p/ o frontend (Supabase Storage/Realtime) ---------- */
app.get('/config', (req, res) => res.json({
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  storageBucket: process.env.STORAGE_BUCKET || 'games'
}));

/* ===================== AUTENTICAÇÃO ===================== */
app.post('/register', wrap(async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const remember = !!req.body.remember;
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: 'Usuário deve ter 3 a 20 caracteres (letras, números ou _).' });
  if (password.length < 6)
    return res.status(400).json({ error: 'A senha precisa de pelo menos 6 caracteres.' });
  if (await db.getUserByName(username))
    return res.status(409).json({ error: 'Esse nome de usuário já está em uso.' });
  const u = await db.createUser(username, bcrypt.hashSync(password, 10));
  issueCookie(res, u, remember);
  res.json({ user: await mePayload(u) });
}));
app.post('/login', wrap(async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const remember = !!req.body.remember;
  const u = await db.getUserByName(username);
  if (!u || !bcrypt.compareSync(password, u.password_hash))
    return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  if (u.banned) return res.status(403).json({ error: 'Esta conta foi banida.' });
  issueCookie(res, u, remember);
  res.json({ user: await mePayload(u) });
}));
app.post('/logout', (req, res) => { res.clearCookie('token', { path: '/' }); res.json({ ok: true }); });
app.get('/me', wrap(async (req, res) => res.json({ user: await mePayload(await userFromReq(req)) })));
app.put('/me', requireAuth, wrap(async (req, res) => {
  const bio = String(req.body.bio || '').slice(0, 400);
  const status = String(req.body.status || '').slice(0, 80);
  res.json({ user: await mePayload(await db.updateProfile(req.user.id, bio, status)) });
}));

/* ===================== JOGOS ===================== */
app.get('/games', wrap(async (req, res) => {
  const me = await userFromReq(req);
  const favs = me ? new Set(await db.favIdsForUser(me.id)) : new Set();
  res.json({ games: (await db.listGames()).map(g => shapeGame(g, favs)) });
}));
app.get('/games/:id', wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  const me = await userFromReq(req);
  const favs = me ? new Set(await db.favIdsForUser(me.id)) : new Set();
  const game = shapeGame(g, favs);
  game.myRating = me ? await db.userRating(me.id, g.id) : 0;
  res.json({ game });
}));
// Cria o jogo a partir do arquivo JÁ enviado ao Supabase Storage pelo navegador.
app.post('/games', requireAuth, wrap(async (req, res) => {
  const title = String(req.body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Dê um nome ao jogo.' });
  const kind = String(req.body.kind || 'html');
  const filename = String(req.body.filename || '').trim(); // caminho dentro do bucket
  if (['html', 'zip', 'other'].includes(kind) && !filename)
    return res.status(400).json({ error: 'Arquivo do jogo ausente.' });
  if (kind === 'zip' && !String(req.body.entry || '').trim())
    return res.status(400).json({ error: 'O ZIP precisa conter um index.html.' });
  const g = await db.createGame({
    owner_id: req.user.id, title,
    description: String(req.body.description || '').trim() || 'Sem descrição.',
    category: String(req.body.category || 'Casual'),
    emoji: String(req.body.emoji || '🎮'),
    grad: Math.floor(Math.random() * 12),
    kind, filename, entry: String(req.body.entry || ''), plays: 1
  });
  await db.addCoins(req.user.id, REWARD_PUBLISH);
  res.json({ game: shapeGame(await db.getGame(g.id), new Set()), reward: REWARD_PUBLISH, coins: (await db.getUserById(req.user.id)).coins });
}));
app.post('/games/:id/play', wrap(async (req, res) => { // conta uma jogada
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  await db.incPlays(g.id);
  res.json({ ok: true });
}));
app.delete('/games/:id', requireAuth, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  if (g.owner_id !== req.user.id && !req.user.is_admin)
    return res.status(403).json({ error: 'Sem permissão para apagar.' });
  await db.deleteGame(g.id);
  res.json({ ok: true });
}));
app.post('/games/:id/favorite', requireAuth, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  res.json({ favorited: await db.toggleFavorite(req.user.id, g.id) });
}));
app.post('/games/:id/rate', requireAuth, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  const stars = parseInt(req.body.stars, 10);
  if (!(stars >= 1 && stars <= 5)) return res.status(400).json({ error: 'A nota deve ser de 1 a 5 estrelas.' });
  await db.rateGame(req.user.id, g.id, stars);
  const r = await db.ratingFor(g.id);
  res.json({ rating: r.avg, count: r.count, myRating: stars });
}));

/* ----- comentários ----- */
function shapeComment(c, g, liked, me) {
  return {
    id: c.id, author: c.author, body: c.body, created_at: c.created_at,
    likes: c.likes, likedByMe: liked.has(c.id), parentId: c.parent_id,
    isOwner: c.user_id === g.owner_id,
    canDelete: !!(me && (me.id === c.user_id || me.id === g.owner_id || me.is_admin))
  };
}
app.get('/games/:id/comments', wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  const me = await userFromReq(req);
  const liked = me ? new Set(await db.likedCommentIds(me.id, g.id)) : new Set();
  const rows = await db.commentsForGame(g.id);
  const top = rows.filter(c => !c.parent_id).map(c => shapeComment(c, g, liked, me));
  const replies = rows.filter(c => c.parent_id).map(c => shapeComment(c, g, liked, me));
  top.forEach(t => { t.replies = replies.filter(r => r.parentId === t.id); });
  res.json({ comments: top, count: rows.length, canComment: !!me, isOwner: !!(me && me.id === g.owner_id) });
}));
app.post('/games/:id/comments', requireAuth, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  if (req.user.muted) return res.status(403).json({ error: 'Você está silenciado e não pode comentar.' });
  let body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Escreva algo no comentário.' });
  body = body.slice(0, 500);
  const parentId = parseInt(req.body.parentId, 10) || 0;
  if (parentId) {
    if (g.owner_id !== req.user.id) return res.status(403).json({ error: 'Só o dono do jogo pode responder.' });
    const parent = await db.getComment(parentId);
    if (!parent || parent.game_id !== g.id) return res.status(400).json({ error: 'Comentário inválido.' });
  }
  await db.addComment(g.id, req.user.id, body, parentId);
  res.json({ ok: true });
}));
app.delete('/comments/:id', requireAuth, wrap(async (req, res) => {
  const c = await db.getComment(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Comentário não encontrado.' });
  const g = await db.getGame(c.game_id);
  if (!(req.user.id === c.user_id || (g && g.owner_id === req.user.id) || req.user.is_admin))
    return res.status(403).json({ error: 'Sem permissão para apagar.' });
  await db.deleteComment(c.id);
  res.json({ ok: true });
}));
app.post('/comments/:id/like', requireAuth, wrap(async (req, res) => {
  const c = await db.getComment(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Comentário não encontrado.' });
  res.json({ liked: await db.toggleCommentLike(req.user.id, c.id) });
}));

/* ===================== LOJA / ECONOMIA ===================== */
app.get('/shop', (req, res) => res.json({ shop: SHOP }));
app.post('/shop/buy', requireAuth, wrap(async (req, res) => {
  const item = shopItem(String(req.body.itemId || ''));
  if (!item) return res.status(400).json({ error: 'Item inválido.' });
  const u = await db.getUserById(req.user.id);
  const owned = await db.ownedItems(u.id);
  if (item.type === 'feature') {
    const g = await db.getGame(Number(req.body.gameId));
    if (!g || g.owner_id !== u.id) return res.status(400).json({ error: 'Escolha um jogo seu para destacar.' });
    if (g.featured) return res.status(400).json({ error: 'Esse jogo já está em destaque.' });
  } else if (owned.includes(item.id)) {
    return res.status(400).json({ error: 'Você já tem esse item.' });
  }
  if (!u.infinite && u.coins < item.price) return res.status(402).json({ error: 'Moedas insuficientes.' });
  if (!u.infinite) await db.spendCoins(u.id, item.price);
  if (item.type === 'feature') await db.setFeatured(Number(req.body.gameId));
  else if (item.type === 'theme') { await db.addPurchase(u.id, item.id); await db.setTheme(u.id, item.id); }
  else { await db.addPurchase(u.id, item.id); }
  res.json({ me: await mePayload(await db.getUserById(u.id)) });
}));
app.post('/profile/theme', requireAuth, wrap(async (req, res) => {
  const theme = String(req.body.theme || '');
  if (theme) {
    const item = shopItem(theme);
    if (!item || item.type !== 'theme') return res.status(400).json({ error: 'Tema inválido.' });
    if (!(await db.ownedItems(req.user.id)).includes(theme)) return res.status(400).json({ error: 'Você não tem esse tema.' });
  }
  await db.setTheme(req.user.id, theme);
  res.json({ me: await mePayload(await db.getUserById(req.user.id)) });
}));

/* ===================== ADMIN ===================== */
app.post('/admin/activate', requireAuth, wrap(async (req, res) => {
  if (String(req.body.code || '') !== ADMIN_CODE) return res.status(403).json({ error: 'Código inválido.' });
  await db.setInfiniteAdmin(req.user.id);
  res.json({ me: await mePayload(await db.getUserById(req.user.id)) });
}));
app.post('/admin/games/:id/pin', requireAdmin, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  await db.setPinned(g.id, !g.pinned);
  res.json({ pinned: !g.pinned });
}));
app.post('/admin/give', requireAdmin, wrap(async (req, res) => {
  const u = await db.getUserByName(String(req.body.username || ''));
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  let amount = parseInt(req.body.amount, 10);
  if (!(amount > 0)) return res.status(400).json({ error: 'Quantia inválida.' });
  if (amount > 1000000) amount = 1000000;
  await db.addCoins(u.id, amount);
  res.json({ ok: true, username: u.username, coins: (await db.getUserById(u.id)).coins });
}));
app.post('/admin/user', requireAdmin, wrap(async (req, res) => {
  const u = await db.getUserByName(String(req.body.username || ''));
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const action = String(req.body.action || '');
  if (u.id === req.user.id && action === 'ban') return res.status(400).json({ error: 'Você não pode banir a si mesmo.' });
  if (action === 'ban') await db.setBan(u.id, 1);
  else if (action === 'unban') await db.setBan(u.id, 0);
  else if (action === 'mute') await db.setMute(u.id, 1);
  else if (action === 'unmute') await db.setMute(u.id, 0);
  else return res.status(400).json({ error: 'Ação inválida.' });
  const f = await db.getUserById(u.id);
  res.json({ ok: true, username: u.username, banned: !!f.banned, muted: !!f.muted });
}));

/* ===================== CHAT (histórico + enviar + apagar) ===================== */
/* O tempo real é o navegador escutando a tabela "chat" via Supabase Realtime. */
app.get('/games/:id/chat', wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  res.json({ messages: (await db.chatForGame(g.id, 100)).map(chatPayload) });
}));
app.post('/games/:id/chat', requireAuth, wrap(async (req, res) => {
  const g = await db.getGame(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Jogo não encontrado.' });
  if (req.user.muted) return res.status(403).json({ error: 'Você está silenciado.' });
  let body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Escreva uma mensagem.' });
  body = body.slice(0, 240);
  res.json({ message: chatPayload(await db.addChat(g.id, req.user.id, body)) });
}));
app.delete('/chat/:id', requireAuth, wrap(async (req, res) => {
  const c = await db.getChat(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Mensagem não encontrada.' });
  if (!(req.user.is_admin || req.user.id === c.user_id))
    return res.status(403).json({ error: 'Sem permissão.' });
  await db.deleteChat(c.id);
  res.json({ ok: true });
}));

/* ===================== AMIZADE ===================== */
app.get('/friends', requireAuth, wrap(async (req, res) => {
  res.json({
    friends: await db.friendsOf(req.user.id),
    incoming: await db.incomingRequests(req.user.id),
    outgoing: await db.outgoingRequests(req.user.id)
  });
}));
app.post('/friends/request', requireAuth, wrap(async (req, res) => {
  const other = await db.getUserByName(String(req.body.username || ''));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (other.id === req.user.id) return res.status(400).json({ error: 'Você não pode se adicionar.' });
  if (await db.friendStatus(req.user.id, other.id) !== 'none')
    return res.status(400).json({ error: 'Já existe uma conexão ou pedido com esse usuário.' });
  await db.sendFriendRequest(req.user.id, other.id);
  res.json({ status: 'outgoing' });
}));
app.post('/friends/accept', requireAuth, wrap(async (req, res) => {
  const other = await db.getUserByName(String(req.body.username || ''));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (await db.friendStatus(req.user.id, other.id) !== 'incoming')
    return res.status(400).json({ error: 'Não há pedido desse usuário para aceitar.' });
  await db.acceptFriend(req.user.id, other.id);
  res.json({ status: 'friends' });
}));
app.post('/friends/remove', requireAuth, wrap(async (req, res) => {
  const other = await db.getUserByName(String(req.body.username || ''));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  await db.removeFriend(req.user.id, other.id);
  res.json({ status: 'none' });
}));

/* ===================== PERFIL PÚBLICO ===================== */
app.get('/users/:username', wrap(async (req, res) => {
  const u = await db.getUserByName(req.params.username);
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const me = await userFromReq(req);
  const isMe = !!(me && me.id === u.id);
  const favs = me ? new Set(await db.favIdsForUser(me.id)) : new Set();
  const stats = await db.statsForUser(u.id);
  const owned = await db.ownedItems(u.id);
  let favGames = [];
  if (isMe) {
    const ids = await db.favIdsForUser(u.id);
    const gs = await Promise.all(ids.map(id => db.getGame(id)));
    favGames = gs.filter(Boolean).map(g => shapeGame(g, favs));
  }
  const themeItem = SHOP.find(s => s.id === u.theme && s.type === 'theme');
  res.json({
    profile: {
      username: u.username, bio: u.bio, status: u.status, joined: u.created_at,
      isAdmin: !!u.is_admin, banned: !!u.banned, muted: !!u.muted,
      relation: me ? await db.friendStatus(me.id, u.id) : 'none',
      themeGrad: themeItem ? themeItem.grad : null,
      emblems: SHOP.filter(s => s.type === 'emblem' && owned.includes(s.id)).map(s => s.badge),
      stats: { games: stats.created, friends: await db.friendCount(u.id), likes: await db.likesForUser(u.id), visits: stats.visits, favorites: stats.favs }
    },
    games: (await db.gamesByOwner(u.id)).map(g => shapeGame(g, favs)),
    favGames, isMe
  });
}));

/* ---------- tratador de erros ---------- */
app.use((err, req, res, next) => {
  console.error('Erro na API:', err && err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Erro interno no servidor.' });
});

/* ---------- adaptador serverless (Netlify) ---------- */
const serverlessHandler = serverless(app);
exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  // tira o prefixo do mount da função para o Express ver /login, /games, etc.
  const p = event.path || '/';
  event.path = p.replace(/^\/\.netlify\/functions\/api/, '').replace(/^\/api/, '') || '/';
  if (event.rawPath) event.rawPath = event.path;
  return serverlessHandler(event, context);
};
