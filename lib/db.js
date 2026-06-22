/* lib/db.js — camada de dados da HOMETML no Postgres do Supabase (driver pg) */
const { Pool, types } = require('pg');

// BIGINT/COUNT voltam como número (e não string) — igual ao comportamento antigo.
// Seguro: ids e timestamps em ms cabem no range seguro do JS.
types.setTypeParser(20, v => (v === null ? null : parseInt(v, 10)));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false },
  max: 1,                    // serverless: 1 conexão por instância (o pooler do Supabase cuida do resto)
  idleTimeoutMillis: 10000
});

// converte os "?" (estilo SQLite) para "$1, $2, ..." (estilo Postgres)
function q(sql, params) {
  let i = 0;
  const text = sql.replace(/\?/g, () => '$' + (++i));
  return pool.query(text, params || []);
}
async function all(sql, params) { return (await q(sql, params)).rows; }
async function get(sql, params) { const r = await q(sql, params); return r.rows[0] || null; }
async function run(sql, params) { await q(sql, params); }
async function insert(sql, params) { const r = await q(sql + ' RETURNING id', params); return r.rows[0].id; }

/* ---------- usuários ---------- */
async function createUser(username, passwordHash) {
  const id = await insert('INSERT INTO users(username, username_lower, password_hash, created_at) VALUES (?,?,?,?)',
    [username, username.toLowerCase(), passwordHash, Date.now()]);
  return getUserById(id);
}
function getUserByName(username) { return get('SELECT * FROM users WHERE username_lower=?', [String(username).toLowerCase()]); }
function getUserById(id) { return get('SELECT * FROM users WHERE id=?', [id]); }
async function updateProfile(id, bio, status) { await run('UPDATE users SET bio=?, status=? WHERE id=?', [bio, status, id]); return getUserById(id); }

/* ---------- jogos ---------- */
const GSEL = `SELECT g.*, u.username AS owner,
  (SELECT ROUND(AVG(stars),1)::float FROM ratings r WHERE r.game_id=g.id) AS rating,
  (SELECT COUNT(*) FROM ratings r WHERE r.game_id=g.id) AS rating_count
  FROM games g JOIN users u ON u.id=g.owner_id`;
