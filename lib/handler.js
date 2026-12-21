'use strict';
const crypto = require('crypto');
const { withState, dbMode } = require('./store');

const REACTIONS = ['Like', 'Love', 'Haha', 'Wow', 'Sad', 'Angry', 'Care'];
// Legacy stored values map onto the Facebook-style set so old counts survive.
const LEGACY_REACTIONS = { Funny: 'Haha', Shocked: 'Wow', Relatable: 'Care', Fire: 'Love' };
function normalizeReaction(type) {
  if (!type) return null;
  const raw = String(type).trim();
  const canon = REACTIONS.find((t) => t.toLowerCase() === raw.toLowerCase());
  if (canon) return canon;
  const legacy = Object.keys(LEGACY_REACTIONS).find((t) => t.toLowerCase() === raw.toLowerCase());
  return legacy ? LEGACY_REACTIONS[legacy] : null;
}
function reactionCounts(rows, guest) {
  const counts = {}; for (const t of REACTIONS) counts[t] = 0;
  let my = null;
  for (const r of rows) {
    const t = normalizeReaction(r.type);
    if (t) counts[t] += 1;
    if (guest && r.guestId === guest.id) my = t;
  }
  return { counts, my };
}
const MOODS = ['Discussion', 'Question', 'Story', 'Vent', 'Funny', 'Serious', 'Advice', 'News', 'Opinion', 'Help'];
const LEGACY_MOODS = ['Happy', 'Sad', 'In Love', 'Confused', 'Angry', 'Hopeful', 'Lonely', 'Nervous', 'Peaceful'];
const ADJ = ['Silent', 'Midnight', 'Velvet', 'Hidden', 'Lonely', 'Brave', 'Quiet', 'Golden', 'Secret', 'Wandering', 'Gentle', 'Restless'];
const NOUN = ['Moon', 'River', 'Star', 'Shadow', 'Fox', 'Cloud', 'Echo', 'Dream', 'Flame', 'Ocean', 'Sparrow', 'Comet'];
const SUPPORT_TEXT = 'You are not alone. If you might act on thoughts of harming yourself, please contact local emergency services (999 in Bangladesh) or a trusted person right now. Kaan Pete Roi (Bangladesh) offers emotional support: 09612-119911.';

const now = () => Date.now();
const uid = (p) => p + '_' + crypto.randomBytes(9).toString('hex');
const alias = () => ADJ[crypto.randomInt(ADJ.length)] + NOUN[crypto.randomInt(NOUN.length)] + crypto.randomInt(10, 99);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const secret = () => process.env.SESSION_SECRET || 'dev-only-secret-change-me';
const guestToken = (gid) => crypto.createHmac('sha256', secret()).update(gid).digest('hex');
const guestRef = (gid) => sha(gid).slice(0, 10);

function err(status, message) { const e = new Error(message); e.status = status; return e; }
function clean(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
function timingEq(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function scanSafety(text) {
  const t = String(text || '');
  const flags = [];
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t)) flags.push('email address');
  const digitRuns = t.match(/\+?\d[\d\s().-]{7,}\d/g) || [];
  if (digitRuns.some((r) => r.replace(/\D/g, '').length >= 10)) flags.push('phone number');
  if (/(whatsapp|telegram|imo|messenger|facebook\.com\/|instagram\.com\/|t\.me\/)\s*[:@]?\s*\S+/i.test(t)) flags.push('contact handle/link');
  const selfHarm = /(kill myself|suicide|end my life|want to die|self[- ]harm|নিজেকে মেরে|আত্মহত্যা)/i.test(t);
  return { flags, selfHarm };
}

function rateLimit(state, guestId, action, max, windowMs) {
  const cutoff = now() - 24 * 3600 * 1000;
  state.rate_events = state.rate_events.filter((r) => r.at > cutoff);
  const hits = state.rate_events.filter((r) => r.guestId === guestId && r.action === action && r.at > now() - windowMs);
  if (hits.length >= max) throw err(429, 'Too many actions. Please wait a little and try again.');
  state.rate_events.push({ id: uid('rl'), guestId, action, at: now() });
}

function authGuest(state, req, required) {
  const gid = req.headers['x-guest-id'];
  const tok = req.headers['x-guest-token'];
  if (!gid || !tok) { if (required) throw err(401, 'Guest identity missing. Reload the page.'); return null; }
  if (!timingEq(tok, guestToken(gid))) { if (required) throw err(401, 'Invalid guest identity.'); return null; }
  const g = state.guests.find((x) => x.id === gid);
  if (!g) { if (required) throw err(401, 'Guest not found. Reload the page.'); return null; }
  g.lastSeenAt = now();
  return g;
}
function requireActive(guest) { if (guest.suspended) throw err(403, 'This guest identity is suspended. You can submit an appeal from your profile.'); }
function isAdminGuestId(state, guestId) {
  return !!guestId && (state.settings.adminGuestId === guestId ||
    (Array.isArray(state.settings.adminGuestIds) && state.settings.adminGuestIds.includes(guestId)));
}
function isAdmin(state, guest) { return !!guest && isAdminGuestId(state, guest.id); }
const ADMIN_NAME = 'SECRETADMIN';
function clientIp(req) {
  const h = req.headers || {};
  const raw = String(h['cf-connecting-ip'] || h['x-forwarded-for'] || h['x-real-ip'] ||
    (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim();
  return raw.replace(/^::ffff:/i, '');
}
function adminIpHash(req) {
  const ip = clientIp(req);
  return ip ? crypto.createHmac('sha256', secret()).update('admin-ip:' + ip).digest('hex') : '';
}
/* Ban enforcement identity: IP is only ever stored as an HMAC hash (same
   scheme as the admin-claim IP binding, so hashes are comparable), and the
   device fingerprint arrives pre-hashed (SHA-256 hex) from the client. */
const ipHashOf = adminIpHash;
function deviceHashOf(req) {
  const raw = String((req.headers || {})['x-device-id'] || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(raw) ? raw : '';
}
function activeBan(state, guestId, ipHash, deviceHash) {
  return (state.bans || []).find((b) => b.active && (
    (b.guestId && guestId && b.guestId === guestId) ||
    (b.ipHash && ipHash && b.ipHash === ipHash) ||
    (b.deviceHash && deviceHash && b.deviceHash === deviceHash))) || null;
}
function bannedError(ban) {
  const e = err(403, 'banned');
  e.banned = true;
  e.reason = ban && ban.reason ? ban.reason : null;
  return e;
}
function touchGuestIdentity(guest, req) {
  if (!guest) return;
  guest.lastSeenAt = now();
  const ipHash = ipHashOf(req); if (ipHash) guest.ipHash = ipHash;
  const deviceHash = deviceHashOf(req); if (deviceHash) guest.deviceHash = deviceHash;
  if (!guest.alias) guest.alias = alias();
}
function requireAdmin(state, guest) { if (!isAdmin(state, guest)) throw err(403, 'Admin access required.'); }

function notify(state, toGuestId, type, text, link) {
  if (!toGuestId) return;
  state.notifications.push({ id: uid('n'), guestId: toGuestId, type, text: clean(text, 240), link: link || '#/', read: false, createdAt: now() });
}
function logMod(state, actor, action, detail) {
  state.moderation_logs.push({ id: uid('log'), actor, action, detail: clean(detail, 300), createdAt: now() });
}
function blockedIds(state, guest) {
  if (!guest) return new Set();
  return new Set(state.blocked_users.filter((b) => b.guestId === guest.id).map((b) => b.blockedGuestId));
}

function voteSummary(state, collection, key, targetId, guest) {
  const rows = (state[collection] || []).filter((v) => v[key] === targetId);
  let sum = 0; let mine = 0;
  for (const v of rows) { sum += v.dir; if (guest && v.guestId === guest.id) mine = v.dir; }
  return { sum, mine, count: rows.length };
}
function postView(state, p, guest) {
  const rs = state.reactions.filter((r) => r.postId === p.id);
  const { counts, my } = reactionCounts(rs, guest);
  const commentsCount = state.comments.filter((c) => c.postId === p.id && c.status === 'published').length;
  const mine = !!guest && p.guestId === guest.id;
  const authorIsAdmin = isAdminGuestId(state, p.guestId);
  return {
    publicId: p.publicId, title: p.title, body: p.body, category: p.category, mood: p.mood,
    tags: p.tags, image: p.image || null, alias: authorIsAdmin ? ADMIN_NAME : p.alias, authorIsAdmin,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
    status: mine || isAdmin(state, guest) ? p.status : 'published',
    flagReason: mine ? (p.flagReason || null) : null,
    reactions: counts, reactionsTotal: rs.length, myReaction: my, commentsCount,
    // Score = legacy reaction total (pre-voting engagement) + up/down votes.
    score: rs.length + voteSummary(state, 'votes', 'postId', p.id, guest).sum,
    myVote: voteSummary(state, 'votes', 'postId', p.id, guest).mine,
    saved: !!guest && state.saved_posts.some((s) => s.guestId === guest.id && s.postId === p.id),
    isMine: mine
  };
}
function trendingScore(state, p) {
  const ageH = Math.max(0, (now() - p.createdAt) / 3600000);
  const score = state.reactions.filter((r) => r.postId === p.id).length +
    voteSummary(state, 'votes', 'postId', p.id, null).sum;
  const cs = state.comments.filter((c) => c.postId === p.id && c.status === 'published').length;
  const reports = state.reports.filter((r) => r.targetType === 'post' && r.targetId === p.id && r.status === 'pending').length;
  return (Math.max(score, 0) * 2 + cs * 3 + 1) / Math.pow(ageH + 2, 1.25) - reports * 2;
}
function commentView(state, c, guest) {
  const rs = state.comment_reactions.filter((r) => r.commentId === c.id);
  const { counts, my } = reactionCounts(rs, guest);
  const cv = voteSummary(state, 'comment_votes', 'commentId', c.id, guest);
  const authorIsAdmin = isAdminGuestId(state, c.guestId);
  return { id: c.id, parentId: c.parentId || null, body: c.body,
    alias: authorIsAdmin ? ADMIN_NAME : c.alias, authorIsAdmin, createdAt: c.createdAt,
    reactions: counts, myReaction: my, score: rs.length + cv.sum, myVote: cv.mine,
    isMine: !!guest && c.guestId === guest.id, replies: [] };
}
function pollView(state, poll, guest) {
  const opts = state.poll_options.filter((o) => o.pollId === poll.id).sort((a, b) => a.sort - b.sort);
  const votes = state.poll_votes.filter((v) => v.pollId === poll.id);
  const myVote = guest ? (votes.find((v) => v.guestId === guest.id) || {}).optionId || null : null;
  const authorIsAdmin = isAdminGuestId(state, poll.guestId);
  return { id: poll.id, question: poll.question, category: poll.category,
    alias: authorIsAdmin ? ADMIN_NAME : poll.alias, authorIsAdmin,
    createdAt: poll.createdAt, expiresAt: poll.expiresAt, expired: poll.expiresAt <= now(),
    totalVotes: votes.length, myVote, isMine: !!guest && poll.guestId === guest.id,
    options: opts.map((o) => ({ id: o.id, text: o.text, votes: votes.filter((v) => v.optionId === o.id).length })) };
}
function findPost(state, publicId) {
  const p = state.confessions.find((x) => x.publicId === publicId);
  if (!p) throw err(404, 'Post not found.');
  return p;
}
function validateImage(image) {
  if (!image) return null;
  if (typeof image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(image)) throw err(400, 'Image must be a JPG, PNG or WebP file.');
  if (image.length > 340000) throw err(413, 'Image is too large after compression. Choose a smaller image.');
  return image;
}
function validateConfession(state, b) {
  const title = clean(b.title, 140); const body = clean(b.body, 5000);
  const category = clean(b.category, 40); const mood = clean(b.mood, 30);
  if (title.length < 3) throw err(400, 'Give your post a title (at least 3 characters).');
  if (body.length < 10) throw err(400, 'Write a little more (at least 10 characters).');
  if (!state.categories.some((c) => c.active && c.name === category)) throw err(400, 'Choose a valid community.');
  if (mood && !MOODS.includes(mood) && !LEGACY_MOODS.includes(mood)) throw err(400, 'Choose a valid flair.');
  const tags = Array.isArray(b.tags) ? b.tags.map((t) => clean(t, 24).replace(/^#/, '')).filter(Boolean).slice(0, 6) : [];
  return { title, body, category, mood: mood || null, tags, image: validateImage(b.image) };
}

function reporterAlias(state, r) {
  if (r.reporterAlias) return r.reporterAlias;
  if (r.reporterGuestId === 'system') return 'System';
  const g = state.guests.find((x) => x.id === r.reporterGuestId);
  return g && g.alias ? g.alias : 'Anonymous guest';
}
function authorHashes(state, content) {
  const g = state.guests.find((x) => x.id === content.guestId);
  return {
    ipHash: content.authorIpHash || (g && g.ipHash) || '',
    deviceHash: content.authorDeviceHash || (g && g.deviceHash) || ''
  };
}
/* Open reports grouped by target post/comment for the admin Reports panel. */
function reportGroups(state) {
  const groups = new Map();
  for (const r of state.reports.filter((x) => x.status === 'pending')) {
    const key = r.targetType + ':' + r.targetId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const rows of groups.values()) {
    rows.sort((a, b) => b.createdAt - a.createdAt);
    const first = rows[0];
    let target = null;
    if (first.targetType === 'post') {
      const p = state.confessions.find((x) => x.id === first.targetId);
      if (p) {
        const h = authorHashes(state, p);
        const authorIsAdmin = isAdminGuestId(state, p.guestId);
        target = { type: 'post', publicId: p.publicId, title: p.title, body: p.body.slice(0, 300),
          category: p.category, status: p.status, alias: authorIsAdmin ? ADMIN_NAME : p.alias, authorIsAdmin,
          authorGuestRef: guestRef(p.guestId), hasIp: !!h.ipHash, hasDevice: !!h.deviceHash, createdAt: p.createdAt };
      }
    } else {
      const c = state.comments.find((x) => x.id === first.targetId);
      if (c) {
        const h = authorHashes(state, c);
        const authorIsAdmin = isAdminGuestId(state, c.guestId);
        const post = state.confessions.find((x) => x.id === c.postId);
        target = { type: 'comment', commentId: c.id, body: c.body.slice(0, 300), status: c.status,
          postPublicId: post ? post.publicId : null, postTitle: post ? post.title : null,
          alias: authorIsAdmin ? ADMIN_NAME : c.alias, authorIsAdmin,
          authorGuestRef: guestRef(c.guestId), hasIp: !!h.ipHash, hasDevice: !!h.deviceHash, createdAt: c.createdAt };
      }
    }
    out.push({ targetType: first.targetType, targetId: first.targetId, target,
      reportCount: rows.length, latestAt: rows[0].createdAt,
      reports: rows.map((r) => ({ id: r.id, reason: r.reason, reporterAlias: reporterAlias(state, r),
        reporterIsSystem: r.reporterGuestId === 'system', createdAt: r.createdAt })) });
  }
  return out.sort((a, b) => b.latestAt - a.latestAt);
}
function banView(b) {
  return { id: b.id, guestRef: b.guestId ? guestRef(b.guestId) : null, alias: b.alias || null,
    reason: b.reason || '', postPublicId: b.postPublicId || null, commentId: b.commentId || null,
    scopes: { guest: !!b.guestId, ip: !!b.ipHash, device: !!b.deviceHash },
    active: !!b.active, createdAt: b.createdAt, unbannedAt: b.unbannedAt || null };
}
function ensureCollections(state) {
  if (!Array.isArray(state.votes)) state.votes = [];
  if (!Array.isArray(state.comment_votes)) state.comment_votes = [];
  if (!Array.isArray(state.bans)) state.bans = [];
  if (!state.categories.some((c) => c.name === 'Bangladesh')) {
    state.categories.unshift({ id: 'cat_bangladesh', name: 'Bangladesh', active: true });
  }
}
async function route(state, req, path, query, body) {
  ensureCollections(state);
  const seg = path.split('/').filter(Boolean);
  const method = req.method;
  const ok = (b, status) => ({ status: status || 200, body: b });

  if (seg[0] === 'auth' || ['login', 'register', 'signup', 'forgot-password'].includes(seg[0])) {
    throw err(404, 'SECRET is guest-only. There is no login or signup.');
  }
  if (method === 'GET' && path === '/health') {
    return ok({ ok: true, app: 'SECRET', db: dbMode(), guestOnly: true, time: new Date().toISOString() });
  }
  const reqIpHash = ipHashOf(req);
  const reqDeviceHash = deviceHashOf(req);
  if (method === 'POST' && path === '/guest') {
    // Identity creation itself is allowed even from a banned IP/device (it
    // grants no access — every data route below enforces the ban, and the
    // client shows the banned screen). This keeps the admin-claim recovery
    // path possible; a banned user gains nothing but a blocked identity.
    const code = 'SECRET-' + crypto.randomBytes(3).toString('hex').toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const g = { id: uid('g'), codeHash: sha(code), alias: alias(), suspended: false,
      ipHash: reqIpHash || null, deviceHash: reqDeviceHash || null, createdAt: now(), lastSeenAt: now() };
    state.guests.push(g);
    return ok({ guestId: g.id, token: guestToken(g.id), code,
      banned: !!activeBan(state, g.id, reqIpHash, reqDeviceHash) }, 201);
  }
  if (method === 'POST' && path === '/guest/restore') {
    const code = clean(body.code, 40).toUpperCase();
    const g = state.guests.find((x) => timingEq(x.codeHash, sha(code)));
    if (!g) throw err(401, 'That guest code was not recognized.');
    if (!isAdmin(state, g)) {
      const ban = activeBan(state, g.id, reqIpHash, reqDeviceHash);
      if (ban) throw bannedError(ban);
    }
    touchGuestIdentity(g, req);
    return ok({ guestId: g.id, token: guestToken(g.id), code });
  }

  const guest = authGuest(state, req, false);
  if (guest) touchGuestIdentity(guest, req);
  /* Ban enforcement on every remaining API route (/health already returned).
     Admin guests always pass so Tamim can never lock himself out, even if
     his IP/device collides with a banned one. /admin/claim is exempt: it is
     gated by the setup code + original-network IP check, and a banned user
     with a wrong code still gets nothing. */
  if (!(method === 'POST' && path === '/admin/claim') && !isAdmin(state, guest)) {
    const ban = activeBan(state, guest ? guest.id : null, reqIpHash, reqDeviceHash);
    if (ban) throw bannedError(ban);
  }
  if (method === 'GET' && path === '/bootstrap') {
    const communityCounts = {};
    for (const p of state.confessions) {
      if (p.status === 'published') communityCounts[p.category] = (communityCounts[p.category] || 0) + 1;
    }
    return ok({ categories: state.categories.filter((c) => c.active).map((c) => c.name),
      communityCounts, totalPosts: state.confessions.filter((p) => p.status === 'published').length,
      moods: MOODS, reactions: REACTIONS,
      announcement: state.settings.announcement || '', aiEnabled: state.settings.aiEnabled !== false,
      isAdmin: isAdmin(state, guest), displayName: isAdmin(state, guest) ? ADMIN_NAME : null,
      openReports: isAdmin(state, guest) ? state.reports.filter((r) => r.status === 'pending').length : 0,
      suspended: !!guest && !!guest.suspended,
      unread: guest ? state.notifications.filter((n) => n.guestId === guest.id && !n.read).length : 0 });
  }

  if (method === 'GET' && path === '/feed') {
    const blocked = blockedIds(state, guest);
    let posts = state.confessions.filter((p) => p.status === 'published' && !blocked.has(p.guestId));
    const cat = query.get('category'); const q = clean(query.get('q'), 120).toLowerCase();
    const filter = query.get('filter') || 'latest';
    if (cat) posts = posts.filter((p) => p.category === cat);
    if (q) posts = posts.filter((p) => (p.title + ' ' + p.body + ' ' + p.category + ' ' + p.tags.join(' ')).toLowerCase().includes(q));
    const views = posts.map((p) => ({ p, v: postView(state, p, guest), hot: trendingScore(state, p) }));
    const ageH = (x) => Math.max(0, (now() - x.p.createdAt) / 3600000);
    const rising = (x) => (Math.max(x.v.score, 0) + x.v.commentsCount * 3) / Math.max(ageH(x), 0.5) * (ageH(x) < 48 ? 1 : 0.05);
    if (filter === 'hot' || filter === 'trending') views.sort((a, b) => b.hot - a.hot);
    else if (filter === 'top' || filter === 'loved') views.sort((a, b) => b.v.score - a.v.score || b.p.createdAt - a.p.createdAt);
    else if (filter === 'rising') views.sort((a, b) => rising(b) - rising(a));
    else if (filter === 'discussed') views.sort((a, b) => b.v.commentsCount - a.v.commentsCount || b.p.createdAt - a.p.createdAt);
    else views.sort((a, b) => b.p.createdAt - a.p.createdAt); // new / latest
    const limit = Math.min(50, Math.max(1, parseInt(query.get('limit') || '30', 10) || 30));
    const offset = Math.max(0, parseInt(query.get('offset') || '0', 10) || 0);
    return ok({ posts: views.slice(offset, offset + limit).map((x) => x.v), total: views.length });
  }

  if (method === 'GET' && seg[0] === 'post' && seg[1]) {
    const p = findPost(state, seg[1]);
    const mine = guest && p.guestId === guest.id;
    if (p.status !== 'published' && !mine && !isAdmin(state, guest)) throw err(404, 'Post not found.');
    const blocked = blockedIds(state, guest);
    const all = state.comments.filter((c) => c.postId === p.id && c.status === 'published' && !blocked.has(c.guestId))
      .sort((a, b) => a.createdAt - b.createdAt);
    const byId = new Map(all.map((c) => [c.id, commentView(state, c, guest)]));
    const roots = [];
    for (const c of all) {
      const v = byId.get(c.id);
      if (c.parentId && byId.has(c.parentId)) byId.get(c.parentId).replies.push(v); else roots.push(v);
    }
    return ok({ post: postView(state, p, guest), comments: roots });
  }

  if (method === 'POST' && (path === '/posts' || path === '/confessions')) {
    const g = authGuest(state, req, true); requireActive(g);
    rateLimit(state, g.id, 'post', 8, 3600000);
    const v = validateConfession(state, body);
    const dup = state.confessions.some((p) => p.guestId === g.id && p.title === v.title && p.body === v.body && p.status !== 'removed');
    if (dup) throw err(409, 'You already posted this exact post.');
    const scan = scanSafety(v.title + '\n' + v.body);
    let publicId; do { publicId = 'S-' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6); }
      while (state.confessions.some((p) => p.publicId === publicId));
    const p = { id: uid('p'), publicId, guestId: g.id, alias: alias(),
      authorIpHash: reqIpHash || null, authorDeviceHash: reqDeviceHash || null, ...v,
      status: scan.flags.length ? 'pending' : 'published',
      flagReason: scan.flags.length ? 'Auto-held for review: contains ' + scan.flags.join(', ') + '.' : null,
      createdAt: now(), updatedAt: now() };
    state.confessions.push(p);
    if (scan.selfHarm) {
      state.reports.push({ id: uid('r'), targetType: 'post', targetId: p.id, reporterGuestId: 'system',
        reason: 'Possible self-harm content — supportive review', status: 'pending', createdAt: now() });
    }
    return ok({ post: postView(state, p, g), held: p.status === 'pending',
      support: scan.selfHarm ? SUPPORT_TEXT : null }, 201);
  }

  if ((method === 'PATCH' || method === 'DELETE') && (seg[0] === 'posts' || seg[0] === 'confessions') && seg[1]) {
    const g = authGuest(state, req, true); requireActive(g);
    const p = findPost(state, seg[1]);
    if (p.guestId !== g.id && !isAdmin(state, g)) throw err(403, 'You can only change your own post.');
    if (method === 'DELETE') { p.status = 'removed'; p.updatedAt = now(); return ok({ removed: true }); }
    const v = validateConfession(state, { ...p, ...body });
    const scan = scanSafety(v.title + '\n' + v.body);
    Object.assign(p, v, { updatedAt: now(),
      status: scan.flags.length ? 'pending' : 'published',
      flagReason: scan.flags.length ? 'Auto-held for review: contains ' + scan.flags.join(', ') + '.' : null });
    return ok({ post: postView(state, p, g), held: p.status === 'pending' });
  }

  if (method === 'POST' && (seg[0] === 'posts' || seg[0] === 'confessions') && seg[2] === 'vote') {
    const g = authGuest(state, req, true); requireActive(g);
    rateLimit(state, g.id, 'vote', 300, 3600000);
    const p = findPost(state, seg[1]);
    if (p.status !== 'published') throw err(404, 'Post not found.');
    const dir = Number(body.dir);
    if (![1, -1, 0].includes(dir)) throw err(400, 'Vote direction must be 1, -1 or 0.');
    const existing = state.votes.find((v) => v.guestId === g.id && v.postId === p.id);
    const prev = existing ? existing.dir : 0;
    if (dir === 0) state.votes = state.votes.filter((v) => v !== existing);
    else if (existing) { existing.dir = dir; existing.updatedAt = now(); }
    else state.votes.push({ id: g.id + ':' + p.id, guestId: g.id, postId: p.id, dir, createdAt: now() });
    if (dir === 1 && prev !== 1 && p.guestId !== g.id) {
      notify(state, p.guestId, 'upvote', 'Someone upvoted your post "' + p.title + '".', '#/post/' + p.publicId);
    }
    const view = postView(state, p, g);
    return ok({ score: view.score, myVote: view.myVote, post: view });
  }

  if (method === 'POST' && (seg[0] === 'posts' || seg[0] === 'confessions') && seg[2] === 'react') {
    const g = authGuest(state, req, true); requireActive(g);
    rateLimit(state, g.id, 'react', 120, 3600000);
    const p = findPost(state, seg[1]);
    if (p.status !== 'published') throw err(404, 'Post not found.');
    const type = normalizeReaction(body.type);
    const existing = state.reactions.find((r) => r.guestId === g.id && r.postId === p.id);
    if (!body.type) { state.reactions = state.reactions.filter((r) => r !== existing); }
    else {
      if (!type) throw err(400, 'Unknown reaction.');
      if (existing) existing.type = type;
      else state.reactions.push({ id: g.id + ':' + p.id, guestId: g.id, postId: p.id, type, createdAt: now() });
      if (p.guestId !== g.id) notify(state, p.guestId, 'reaction', 'Someone reacted ' + type + ' to your post "' + p.title + '".', '#/post/' + p.publicId);
    }
    return ok({ post: postView(state, p, g) });
  }

  if (method === 'POST' && (seg[0] === 'posts' || seg[0] === 'confessions') && seg[2] === 'save') {
    const g = authGuest(state, req, true);
    const p = findPost(state, seg[1]);
    const ex = state.saved_posts.find((s) => s.guestId === g.id && s.postId === p.id);
    if (ex) state.saved_posts = state.saved_posts.filter((s) => s !== ex);
    else state.saved_posts.push({ id: g.id + ':' + p.id, guestId: g.id, postId: p.id, createdAt: now() });
    return ok({ saved: !ex, post: postView(state, p, g) });
  }

  if (method === 'POST' && (seg[0] === 'posts' || seg[0] === 'confessions') && (seg[2] === 'report' || seg[2] === 'block')) {
    const g = authGuest(state, req, true); requireActive(g);
    const p = findPost(state, seg[1]);
    if (seg[2] === 'block') {
      if (p.guestId === g.id) throw err(400, 'You cannot block yourself.');
      if (!state.blocked_users.some((b) => b.guestId === g.id && b.blockedGuestId === p.guestId)) {
        state.blocked_users.push({ id: uid('b'), guestId: g.id, blockedGuestId: p.guestId, alias: p.alias, createdAt: now() });
      }
      return ok({ blocked: true, alias: isAdminGuestId(state, p.guestId) ? ADMIN_NAME : p.alias });
    }
    rateLimit(state, g.id, 'report', 20, 3600000);
    const reason = clean(body.reason, 300) || 'Reported by a guest';
    if (state.reports.some((r) => r.targetType === 'post' && r.targetId === p.id && r.reporterGuestId === g.id && r.status === 'pending')) {
      return ok({ reported: true, duplicate: true });
    }
    state.reports.push({ id: uid('r'), targetType: 'post', targetId: p.id, reporterGuestId: g.id,
      reporterAlias: g.alias || null, reason, status: 'pending', createdAt: now() });
    return ok({ reported: true });
  }

  if (method === 'POST' && path === '/comments') {
    const g = authGuest(state, req, true); requireActive(g);
    rateLimit(state, g.id, 'comment', 40, 3600000);
    const p = findPost(state, clean(body.postId, 40));
    if (p.status !== 'published') throw err(404, 'Post not found.');
    const text = clean(body.body, 2000);
    if (text.length < 1) throw err(400, 'Write a comment first.');
    let parent = null;
    if (body.parentId) {
      parent = state.comments.find((c) => c.id === body.parentId && c.postId === p.id && c.status === 'published');
      if (!parent) throw err(404, 'Parent comment not found.');
    }
    const scan = scanSafety(text);
    const c = { id: uid('c'), postId: p.id, parentId: parent ? parent.id : null, guestId: g.id,
      alias: alias(), authorIpHash: reqIpHash || null, authorDeviceHash: reqDeviceHash || null,
      body: text, status: scan.flags.length ? 'pending' : 'published',
      flagReason: scan.flags.length ? 'Auto-held: contains ' + scan.flags.join(', ') + '.' : null, createdAt: now() };
    state.comments.push(c);
    if (c.status === 'published') {
      if (parent && parent.guestId !== g.id) notify(state, parent.guestId, 'reply', 'Someone replied to your comment on "' + p.title + '".', '#/post/' + p.publicId);
      else if (p.guestId !== g.id) notify(state, p.guestId, 'comment', 'New anonymous comment on your post "' + p.title + '".', '#/post/' + p.publicId);
    }
    if (scan.selfHarm) state.reports.push({ id: uid('r'), targetType: 'comment', targetId: c.id, reporterGuestId: 'system', reason: 'Possible self-harm content — supportive review', status: 'pending', createdAt: now() });
    return ok({ comment: commentView(state, c, g), held: c.status === 'pending', support: scan.selfHarm ? SUPPORT_TEXT : null }, 201);
  }

  if (seg[0] === 'comments' && seg[1] && (method === 'DELETE' || (method === 'POST' && ['react', 'report', 'block', 'vote'].includes(seg[2])))) {
    const g = authGuest(state, req, true); requireActive(g);
    const c = state.comments.find((x) => x.id === seg[1]);
    if (!c) throw err(404, 'Comment not found.');
    if (method === 'DELETE') {
      if (c.guestId !== g.id && !isAdmin(state, g)) throw err(403, 'You can only delete your own comment.');
      c.status = 'removed'; return ok({ removed: true });
    }
    if (seg[2] === 'vote') {
      rateLimit(state, g.id, 'vote', 300, 3600000);
      const dir = Number(body.dir);
      if (![1, -1, 0].includes(dir)) throw err(400, 'Vote direction must be 1, -1 or 0.');
      const existing = state.comment_votes.find((v) => v.guestId === g.id && v.commentId === c.id);
      if (dir === 0) state.comment_votes = state.comment_votes.filter((v) => v !== existing);
      else if (existing) { existing.dir = dir; existing.updatedAt = now(); }
      else state.comment_votes.push({ id: g.id + ':' + c.id, guestId: g.id, commentId: c.id, dir, createdAt: now() });
      const view = commentView(state, c, g);
      return ok({ score: view.score, myVote: view.myVote, comment: view });
    }
    if (seg[2] === 'react') {
      const type = normalizeReaction(body.type);
      const ex = state.comment_reactions.find((r) => r.guestId === g.id && r.commentId === c.id);
      if (!body.type) state.comment_reactions = state.comment_reactions.filter((r) => r !== ex);
      else {
        if (!type) throw err(400, 'Unknown reaction.');
        if (ex) ex.type = type;
        else state.comment_reactions.push({ id: g.id + ':' + c.id, guestId: g.id, commentId: c.id, type, createdAt: now() });
      }
      return ok({ comment: commentView(state, c, g) });
    }
    if (seg[2] === 'block') {
      if (c.guestId === g.id) throw err(400, 'You cannot block yourself.');
      if (!state.blocked_users.some((b) => b.guestId === g.id && b.blockedGuestId === c.guestId)) {
        state.blocked_users.push({ id: uid('b'), guestId: g.id, blockedGuestId: c.guestId, alias: c.alias, createdAt: now() });
      }
      return ok({ blocked: true, alias: isAdminGuestId(state, c.guestId) ? ADMIN_NAME : c.alias });
    }
    rateLimit(state, g.id, 'report', 20, 3600000);
    if (!state.reports.some((r) => r.targetType === 'comment' && r.targetId === c.id && r.reporterGuestId === g.id && r.status === 'pending')) {
      state.reports.push({ id: uid('r'), targetType: 'comment', targetId: c.id, reporterGuestId: g.id,
        reporterAlias: g.alias || null, reason: clean(body.reason, 300) || 'Reported by a guest', status: 'pending', createdAt: now() });
    }
    return ok({ reported: true });
  }

  if (method === 'GET' && path === '/polls') {
    const blocked = blockedIds(state, guest);
    let polls = state.polls.filter((p) => p.status === 'published' && !blocked.has(p.guestId));
    const cat = query.get('category'); const q = clean(query.get('q'), 120).toLowerCase();
    if (cat) polls = polls.filter((p) => p.category === cat);
    if (q) polls = polls.filter((p) => p.question.toLowerCase().includes(q));
    const views = polls.map((p) => pollView(state, p, guest));
    if (query.get('filter') === 'trending') views.sort((a, b) => b.totalVotes - a.totalVotes || b.createdAt - a.createdAt);
    else views.sort((a, b) => b.createdAt - a.createdAt);
    return ok({ polls: views.slice(0, 50) });
  }

  if (method === 'POST' && path === '/polls') {
    const g = authGuest(state, req, true); requireActive(g);
    rateLimit(state, g.id, 'poll', 6, 3600000);
    const question = clean(body.question, 200);
    const options = Array.isArray(body.options) ? body.options.map((o) => clean(o, 90)).filter(Boolean) : [];
    if (question.length < 5) throw err(400, 'Write a poll question.');
    if (options.length < 2 || options.length > 6) throw err(400, 'Add 2 to 6 options.');
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw err(400, 'Options must be different.');
    const scan = scanSafety(question + ' ' + options.join(' '));
    if (scan.flags.length) throw err(400, 'Polls cannot contain contact details (' + scan.flags.join(', ') + ').');
    const days = Math.min(30, Math.max(1, parseInt(body.expiryDays || '3', 10) || 3));
    const poll = { id: uid('poll'), guestId: g.id, alias: alias(),
      authorIpHash: reqIpHash || null, authorDeviceHash: reqDeviceHash || null, question,
      category: 'general', status: 'published',
      createdAt: now(), expiresAt: now() + days * 86400000, resultNotified: false };
    state.polls.push(poll);
    options.forEach((text, i) => state.poll_options.push({ id: uid('opt'), pollId: poll.id, text, sort: i }));
    return ok({ poll: pollView(state, poll, g) }, 201);
  }

  if (method === 'POST' && seg[0] === 'polls' && seg[2] === 'vote') {
    const g = authGuest(state, req, true); requireActive(g);
    const poll = state.polls.find((p) => p.id === seg[1] && p.status === 'published');
    if (!poll) throw err(404, 'Poll not found.');
    if (poll.expiresAt <= now()) throw err(400, 'This poll has ended.');
    const opt = state.poll_options.find((o) => o.id === body.optionId && o.pollId === poll.id);
    if (!opt) throw err(400, 'Choose a valid option.');
    if (state.poll_votes.some((v) => v.guestId === g.id && v.pollId === poll.id)) throw err(409, 'You already voted in this poll.');
    state.poll_votes.push({ id: g.id + ':' + poll.id, guestId: g.id, pollId: poll.id, optionId: opt.id, createdAt: now() });
    return ok({ poll: pollView(state, poll, g) });
  }

  if (method === 'DELETE' && seg[0] === 'polls' && seg[1]) {
    const g = authGuest(state, req, true);
    const poll = state.polls.find((p) => p.id === seg[1]);
    if (!poll) throw err(404, 'Poll not found.');
    if (poll.guestId !== g.id && !isAdmin(state, g)) throw err(403, 'You can only delete your own poll.');
    poll.status = 'removed'; return ok({ removed: true });
  }

  if (method === 'GET' && path === '/search') {
    const q = clean(query.get('q'), 120).toLowerCase();
    if (!q) return ok({ posts: [], polls: [], categories: [] });
    const blocked = blockedIds(state, guest);
    const posts = state.confessions.filter((p) => p.status === 'published' && !blocked.has(p.guestId) &&
      (p.title + ' ' + p.body + ' ' + p.category + ' ' + p.tags.join(' ')).toLowerCase().includes(q))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map((p) => postView(state, p, guest));
    const polls = state.polls.filter((p) => p.status === 'published' && p.question.toLowerCase().includes(q))
      .slice(0, 20).map((p) => pollView(state, p, guest));
    const categories = state.categories.filter((c) => c.active && c.name.toLowerCase().includes(q)).map((c) => c.name);
    return ok({ posts, polls, categories, communities: categories });
  }

  if (method === 'GET' && path === '/dashboard') {
    const g = authGuest(state, req, true);
    const mine = state.confessions.filter((p) => p.guestId === g.id && p.status !== 'removed')
      .sort((a, b) => b.createdAt - a.createdAt).map((p) => postView(state, p, g));
    const savedIds = new Set(state.saved_posts.filter((s) => s.guestId === g.id).map((s) => s.postId));
    const saved = state.confessions.filter((p) => savedIds.has(p.id) && p.status === 'published')
      .map((p) => postView(state, p, g));
    const myPolls = state.polls.filter((p) => p.guestId === g.id && p.status !== 'removed')
      .sort((a, b) => b.createdAt - a.createdAt).map((p) => pollView(state, p, g));
    return ok({ mine, saved, myPolls, suspended: !!g.suspended, isAdmin: isAdmin(state, g),
      displayName: isAdmin(state, g) ? ADMIN_NAME : null,
      openReports: isAdmin(state, g) ? state.reports.filter((r) => r.status === 'pending').length : 0,
      blocked: state.blocked_users.filter((b) => b.guestId === g.id).map((b) => ({ id: b.id, alias: b.alias, createdAt: b.createdAt })),
      appeals: state.appeals.filter((a) => a.guestId === g.id).sort((a, b) => b.createdAt - a.createdAt)
        .map((a) => ({ id: a.id, message: a.message, status: a.status, createdAt: a.createdAt })) });
  }

  if (method === 'DELETE' && seg[0] === 'blocked' && seg[1]) {
    const g = authGuest(state, req, true);
    const b = state.blocked_users.find((x) => x.id === seg[1] && x.guestId === g.id);
    if (!b) throw err(404, 'Blocked entry not found.');
    state.blocked_users = state.blocked_users.filter((x) => x !== b);
    return ok({ unblocked: true });
  }

  if (method === 'GET' && path === '/notifications') {
    const g = authGuest(state, req, true);
    for (const poll of state.polls) {
      if (poll.guestId === g.id && poll.status === 'published' && poll.expiresAt <= now() && !poll.resultNotified) {
        poll.resultNotified = true;
        const v = pollView(state, poll, g);
        const top = [...v.options].sort((a, b) => b.votes - a.votes)[0];
        notify(state, g.id, 'poll', 'Your poll "' + poll.question + '" ended with ' + v.totalVotes + ' votes' + (top ? '. Top: ' + top.text + ' (' + top.votes + ').' : '.'), '#/polls');
      }
    }
    const list = state.notifications.filter((n) => n.guestId === g.id)
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 60)
      .map((n) => ({ id: n.id, type: n.type, text: n.text, link: n.link, read: n.read, createdAt: n.createdAt }));
    return ok({ notifications: list, unread: list.filter((n) => !n.read).length });
  }
  if (method === 'POST' && path === '/notifications/read') {
    const g = authGuest(state, req, true);
    for (const n of state.notifications) if (n.guestId === g.id) n.read = true;
    return ok({ read: true });
  }

  if (method === 'POST' && path === '/appeals') {
    const g = authGuest(state, req, true);
    rateLimit(state, g.id, 'appeal', 3, 86400000);
    const message = clean(body.message, 1000);
    if (message.length < 10) throw err(400, 'Explain your appeal in at least 10 characters.');
    const a = { id: uid('a'), guestId: g.id, message, status: 'pending', createdAt: now() };
    state.appeals.push(a);
    return ok({ appeal: { id: a.id, status: a.status } }, 201);
  }

  if (method === 'POST' && path === '/ai') {
    const g = authGuest(state, req, true); requireActive(g);
    if (state.settings.aiEnabled === false) throw err(403, 'AI Post Helper is turned off by the admin.');
    rateLimit(state, g.id, 'ai', 40, 3600000);
    const text = clean(body.text, 4000); const mode = clean(body.mode, 20);
    if (text.length < 3) throw err(400, 'Write something first, then ask the AI Post Helper.');
    const scan = scanSafety(text);
    const words = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 3);
    const key = words.slice(0, 4).join(' ') || 'this topic';
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    let result;
    if (mode === 'titles') {
      result = { suggestions: [cap(key) + ' — what does everyone think?', 'My experience with ' + key.toLowerCase(),
        'Let us talk about ' + key.toLowerCase(), cap(key) + ': my story', 'A question about ' + key.toLowerCase()] };
    } else if (mode === 'rewrite') {
      let t = text.replace(/\s+/g, ' ').trim();
      t = t.replace(/\bi\b/g, 'I');
      if (!/[.!?…]$/.test(t)) t += '.';
      t = t.split(/(?<=[.!?])\s+/).map((s) => cap(s)).join(' ');
      result = { rewritten: t, note: 'Polished for clarity and anonymity. Check names/places before posting — remove anything that could identify you or someone else.' };
    } else if (mode === 'reply') {
      result = { suggestions: ['Thank you for trusting us with this. You are not alone in feeling this way.',
        'That sounds really heavy to carry alone. I hope writing it here helped, even a little.',
        'No judgement here. Whatever you decide next, you deserve kindness — including from yourself.'] };
    } else if (mode === 'safety') {
      result = { safe: scan.flags.length === 0, flags: scan.flags,
        advice: scan.flags.length ? 'Remove ' + scan.flags.join(', ') + ' before posting. Contact details are auto-held for review.'
          : 'No contact details detected. Still avoid real names, school/office names, or photos that identify someone without consent.',
        support: scan.selfHarm ? SUPPORT_TEXT : null };
    } else { // support
      result = { message: scan.selfHarm ? SUPPORT_TEXT
        : 'I hear you. Carrying this alone is hard, and writing it down is already a brave step. ' +
          'You do not have to solve everything today — one small, kind step for yourself is enough. ' +
          'If it helps, turn this into an anonymous post and let the community respond with support.',
        support: scan.selfHarm ? SUPPORT_TEXT : null };
    }
    return ok({ ai: true, mode, ...result,
      disclaimer: 'AI Post Helper — on-device writing help, not a human. It never posts fake content.' });
  }

  if (method === 'POST' && path === '/admin/claim') {
    const g = authGuest(state, req, true);
    const ipHash = adminIpHash(req);
    rateLimit(state, g.id, 'admin-claim', 5, 3600000);
    if (ipHash) rateLimit(state, 'ip:' + ipHash.slice(0, 16), 'admin-claim-ip', 10, 3600000);
    const code = process.env.ADMIN_SETUP_CODE;
    if (!code) throw err(403, 'ADMIN_SETUP_CODE is not set on the server yet.');
    if (!timingEq(clean(body.code, 200), code)) throw err(401, 'Wrong setup code.');
    if (!Array.isArray(state.settings.adminGuestIds)) {
      state.settings.adminGuestIds = state.settings.adminGuestId ? [state.settings.adminGuestId] : [];
    }
    if (isAdmin(state, g)) {
      if (!state.settings.adminClaimIpHash && ipHash) state.settings.adminClaimIpHash = ipHash;
      return ok({ admin: true, already: true });
    }
    if (!state.settings.adminGuestId) {
      state.settings.adminGuestId = g.id;
      state.settings.adminGuestIds = [g.id];
      state.settings.adminClaimIpHash = ipHash || null;
      logMod(state, 'admin', 'admin-claim', 'Admin claimed by guest ' + guestRef(g.id));
      return ok({ admin: true });
    }
    // Admin already claimed: the same device/network (same IP) may claim again
    // in another browser with the setup code. Only an HMAC hash of the IP is
    // stored, never the raw IP. Legacy claims made before IP binding existed
    // bind to the IP of the first correct-code re-claim.
    if (!state.settings.adminClaimIpHash || (ipHash && timingEq(ipHash, state.settings.adminClaimIpHash))) {
      if (!state.settings.adminClaimIpHash && ipHash) state.settings.adminClaimIpHash = ipHash;
      if (!state.settings.adminGuestIds.includes(g.id)) state.settings.adminGuestIds.push(g.id);
      logMod(state, 'admin', 'admin-reclaim', 'Admin re-claimed from the original network by guest ' + guestRef(g.id));
      return ok({ admin: true, reclaim: true });
    }
    throw err(403, 'Admin has already been claimed from another device/network. Use the original device/network, or restore your guest code from Settings.');
  }

  if (method === 'GET' && path === '/admin') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    const day = now() - 86400000; const week = now() - 7 * 86400000;
    const stats = {
      guests: state.guests.length,
      activeDay: state.guests.filter((x) => (x.lastSeenAt || 0) > day).length,
      activeWeek: state.guests.filter((x) => (x.lastSeenAt || 0) > week).length,
      confessions: state.confessions.filter((p) => p.status === 'published').length,
      posts: state.confessions.filter((p) => p.status === 'published').length,
      votes: state.votes.length + state.comment_votes.length,
      pendingPosts: state.confessions.filter((p) => p.status === 'pending').length,
      comments: state.comments.filter((c) => c.status === 'published').length,
      reactions: state.reactions.length + state.comment_reactions.length,
      polls: state.polls.filter((p) => p.status === 'published').length,
      pendingReports: state.reports.filter((r) => r.status === 'pending').length,
      banned: state.bans.filter((b) => b.active).length,
      removed: state.confessions.filter((p) => p.status === 'removed').length + state.comments.filter((c) => c.status === 'removed').length,
      suspended: state.guests.filter((x) => x.suspended).length
    };
    const describeReport = (r) => {
      let target = null;
      if (r.targetType === 'post') { const p = state.confessions.find((x) => x.id === r.targetId); if (p) target = { publicId: p.publicId, title: p.title, status: p.status }; }
      else { const c = state.comments.find((x) => x.id === r.targetId); if (c) target = { commentId: c.id, body: c.body.slice(0, 160), status: c.status }; }
      return { id: r.id, targetType: r.targetType, reason: r.reason, status: r.status, createdAt: r.createdAt, target };
    };
    return ok({ stats,
      pending: state.confessions.filter((p) => p.status === 'pending').map((p) => postView(state, p, g)),
      pendingComments: state.comments.filter((c) => c.status === 'pending')
        .map((c) => ({ ...commentView(state, c, g), flagReason: c.flagReason })),
      reports: state.reports.filter((r) => r.status === 'pending').sort((a, b) => b.createdAt - a.createdAt).map(describeReport),
      reportGroups: reportGroups(state),
      bans: [...state.bans].sort((a, b) => b.createdAt - a.createdAt).map(banView),
      recentPosts: [...state.confessions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map((p) => postView(state, p, g)),
      polls: state.polls.filter((p) => p.status !== 'removed').slice(0, 30).map((p) => pollView(state, p, g)),
      guests: state.guests.map((x) => ({ ref: guestRef(x.id), createdAt: x.createdAt, suspended: !!x.suspended,
        isAdmin: isAdminGuestId(state, x.id), alias: isAdminGuestId(state, x.id) ? ADMIN_NAME : (x.alias || null),
        banned: !!activeBan(state, x.id, x.ipHash || '', x.deviceHash || ''),
        posts: state.confessions.filter((p) => p.guestId === x.id).length,
        comments: state.comments.filter((c) => c.guestId === x.id).length })),
      categories: state.categories, settings: { announcement: state.settings.announcement || '', aiEnabled: state.settings.aiEnabled !== false },
      appeals: state.appeals.filter((a) => a.status === 'pending')
        .map((a) => ({ id: a.id, message: a.message, guestRef: guestRef(a.guestId), createdAt: a.createdAt })),
      logs: [...state.moderation_logs].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    });
  }

  if (method === 'GET' && path === '/admin/reports') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    const groups = reportGroups(state);
    return ok({ groups, openReports: state.reports.filter((r) => r.status === 'pending').length,
      bans: [...state.bans].sort((a, b) => b.createdAt - a.createdAt).map(banView) });
  }

  if (method === 'GET' && path === '/admin/bans') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    return ok({ bans: [...state.bans].sort((a, b) => b.createdAt - a.createdAt).map(banView) });
  }

  if (method === 'POST' && path === '/admin/ban') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    // Resolve the target from a post, a comment, or a guest ref/id.
    let content = null; let post = null; let comment = null; let targetGuest = null;
    if (body.postId || body.publicId) {
      post = state.confessions.find((p) => p.publicId === (body.postId || body.publicId));
      if (!post) throw err(404, 'Post not found.');
      content = post;
    } else if (body.commentId) {
      comment = state.comments.find((c) => c.id === body.commentId);
      if (!comment) throw err(404, 'Comment not found.');
      content = comment;
      post = state.confessions.find((p) => p.id === comment.postId) || null;
    }
    if (content) targetGuest = state.guests.find((x) => x.id === content.guestId) || null;
    else if (body.guestRef) targetGuest = state.guests.find((x) => guestRef(x.id) === body.guestRef) || null;
    else if (body.guestId) targetGuest = state.guests.find((x) => x.id === body.guestId) || null;
    if (!targetGuest && !content) throw err(404, 'Ban target not found.');
    const targetGuestId = targetGuest ? targetGuest.id : content.guestId;
    if (isAdminGuestId(state, targetGuestId)) throw err(403, 'You cannot ban the admin.');
    if (targetGuestId === g.id) throw err(403, 'You cannot ban yourself.');
    const scopesIn = body.scopes && typeof body.scopes === 'object' ? body.scopes : {};
    const want = {
      guest: scopesIn.guest !== undefined ? !!scopesIn.guest : body.banGuest !== false,
      ip: scopesIn.ip !== undefined ? !!scopesIn.ip : body.banIp !== false,
      device: scopesIn.device !== undefined ? !!scopesIn.device : body.banDevice !== false
    };
    if (!want.guest && !want.ip && !want.device) throw err(400, 'Choose at least one ban type (account, IP or device).');
    // Collect every known hash: the content stamp plus the guest record's
    // latest. Legacy content may have neither — then that scope is skipped
    // with a warning instead of pretending it was banned.
    const ipHashes = new Set(); const deviceHashes = new Set();
    if (content && content.authorIpHash) ipHashes.add(content.authorIpHash);
    if (targetGuest && targetGuest.ipHash) ipHashes.add(targetGuest.ipHash);
    if (content && content.authorDeviceHash) deviceHashes.add(content.authorDeviceHash);
    if (targetGuest && targetGuest.deviceHash) deviceHashes.add(targetGuest.deviceHash);
    const warnings = [];
    if (want.ip && !ipHashes.size) warnings.push('IP unknown for this user (old post / never seen with an IP) — IP ban skipped.');
    if (want.device && !deviceHashes.size) warnings.push('Device unknown for this user (old post / no fingerprint) — device ban skipped.');
    const reason = clean(body.reason, 300) || 'Banned by admin';
    const aliasLabel = content ? content.alias : (targetGuest && targetGuest.alias) || null;
    const base = { groupId: uid('bangrp'), reason, alias: aliasLabel, postPublicId: post ? post.publicId : null,
      commentId: comment ? comment.id : null, createdAt: now(), active: true };
    const created = [];
    const already = (row) => state.bans.some((b) => b.active &&
      (b.guestId || null) === (row.guestId || null) &&
      (b.ipHash || null) === (row.ipHash || null) &&
      (b.deviceHash || null) === (row.deviceHash || null));
    const addRow = (fields) => {
      const row = { id: uid('ban'), guestId: null, ipHash: null, deviceHash: null, ...base, ...fields };
      if (!already(row)) { state.bans.push(row); created.push(row); }
    };
    addRow({ guestId: want.guest ? targetGuestId : null,
      ipHash: want.ip ? ([...ipHashes][0] || null) : null,
      deviceHash: want.device ? ([...deviceHashes][0] || null) : null });
    // Extra known IPs/devices get their own rows so every one is blocked.
    if (want.ip) for (const h of [...ipHashes].slice(1)) addRow({ ipHash: h });
    if (want.device) for (const h of [...deviceHashes].slice(1)) addRow({ deviceHash: h });
    let deleted = false;
    if (body.deletePost || body.deleteContent) {
      if (comment) { comment.status = 'removed'; deleted = true; }
      else if (post) { post.status = 'removed'; post.updatedAt = now(); deleted = true; }
    }
    if (content && body.resolveReports !== false) {
      for (const r of state.reports) {
        if (r.status === 'pending' && r.targetId === content.id) r.status = 'actioned';
      }
    }
    logMod(state, 'admin', 'ban', JSON.stringify({ guestRef: guestRef(targetGuestId),
      postPublicId: base.postPublicId, commentId: base.commentId, reason,
      scopes: { guest: want.guest, ip: want.ip && ipHashes.size > 0, device: want.device && deviceHashes.size > 0 }, deleted }));
    return ok({ banned: true, banIds: created.map((b) => b.id),
      scopes: { guest: want.guest, ip: want.ip && ipHashes.size > 0, device: want.device && deviceHashes.size > 0 },
      warnings, deleted, alias: aliasLabel });
  }

  if (method === 'POST' && path === '/admin/unban') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    let rows = [];
    if (body.banId) {
      const row = state.bans.find((b) => b.id === body.banId);
      if (!row) throw err(404, 'Ban not found.');
      // Unban the whole ban group (main row + extra IP/device rows), plus
      // any other active rows naming the same guest.
      rows = state.bans.filter((b) => b.active && (
        (row.groupId && b.groupId === row.groupId) ||
        (row.guestId && b.guestId === row.guestId) ||
        b.id === row.id));
      if (!rows.length && row.active) rows = [row];
    } else if (body.guestRef) {
      const target = state.guests.find((x) => guestRef(x.id) === body.guestRef);
      if (!target) throw err(404, 'Guest not found.');
      const mine = state.bans.filter((b) => b.active && b.guestId === target.id);
      const groupIds = new Set(mine.map((b) => b.groupId).filter(Boolean));
      rows = state.bans.filter((b) => b.active &&
        (b.guestId === target.id || (b.groupId && groupIds.has(b.groupId))));
    } else throw err(400, 'Give a banId or guestRef to unban.');
    if (!rows.length) throw err(404, 'No active ban found for that target.');
    for (const b of rows) { b.active = false; b.unbannedAt = now(); }
    logMod(state, 'admin', 'unban', JSON.stringify({ count: rows.length,
      guestRef: rows[0].guestId ? guestRef(rows[0].guestId) : null }));
    return ok({ unbanned: true, count: rows.length });
  }

  if (method === 'POST' && path === '/admin/action') {
    const g = authGuest(state, req, true); requireAdmin(state, g);
    const action = clean(body.action, 40);
    const post = body.publicId ? state.confessions.find((p) => p.publicId === body.publicId) : null;
    const comment = body.commentId ? state.comments.find((c) => c.id === body.commentId) : null;
    const guestByRef = body.guestRef ? state.guests.find((x) => guestRef(x.id) === body.guestRef) : null;
    if (action === 'approvePost' && post) { post.status = 'published'; post.flagReason = null; notify(state, post.guestId, 'moderation', 'Your post "' + post.title + '" was approved and is now public.', '#/post/' + post.publicId); }
    else if (action === 'removePost' && post) { post.status = 'removed'; notify(state, post.guestId, 'moderation', 'Your post "' + post.title + '" was removed by moderation. You can appeal from your profile.', '#/profile'); }
    else if (action === 'restorePost' && post) { post.status = 'published'; post.flagReason = null; }
    else if (action === 'approveComment' && comment) { comment.status = 'published'; comment.flagReason = null; }
    else if (action === 'removeComment' && comment) { comment.status = 'removed'; }
    else if (action === 'resolveReport') {
      const r = state.reports.find((x) => x.id === body.reportId);
      if (!r) throw err(404, 'Report not found.');
      r.status = body.removeTarget ? 'actioned' : 'dismissed';
      if (body.removeTarget) {
        if (r.targetType === 'post') { const p = state.confessions.find((x) => x.id === r.targetId); if (p) p.status = 'removed'; }
        else { const c = state.comments.find((x) => x.id === r.targetId); if (c) c.status = 'removed'; }
      }
    }
    else if (action === 'dismissReports') {
      const targetId = post ? post.id : comment ? comment.id : body.targetId;
      if (!targetId) throw err(404, 'Report target not found.');
      let count = 0;
      for (const r of state.reports) {
        if (r.status === 'pending' && r.targetId === targetId) { r.status = 'dismissed'; count++; }
      }
      if (!count) throw err(404, 'No pending reports for that target.');
    }
    else if ((action === 'suspendGuest' || action === 'unsuspendGuest') && guestByRef) {
      if (guestByRef.id === g.id) throw err(400, 'You cannot suspend yourself.');
      if (action === 'suspendGuest' && isAdmin(state, guestByRef)) throw err(403, 'You cannot suspend the admin.');
      guestByRef.suspended = action === 'suspendGuest';
      notify(state, guestByRef.id, 'moderation', guestByRef.suspended ? 'Your guest identity was suspended by moderation. You can appeal from your profile.' : 'Your suspension was lifted. Welcome back.', '#/profile');
    }
    else if (action === 'deletePoll') {
      const poll = state.polls.find((p) => p.id === body.pollId);
      if (!poll) throw err(404, 'Poll not found.');
      poll.status = 'removed';
    }
    else if (action === 'toggleCategory') {
      const c = state.categories.find((x) => x.id === body.categoryId);
      if (!c) throw err(404, 'Category not found.');
      c.active = !c.active;
    }
    else if (action === 'addCategory') {
      const name = clean(body.name, 40);
      if (name.length < 2) throw err(400, 'Community name is too short.');
      if (state.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw err(409, 'Community already exists.');
      state.categories.push({ id: uid('cat'), name, active: true });
    }
    else if (action === 'updateSettings') {
      if (typeof body.announcement === 'string') state.settings.announcement = clean(body.announcement, 300);
      if (typeof body.aiEnabled === 'boolean') state.settings.aiEnabled = body.aiEnabled;
    }
    else if (action === 'resolveAppeal') {
      const a = state.appeals.find((x) => x.id === body.appealId);
      if (!a) throw err(404, 'Appeal not found.');
      a.status = body.approve ? 'approved' : 'rejected';
      if (body.approve) { const u = state.guests.find((x) => x.id === a.guestId); if (u) u.suspended = false; }
      notify(state, a.guestId, 'moderation', 'Your appeal was ' + a.status + '.', '#/profile');
    }
    else throw err(400, 'Unknown admin action or missing target.');
    logMod(state, 'admin', action, JSON.stringify({ publicId: body.publicId || null, commentId: body.commentId || null, guestRef: body.guestRef || null }));
    return ok({ done: true, action });
  }

  throw err(404, 'Not found.');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    let data = ''; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > 700000) { reject(err(413, 'Request too large.')); req.destroy(); } else data += chunk; });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (_) { reject(err(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

async function handler(req, res) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(body));
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = url.pathname.replace(/^\/api/, '') || '/';
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};
    const result = await withState((state) => route(state, req, path, url.searchParams, body || {}));
    send(result.status, result.body);
  } catch (e) {
    const payload = { error: e.status ? e.message : 'Something went wrong. Please try again.' };
    if (e.banned) { payload.banned = true; if (e.reason) payload.reason = e.reason; }
    send(e.status || 500, payload);
    if (!e.status) console.error(e);
  }
}

module.exports = handler;
module.exports._test = { scanSafety, REACTIONS };