function listGames() { return all(GSEL + ' ORDER BY g.created_at DESC'); }
function getGame(id) { return get(GSEL + ' WHERE g.id=?', [id]); }
function gamesByOwner(ownerId) { return all(GSEL + ' WHERE g.owner_id=? ORDER BY g.created_at DESC', [ownerId]); }
async function createGame(o) {
  const id = await insert('INSERT INTO games(owner_id,title,description,category,emoji,grad,kind,filename,entry,plays,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [o.owner_id, o.title, o.description, o.category, o.emoji, o.grad, o.kind, o.filename, o.entry || '', o.plays || 1, Date.now()]);
  return getGame(id);
}
function setEntry(gameId, entry) { return run('UPDATE games SET entry=? WHERE id=?', [entry, gameId]); }
function setPinned(gameId, val) { return run('UPDATE games SET pinned=? WHERE id=?', [val ? 1 : 0, gameId]); }
function incPlays(id) { return run('UPDATE games SET plays=plays+1 WHERE id=?', [id]); }
function deleteGame(id) { return run('DELETE FROM games WHERE id=?', [id]); }

async function toggleFavorite(userId, gameId) {
  if (await get('SELECT 1 AS x FROM favorites WHERE user_id=? AND game_id=?', [userId, gameId])) {
    await run('DELETE FROM favorites WHERE user_id=? AND game_id=?', [userId, gameId]);
    return false;
  }
  await run('INSERT INTO favorites(user_id, game_id) VALUES (?,?) ON CONFLICT DO NOTHING', [userId, gameId]);
  return true;
}
async function favIdsForUser(userId) { return (await all('SELECT game_id FROM favorites WHERE user_id=?', [userId])).map(r => r.game_id); }
async function statsForUser(userId) {
  return {
    created: (await get('SELECT COUNT(*) AS c FROM games WHERE owner_id=?', [userId])).c,
    visits: (await get('SELECT COALESCE(SUM(plays),0)::int AS s FROM games WHERE owner_id=?', [userId])).s,
    favs: (await get('SELECT COUNT(*) AS c FROM favorites WHERE user_id=?', [userId])).c
  };
}
async function likesForUser(userId) {
  return (await get('SELECT COUNT(*) AS c FROM favorites f JOIN games g ON g.id=f.game_id WHERE g.owner_id=?', [userId])).c;
}

/* ---------- economia ---------- */
function addCoins(userId, amount) { return run('UPDATE users SET coins=coins+? WHERE id=?', [amount, userId]); }
function spendCoins(userId, amount) { return run('UPDATE users SET coins=coins-? WHERE id=?', [amount, userId]); }
function setInfiniteAdmin(userId) { return run('UPDATE users SET is_admin=1, infinite=1 WHERE id=?', [userId]); }
function setTheme(userId, theme) { return run('UPDATE users SET theme=? WHERE id=?', [theme, userId]); }
async function ownedItems(userId) { return (await all('SELECT item_id FROM purchases WHERE user_id=?', [userId])).map(r => r.item_id); }
function addPurchase(userId, itemId) { return run('INSERT INTO purchases(user_id, item_id) VALUES (?,?) ON CONFLICT DO NOTHING', [userId, itemId]); }
function setFeatured(gameId) { return run('UPDATE games SET featured=1 WHERE id=?', [gameId]); }

/* ---------- avaliações (estrelas) ---------- */
function rateGame(userId, gameId, stars) {
  return run('INSERT INTO ratings(user_id, game_id, stars) VALUES (?,?,?) ON CONFLICT (user_id, game_id) DO UPDATE SET stars=EXCLUDED.stars', [userId, gameId, stars]);
}
async function userRating(userId, gameId) { const r = await get('SELECT stars FROM ratings WHERE user_id=? AND game_id=?', [userId, gameId]); return r ? r.stars : 0; }
async function ratingFor(gameId) { const r = await get('SELECT ROUND(AVG(stars),1)::float AS avg, COUNT(*) AS c FROM ratings WHERE game_id=?', [gameId]); return { avg: r.avg || 0, count: r.c || 0 }; }

/* ---------- comentários ---------- */
function addComment(gameId, userId, body, parentId) { return insert('INSERT INTO comments(game_id, user_id, body, parent_id, created_at) VALUES (?,?,?,?,?)', [gameId, userId, body, parentId || 0, Date.now()]); }
function getComment(id) { return get('SELECT * FROM comments WHERE id=?', [id]); }
function commentsForGame(gameId) {
  return all(`SELECT c.*, u.username AS author,
    (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id=c.id) AS likes
    FROM comments c JOIN users u ON u.id=c.user_id
    WHERE c.game_id=? ORDER BY c.created_at ASC`, [gameId]);
}
async function deleteComment(id) {
  await run('DELETE FROM comment_likes WHERE comment_id IN (SELECT id FROM comments WHERE id=? OR parent_id=?)', [id, id]);
  await run('DELETE FROM comments WHERE id=? OR parent_id=?', [id, id]);
}
async function toggleCommentLike(userId, commentId) {
  if (await get('SELECT 1 AS x FROM comment_likes WHERE user_id=? AND comment_id=?', [userId, commentId])) {
    await run('DELETE FROM comment_likes WHERE user_id=? AND comment_id=?', [userId, commentId]);
    return false;
  }
  await run('INSERT INTO comment_likes(user_id, comment_id) VALUES (?,?) ON CONFLICT DO NOTHING', [userId, commentId]);
  return true;
}
async function likedCommentIds(userId, gameId) {
  return (await all('SELECT cl.comment_id AS id FROM comment_likes cl JOIN comments c ON c.id=cl.comment_id WHERE c.game_id=? AND cl.user_id=?', [gameId, userId])).map(r => r.id);
}

/* ---------- moderação (admin) ---------- */
function setBan(userId, val) { return run('UPDATE users SET banned=? WHERE id=?', [val ? 1 : 0, userId]); }
function setMute(userId, val) { return run('UPDATE users SET muted=? WHERE id=?', [val ? 1 : 0, userId]); }

/* ---------- amizades (pedido + aceitar, mútuo) ---------- */
function friendRow(a, b) {
  return get('SELECT * FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)', [a, b, b, a]);
}
async function friendStatus(me, other) {
  if (me === other) return 'self';
  const r = await friendRow(me, other);
  if (!r) return 'none';
  if (r.status === 'accepted') return 'friends';
  return r.requester_id === me ? 'outgoing' : 'incoming';
}
async function sendFriendRequest(me, other) {
  if (me === other || await friendRow(me, other)) return false;
  await run('INSERT INTO friendships(requester_id, addressee_id, status, created_at) VALUES (?,?,?,?)', [me, other, 'pending', Date.now()]);
  return true;
}
function acceptFriend(me, other) {
  return run("UPDATE friendships SET status='accepted' WHERE requester_id=? AND addressee_id=? AND status='pending'", [other, me]);
}
function removeFriend(me, other) {
  return run('DELETE FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)', [me, other, other, me]);
}
async function friendCount(userId) {
  return (await get("SELECT COUNT(*) AS c FROM friendships WHERE status='accepted' AND (requester_id=? OR addressee_id=?)", [userId, userId])).c;
}
function friendsOf(userId) {
  return all(`SELECT u.username FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.requester_id=? THEN f.addressee_id ELSE f.requester_id END
    WHERE f.status='accepted' AND (f.requester_id=? OR f.addressee_id=?)
    ORDER BY lower(u.username)`, [userId, userId, userId]);
}
function incomingRequests(userId) {
  return all("SELECT u.username FROM friendships f JOIN users u ON u.id=f.requester_id WHERE f.addressee_id=? AND f.status='pending' ORDER BY f.created_at DESC", [userId]);
}
function outgoingRequests(userId) {
  return all("SELECT u.username FROM friendships f JOIN users u ON u.id=f.addressee_id WHERE f.requester_id=? AND f.status='pending' ORDER BY f.created_at DESC", [userId]);
}

/* ---------- chat por jogo ---------- */
function getChat(id) {
  return get('SELECT c.*, u.username AS author, u.is_admin AS author_admin FROM chat c JOIN users u ON u.id=c.user_id WHERE c.id=?', [id]);
}
async function addChat(gameId, userId, body) {
  const id = await insert('INSERT INTO chat(game_id, user_id, body, created_at) VALUES (?,?,?,?)', [gameId, userId, body, Date.now()]);
  return getChat(id);
}
function chatForGame(gameId, limit) {
  limit = limit || 100;
  return all(`SELECT * FROM (
      SELECT c.id, c.game_id, c.user_id, c.body, c.created_at, u.username AS author, u.is_admin AS author_admin
      FROM chat c JOIN users u ON u.id=c.user_id WHERE c.game_id=? ORDER BY c.id DESC LIMIT ?
    ) t ORDER BY id ASC`, [gameId, limit]);
}
function deleteChat(id) { return run('DELETE FROM chat WHERE id=?', [id]); }

module.exports = {
  createUser, getUserByName, getUserById, updateProfile,
  listGames, getGame, gamesByOwner, createGame, incPlays, deleteGame, setEntry, setPinned,
  toggleFavorite, favIdsForUser, statsForUser, likesForUser,
  addCoins, spendCoins, setInfiniteAdmin, setTheme, ownedItems, addPurchase, setFeatured,
  rateGame, userRating, ratingFor,
  addComment, getComment, commentsForGame, deleteComment, toggleCommentLike, likedCommentIds,
  setBan, setMute,
  friendStatus, sendFriendRequest, acceptFriend, removeFriend, friendCount, friendsOf, incomingRequests, outgoingRequests,
  getChat, addChat, chatForGame, deleteChat
};
