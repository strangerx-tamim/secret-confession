'use strict';
/* SECRET frontend — anonymous communities, guest-only, no login/signup. */
const $app = document.getElementById('app');
let guest = null;
try { guest = JSON.parse(localStorage.getItem('secret_guest') || 'null'); } catch (e) { guest = null; }
let boot = { categories: [], communityCounts: {}, totalPosts: 0, moods: [], isAdmin: false, announcement: '', aiEnabled: true };
let renderSeq = 0;
let pendingImage = null;

/* Stored category values stay as they are in the database (existing posts
   keep working); the UI display-maps them to neutral community names. */
const COMMUNITY_MAP = {
  'Bangladesh': 'Bangladesh', 'Love': 'People', 'Crush': 'AskSECRET',
  'Relationship': 'Advice', 'Friendship': 'Friendship', 'College Life': 'CollegeLife',
  'Family': 'Family', 'Personal Secrets': 'Secrets', 'Funny': 'Funny',
  'Sad': 'Vent', 'Life Stories': 'LifeStories', 'Other': 'Other'
};
const COMMUNITY_DESC = {
  Bangladesh: 'News, life and discussion from Bangladesh.',
  People: 'Stories and discussion about the people in our lives.',
  AskSECRET: 'Ask the community anything, anonymously.',
  Advice: 'Get anonymous advice on everyday situations.',
  Friendship: 'Friends, groups and everything between.',
  CollegeLife: 'Campus life, classes, exams and student stories.',
  Family: 'Family matters, shared anonymously.',
  Secrets: 'Things you have never told anyone.',
  Funny: 'The funniest anonymous stories and moments.',
  Vent: 'A place to let it out. Be kind in the comments.',
  LifeStories: 'Real stories from real lives, told anonymously.',
  Other: 'Everything that does not fit anywhere else.'
};
const communityName = (stored) => COMMUNITY_MAP[stored] || String(stored || 'Other').replace(/\s+/g, '');
const storedFor = (display) => {
  const hit = Object.keys(COMMUNITY_MAP).find((k) => COMMUNITY_MAP[k].toLowerCase() === String(display).toLowerCase());
  if (hit) return hit;
  return boot.categories.find((c) => communityName(c).toLowerCase() === String(display).toLowerCase()) || null;
};
const FLAIR_MAP = { 'In Love': 'Story', Happy: 'Story', Sad: 'Vent', Confused: 'Question',
  Angry: 'Vent', Hopeful: 'Story', Lonely: 'Vent', Nervous: 'Question', Peaceful: 'Story' };
const flairName = (mood) => (mood ? (FLAIR_MAP[mood] || mood) : null);

let joined = [];
try { joined = JSON.parse(localStorage.getItem('secret_joined') || '[]'); } catch (e) { joined = []; }
const isJoined = (stored) => joined.includes(stored);
function toggleJoin(stored) {
  joined = isJoined(stored) ? joined.filter((x) => x !== stored) : joined.concat(stored);
  localStorage.setItem('secret_joined', JSON.stringify(joined));
}

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function toast(msg, isErr) {
  const wrap = document.getElementById('toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
/* Device fingerprint for ban enforcement: a stable SHA-256 hash of canvas +
   device signals, kept in localStorage and sent as x-device-id. Only the
   hash leaves the browser; clearing site data recomputes the same hash on
   the same device, so a device ban cannot be dodged by starting fresh. */
let deviceId = '';
try { deviceId = localStorage.getItem('secret_device') || ''; } catch (e) { deviceId = ''; }
async function computeDeviceId() {
  if (/^[a-f0-9]{64}$/.test(deviceId)) return deviceId;
  let canvasData = '';
  try {
    const c = document.createElement('canvas'); c.width = 240; c.height = 60;
    const ctx = c.getContext('2d');
    ctx.textBaseline = 'top'; ctx.font = '16px Manrope, sans-serif'; ctx.fillStyle = '#E5486C';
    ctx.fillText('SECRET 🔑 fingerprint', 4, 6);
    ctx.font = '13px Georgia, serif'; ctx.fillStyle = '#F2B25C';
    ctx.fillText('anonymous communities § 12345', 4, 30);
    ctx.fillStyle = 'rgba(183,156,237,.7)'; ctx.beginPath(); ctx.arc(205, 28, 17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(47,191,143,.6)'; ctx.fillRect(150, 38, 60, 14);
    canvasData = c.toDataURL();
  } catch (e) { canvasData = ''; }
  const parts = [navigator.userAgent, navigator.language, (navigator.languages || []).join(','),
    screen.width + 'x' + screen.height + 'x' + screen.colorDepth,
    screen.availWidth + 'x' + screen.availHeight,
    (Intl.DateTimeFormat().resolvedOptions().timeZone || ''),
    navigator.hardwareConcurrency || '', navigator.deviceMemory || '',
    navigator.platform || '', navigator.maxTouchPoints || '', canvasData];
  const raw = parts.join('|');
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    deviceId = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    let out = ''; let h = 0x811c9dc5;
    for (let round = 0; round < 8; round++) {
      for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i) + round; h = Math.imul(h, 0x01000193); }
      out += (h >>> 0).toString(16).padStart(8, '0');
    }
    deviceId = out.slice(0, 64);
  }
  try { localStorage.setItem('secret_device', deviceId); } catch (e) { /* private mode */ }
  return deviceId;
}
let bannedShown = false;
function showBanned(reason) {
  if (bannedShown) return;
  bannedShown = true;
  document.title = 'Banned — SECRET';
  document.body.innerHTML = '<div class="banned-screen"><div class="banned-card">' +
    '<span class="brand-mark"><svg viewBox="0 0 24 24" fill="#FFF3E8" aria-hidden="true"><circle cx="12" cy="9" r="4.2"/><path d="M10.1 12.4h3.8l1.5 7.1H8.6z"/></svg></span>' +
    '<div class="brand-name">SECRET<span class="brand-dot">.</span></div>' +
    '<h1>You are banned from SECRET</h1>' +
    '<p class="muted">This device and network connection can no longer access SECRET. ' +
    'Creating a new guest will not restore access.</p>' +
    (reason ? '<p class="banned-reason">Reason: ' + esc(reason) + '</p>' : '') +
    '</div></div>';
}
function confirmModal(title, text, confirmLabel) {
  return new Promise((resolve) => {
    const wrap = document.getElementById('modalWrap');
    wrap.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true"><h3>' + esc(title) + '</h3><p class="muted">' + esc(text) + '</p>' +
      '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button><button class="btn btn-danger" data-m="ok">' + esc(confirmLabel || 'Confirm') + '</button></div></div></div>';
    wrap.querySelector('[data-m=cancel]').onclick = () => { wrap.innerHTML = ''; resolve(false); };
    wrap.querySelector('[data-m=ok]').onclick = () => { wrap.innerHTML = ''; resolve(true); };
    wrap.querySelector('.modal-bg').onclick = (e) => { if (e.target.classList.contains('modal-bg')) { wrap.innerHTML = ''; resolve(false); } };
  });
}
async function api(path, opts) {
  opts = opts || {};
  const headers = { 'Content-Type': 'application/json' };
  if (guest) { headers['x-guest-id'] = guest.guestId; headers['x-guest-token'] = guest.token; }
  if (deviceId) headers['x-device-id'] = deviceId;
  const res = await fetch('/api' + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.banned) showBanned(data.reason);
    const e = new Error(data.error || ('Request failed (' + res.status + ')'));
    e.banned = !!data.banned;
    throw e;
  }
  return data;
}
function saveGuest(g) { guest = g; localStorage.setItem('secret_guest', JSON.stringify(g)); }
async function ensureGuest() {
  if (guest && guest.guestId && guest.token) return;
  saveGuest(await api('/guest', { method: 'POST', body: {} }));
}
async function loadBoot() {
  try {
    boot = await api('/bootstrap');
    const badge = document.getElementById('notifBadge');
    if (boot.unread > 0) { badge.hidden = false; badge.textContent = boot.unread; } else badge.hidden = true;
    let rb = document.getElementById('reportsBtn');
    if (boot.isAdmin) {
      if (!rb) {
        rb = document.createElement('a');
        rb.id = 'reportsBtn'; rb.className = 'btn btn-ghost btn-sm'; rb.href = '#/reports';
        const actions = document.querySelector('.top-actions');
        if (actions) actions.insertBefore(rb, actions.lastElementChild);
      }
      rb.innerHTML = '🚩 Reports' + (boot.openReports ? '<span class="nav-count">' + boot.openReports + '</span>' : '');
    } else if (rb) rb.remove();
    renderRails();
  } catch (e) { /* keep defaults */ }
}
const skeleton = () => '<div class="feed-list"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
const emptyState = (big, title, text, cta) => '<div class="empty"><div class="big">' + big + '</div><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' + (cta || '') + '</div>';
const COMMUNITY_COLORS = {
  Bangladesh: '#2FBF8F', People: '#E5486C', AskSECRET: '#F2B25C', Advice: '#7FB3E8',
  Friendship: '#F28BB4', CollegeLife: '#9B8CF2', Family: '#E88B5A', Secrets: '#B79CED',
  Funny: '#F5D76E', Vent: '#8FA3C7', LifeStories: '#D98CB3', Other: '#A8B8A0'
};
const communityColor = (stored) => COMMUNITY_COLORS[communityName(stored)] || '#E5486C';
const communityIcon = (stored) => '<span class="comm-icon" style="--comm:' + communityColor(stored) + '">' + esc(communityName(stored).charAt(0)) + '</span>';
/* SECRETADMIN identity: golden neon tick badge (scalloped seal, gold
   gradient, glowing halo, shine sweep — see .admin-badge in styles.css). */
const ADMIN_BADGE = '<span class="admin-badge-wrap" title="SECRET Admin" role="img" aria-label="SECRET Admin verified"><span class="admin-badge"></span></span>';
function authorHtml(item, bold) {
  if (item && item.authorIsAdmin) return '<span class="admin-name">SECRETADMIN</span>' + ADMIN_BADGE;
  const name = 'u/' + esc((item && item.alias) || 'Anonymous');
  return bold ? '<b>' + name + '</b>' : name;
}

function renderRails() {
  const cats = boot.categories || [];
  const counts = boot.communityCounts || {};
  const side = document.getElementById('sidebar');
  if (side) {
    side.innerHTML =
      '<nav class="side-nav"><a href="#/" data-nav="home">⌂ Home</a><a href="#/popular" data-nav="popular">↗ Popular</a>' +
      '<a href="#/polls" data-nav="polls">▦ Polls</a><a href="#/ai" data-nav="ai">✦ AI Post Helper</a>' +
      (boot.isAdmin
        ? '<a href="#/reports" data-nav="reports">🚩 Reports' +
          (boot.openReports ? '<span class="nav-count">' + boot.openReports + '</span>' : '') + '</a>' +
          '<a href="#/admin" data-nav="admin">🛡 Admin panel</a>'
        : '') + '</nav>' +
      '<h4 class="side-head">Communities</h4><div class="side-comms">' +
      cats.map((c) => '<div class="side-comm"><a href="#/s/' + esc(communityName(c)) + '">' + communityIcon(c) +
        '<span class="side-comm-name">s/' + esc(communityName(c)) + '</span>' +
        (counts[c] ? '<span class="side-count">' + counts[c] + '</span>' : '') + '</a>' +
        '<button class="join-btn' + (isJoined(c) ? ' joined' : '') + '" data-act="join" data-cat="' + esc(c) + '">' +
        (isJoined(c) ? 'Joined' : 'Join') + '</button></div>').join('') + '</div>' +
      '<p class="side-note">Guest-only. No signup, no real names.</p>';
  }
  const rail = document.getElementById('rightrail');
  if (rail) {
    const popular = [...cats].sort((a, b) => (counts[b] || 0) - (counts[a] || 0)).slice(0, 5);
    rail.innerHTML =
      '<div class="rail-card"><h4>About SECRET</h4><p>Anonymous communities for Bangladesh and beyond. ' +
      'Post, upvote and discuss under a random alias — no account, no real name.</p>' +
      '<p class="rail-stat"><b>' + (boot.totalPosts || 0) + '</b> posts · <b>' + cats.length + '</b> communities</p>' +
      '<a class="btn btn-primary btn-sm rail-cta" href="#/create">Create Post</a></div>' +
      '<div class="rail-card"><h4>Popular communities</h4>' +
      popular.map((c, i) => '<a class="rail-comm" href="#/s/' + esc(communityName(c)) + '"><span class="rail-rank">' + (i + 1) + '</span>' + communityIcon(c) +
        '<span>s/' + esc(communityName(c)) + '</span>' +
        (counts[c] ? '<span class="side-count">' + counts[c] + ' posts</span>' : '') + '</a>').join('') + '</div>' +
      '<div class="rail-card"><h4>Community rules</h4><ol class="rail-rules">' +
      '<li>Be kind. No harassment or hate.</li><li>No private details of anyone.</li>' +
      '<li>No spam, scams or fake engagement.</li><li>Report anything that worries you.</li></ol>' +
      '<a class="small" href="#/guidelines">Full guidelines</a></div>';
  }
}

/* Facebook-style reactions: Like button in the action bar, hover/long-press
   opens a floating picker (Like/Love/Haha/Wow/Sad/Angry/Care), summary row
   above the action bar. Legacy stored values display-map onto this set. */
const REACTION_UI = [
  ['Like', '👍', '#2D88FF'], ['Love', '❤️', '#F33E58'], ['Haha', '😂', '#F7B125'],
  ['Wow', '😮', '#F7B125'], ['Sad', '😢', '#F7B125'], ['Angry', '😡', '#E9710F'],
  ['Care', '🤗', '#F7B125']
];
const LEGACY_RX = { Funny: 'Haha', Shocked: 'Wow', Relatable: 'Care', Fire: 'Love' };
const rxMeta = (type) => REACTION_UI.find(([t]) => t === type) || null;
function normalizeRx(type) {
  if (!type) return null;
  if (rxMeta(type)) return type;
  return LEGACY_RX[type] || null;
}
function normalizeCounts(counts) {
  const out = {}; for (const [t] of REACTION_UI) out[t] = 0;
  for (const k of Object.keys(counts || {})) {
    const t = normalizeRx(k);
    if (t) out[t] += counts[k] || 0;
  }
  return out;
}
function rxSummaryHtml(counts, my, commentsCount) {
  const total = REACTION_UI.reduce((s, [t]) => s + (counts[t] || 0), 0);
  if (!total) return '';
  const top = REACTION_UI.filter(([t]) => counts[t] > 0)
    .sort((a, b) => counts[b[0]] - counts[a[0]]).slice(0, 3);
  const circles = top.map(([t, emoji], i) =>
    '<span class="rx-circle" style="z-index:' + (3 - i) + '" title="' + t + ' ' + counts[t] + '">' + emoji + '</span>').join('');
  let label = '';
  if (total) {
    if (my && total === 1) label = 'You';
    else if (my) label = 'You and ' + (total - 1) + (total - 1 === 1 ? ' other' : ' others');
    else label = String(total);
  }
  return '<div class="react-summary">' +
    '<span class="rx-summary-left"><span class="rx-circles">' + circles + '</span><span class="rx-total">' + label + '</span></span>' +
    '</div>';
}
function likeBtnHtml(item, kind, id, commentsCount) {
  const my = normalizeRx(item.myReaction);
  const meta = my ? rxMeta(my) : null;
  return '<span class="react-wrap" data-kind="' + kind + '" data-id="' + esc(id) + '"' +
    ' data-my="' + (my || '') + '" data-comments="' + (commentsCount || 0) + '"' +
    ' data-counts="' + esc(JSON.stringify(normalizeCounts(item.reactions))) + '">' +
    '<button type="button" class="like-btn' + (meta ? ' reacted' : '') + '" data-act="like-' + kind + '" data-id="' + esc(id) + '"' +
    (meta ? ' style="color:' + meta[2] + '"' : '') +
    ' aria-haspopup="true" aria-expanded="false" aria-pressed="' + !!meta + '"' +
    ' aria-label="' + (meta ? 'You reacted ' + meta[0] + '. Tap to remove, hold for more reactions' : 'Like. Hold for more reactions') + '">' +
    '<span class="like-emoji">' + (meta ? meta[1] : '👍') + '</span>' +
    '<span class="like-label">' + (meta ? meta[0] : 'Like') + '</span></button></span>';
}
/* Summary + button for a post/comment; state kept in dataset for repainting. */
function reactionBlock(item, kind, id, commentsCount) {
  return { summary: rxSummaryHtml(normalizeCounts(item.reactions), normalizeRx(item.myReaction), commentsCount || 0),
    button: likeBtnHtml(item, kind, id, commentsCount) };
}
function paintReaction(wrap, counts, my) {
  if (!wrap) return;
  counts = normalizeCounts(counts); my = normalizeRx(my);
  wrap.dataset.counts = JSON.stringify(counts);
  wrap.dataset.my = my || '';
  const btn = wrap.querySelector('.like-btn');
  const meta = my ? rxMeta(my) : null;
  btn.classList.toggle('reacted', !!meta);
  btn.style.color = meta ? meta[2] : '';
  btn.setAttribute('aria-pressed', String(!!meta));
  btn.setAttribute('aria-label', meta
    ? 'You reacted ' + meta[0] + '. Tap to remove, hold for more reactions'
    : 'Like. Hold for more reactions');
  btn.innerHTML = '<span class="like-emoji">' + (meta ? meta[1] : '👍') + '</span>' +
    '<span class="like-label">' + (meta ? meta[0] : 'Like') + '</span>';
  const host = wrap.closest('.post-main, .comment-main');
  if (host) {
    const comments = Number(wrap.dataset.comments || 0);
    const html = rxSummaryHtml(counts, my, comments);
    const old = host.querySelector(':scope > .react-summary');
    if (old && html) old.outerHTML = html;
    else if (old) old.remove();
    else if (html) {
      const actions = host.querySelector(':scope > .card-actions');
      if (actions) actions.insertAdjacentHTML('beforebegin', html);
    }
  }
}
function wrapState(wrap) {
  let counts = {};
  try { counts = JSON.parse(wrap.dataset.counts || '{}'); } catch (e) { counts = {}; }
  return { counts: normalizeCounts(counts), my: normalizeRx(wrap.dataset.my || null) };
}
async function setReaction(wrap, next) {
  const kind = wrap.dataset.kind; const id = wrap.dataset.id;
  const prev = wrapState(wrap);
  if (prev.my === next) { closeRxPicker(); return; }
  const optimistic = Object.assign({}, prev.counts);
  if (prev.my) optimistic[prev.my] = Math.max(0, (optimistic[prev.my] || 0) - 1);
  if (next) optimistic[next] = (optimistic[next] || 0) + 1;
  paintReaction(wrap, optimistic, next);
  closeRxPicker();
  try {
    const r = kind === 'post'
      ? await api('/posts/' + id + '/react', { method: 'POST', body: { type: next } })
      : await api('/comments/' + id + '/react', { method: 'POST', body: { type: next } });
    const item = kind === 'post' ? r.post : r.comment;
    paintReaction(wrap, item.reactions, item.myReaction);
    const scoreEl = kind === 'post'
      ? (wrap.closest('.post-card') || {}).querySelector && wrap.closest('.post-card').querySelector('.vote-score')
      : (wrap.closest('.comment-main') || {}).querySelector && wrap.closest('.comment-main').querySelector('.comment-votes .vote-score');
    if (scoreEl && item.score !== undefined) scoreEl.textContent = item.score;
  } catch (e) {
    paintReaction(wrap, prev.counts, prev.my);
    toast(e.message || 'Reaction failed.', true);
  }
}

/* Floating picker (singleton, position:fixed so cards never clip it). */
let rxPicker = null; let rxWrap = null; let rxOpenTimer = null; let rxCloseTimer = null;
let rxSuppressClickUntil = 0;
function ensureRxPicker() {
  if (rxPicker) return rxPicker;
  rxPicker = document.createElement('div');
  rxPicker.className = 'rx-picker';
  rxPicker.setAttribute('role', 'menu');
  rxPicker.setAttribute('aria-label', 'Choose a reaction');
  rxPicker.innerHTML = REACTION_UI.map(([type, emoji], i) =>
    '<button type="button" class="rx-pick" role="menuitem" data-type="' + type + '" aria-label="' + type + '"' +
    ' style="animation-delay:' + (i * 28) + 'ms"><span class="rx-tip">' + type + '</span>' +
    '<span class="rx-pick-emoji">' + emoji + '</span></button>').join('');
  document.body.appendChild(rxPicker);
  rxPicker.addEventListener('mouseenter', () => clearTimeout(rxCloseTimer));
  rxPicker.addEventListener('mouseleave', () => scheduleRxClose(250));
  rxPicker.addEventListener('click', (e) => {
    const b = e.target.closest('.rx-pick');
    if (!b || !rxWrap) return;
    e.preventDefault(); e.stopPropagation();
    rxSuppressClickUntil = Date.now() + 400;
    setReaction(rxWrap, b.dataset.type);
  });
  return rxPicker;
}
function openRxPicker(wrap) {
  const picker = ensureRxPicker();
  clearTimeout(rxCloseTimer); clearTimeout(rxOpenTimer);
  rxWrap = wrap;
  const btn = wrap.querySelector('.like-btn');
  const my = wrapState(wrap).my;
  picker.querySelectorAll('.rx-pick').forEach((b) => {
    b.classList.toggle('current', b.dataset.type === my);
    b.classList.remove('hot');
  });
  picker.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  const r = btn.getBoundingClientRect();
  const pw = picker.offsetWidth; const ph = picker.offsetHeight;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.top - ph - 10;
  if (top < 64) top = r.bottom + 10;
  picker.style.left = left + 'px';
  picker.style.top = top + 'px';
}
function closeRxPicker() {
  clearTimeout(rxOpenTimer); clearTimeout(rxCloseTimer);
  if (rxPicker) rxPicker.classList.remove('open');
  if (rxWrap) {
    const btn = rxWrap.querySelector('.like-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  rxWrap = null;
}
function scheduleRxClose(ms) {
  clearTimeout(rxCloseTimer);
  rxCloseTimer = setTimeout(closeRxPicker, ms);
}
const rxFinePointer = () => window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
document.addEventListener('mouseover', (e) => {
  const btn = e.target.closest && e.target.closest('.like-btn');
  if (!btn || !rxFinePointer()) return;
  const wrap = btn.closest('.react-wrap');
  if (rxWrap === wrap) { clearTimeout(rxCloseTimer); return; }
  clearTimeout(rxOpenTimer);
  rxOpenTimer = setTimeout(() => openRxPicker(wrap), 400);
});
document.addEventListener('mouseout', (e) => {
  const btn = e.target.closest && e.target.closest('.like-btn');
  if (!btn) return;
  clearTimeout(rxOpenTimer);
  if (rxPicker && rxPicker.contains(e.relatedTarget)) return;
  scheduleRxClose(250);
});
document.addEventListener('focusin', (e) => {
  const btn = e.target.closest && e.target.closest('.like-btn');
  if (btn && rxFinePointer()) openRxPicker(btn.closest('.react-wrap'));
});
document.addEventListener('focusout', (e) => {
  if (rxPicker && rxPicker.contains(e.target) && !rxPicker.contains(e.relatedTarget)) scheduleRxClose(150);
});
/* Long-press (mobile): hold opens picker, slide to emoji, release picks. */
let rxPress = null;
document.addEventListener('pointerdown', (e) => {
  const btn = e.target.closest && e.target.closest('.like-btn');
  if (rxPicker && rxPicker.classList.contains('open') &&
      !rxPicker.contains(e.target) && !btn) closeRxPicker();
  if (!btn || e.pointerType === 'mouse') return;
  const wrap = btn.closest('.react-wrap');
  rxPress = { wrap, x: e.clientX, y: e.clientY, fired: false, hot: null,
    timer: setTimeout(() => {
      if (!rxPress) return;
      rxPress.fired = true;
      if (navigator.vibrate) navigator.vibrate(12);
      openRxPicker(wrap);
    }, 450) };
});
document.addEventListener('pointermove', (e) => {
  if (!rxPress) return;
  if (!rxPress.fired) {
    if (Math.hypot(e.clientX - rxPress.x, e.clientY - rxPress.y) > 12) {
      clearTimeout(rxPress.timer); rxPress = null;
    }
    return;
  }
  e.preventDefault();
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const pick = el && el.closest ? el.closest('.rx-pick') : null;
  rxPress.hot = pick ? pick.dataset.type : null;
  if (rxPicker) rxPicker.querySelectorAll('.rx-pick').forEach((b) =>
    b.classList.toggle('hot', b === pick));
}, { passive: false });
function endRxPress(e) {
  if (!rxPress) return;
  clearTimeout(rxPress.timer);
  const press = rxPress; rxPress = null;
  if (!press.fired) return;
  rxSuppressClickUntil = Date.now() + 500;
  if (press.hot) setReaction(press.wrap, press.hot);
  /* No emoji under finger: leave picker open for a tap. */
}
document.addEventListener('pointerup', endRxPress);
document.addEventListener('pointercancel', () => {
  if (rxPress) { clearTimeout(rxPress.timer); rxPress = null; }
});
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest && e.target.closest('.like-btn, .rx-picker')) e.preventDefault();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeRxPicker();
});
window.addEventListener('scroll', () => { if (!rxPress || !rxPress.fired) closeRxPicker(); }, true);
window.addEventListener('resize', closeRxPicker);
window.addEventListener('hashchange', closeRxPicker);

function voteCol(p) {
  return '<div class="vote-col">' +
    '<button class="vote-btn up' + (p.myVote === 1 ? ' active' : '') + '" data-act="vote-post" data-id="' + esc(p.publicId) + '" data-dir="1" aria-label="Upvote">▲</button>' +
    '<span class="vote-score' + (p.myVote === 1 ? ' up' : p.myVote === -1 ? ' down' : '') + '">' + (p.score || 0) + '</span>' +
    '<button class="vote-btn down' + (p.myVote === -1 ? ' active' : '') + '" data-act="vote-post" data-id="' + esc(p.publicId) + '" data-dir="-1" aria-label="Downvote">▼</button></div>';
}
function postCard(p, rank) {
  const status = p.status && p.status !== 'published'
    ? '<span class="pill">' + (p.status === 'pending' ? 'Pending review' : esc(p.status)) + '</span>' : '';
  const flair = flairName(p.mood);
  const rb = reactionBlock(p, 'post', p.publicId, p.commentsCount);
  return '<article class="card post-card">' + voteCol(p) + '<div class="post-main">' +
    '<div class="meta">' + communityIcon(p.category) +
    '<a class="comm-link" href="#/s/' + esc(communityName(p.category)) + '">s/' + esc(communityName(p.category)) + '</a>' +
    '<span>· ' + authorHtml(p) + ' · ' + timeAgo(p.createdAt) + '</span>' +
    (flair ? '<span class="pill pill-flair">' + esc(flair) + '</span>' : '') + status +
    (rank ? '<span class="pill">#' + rank + ' in Popular</span>' : '') + '</div>' +
    '<h3><a href="#/post/' + esc(p.publicId) + '">' + esc(p.title) + '</a></h3>' +
    '<p class="body-text">' + esc(p.body.length > 320 ? p.body.slice(0, 320) + '…' : p.body) + '</p>' +
    (p.image ? '<img class="post-img" alt="Post image" loading="lazy" src="' + esc(p.image) + '">' : '') +
    (p.flagReason ? '<p class="small flag-note">' + esc(p.flagReason) + '</p>' : '') +
    (p.tags && p.tags.length ? '<div class="tags">' + p.tags.map((t) => '<a class="tagchip" href="#/search?q=' + encodeURIComponent(t) + '">#' + esc(t) + '</a>').join('') + '</div>' : '') +
    rb.summary +
    '<div class="card-actions">' + rb.button +
    '<a class="link-btn" href="#/post/' + esc(p.publicId) + '">💬 ' + p.commentsCount + ' Comments</a>' +
    '<button class="link-btn" data-act="share" data-id="' + esc(p.publicId) + '">↗ Share</button>' +
    '<button class="link-btn" data-act="save" data-id="' + esc(p.publicId) + '">' + (p.saved ? '🔖 Saved' : '🔖 Save') + '</button>' +
    (p.isMine
      ? '<a class="link-btn" href="#/create?edit=' + esc(p.publicId) + '">✏️ Edit</a><button class="link-btn" data-act="delete-post" data-id="' + esc(p.publicId) + '">🗑 Delete</button>'
      : '<button class="link-btn" data-act="report-post" data-id="' + esc(p.publicId) + '">🚩 Report</button><button class="link-btn" data-act="block-post" data-id="' + esc(p.publicId) + '">⛔ Block</button>' +
        (boot.isAdmin && !p.authorIsAdmin
          ? '<button class="link-btn link-btn-danger" data-act="ban-open" data-public="' + esc(p.publicId) + '" data-alias="' + esc(p.alias) + '">🚫 Ban author</button>' : '')) +
    '<span class="muted small post-id">' + esc(p.publicId) + '</span></div></div></article>';
}
function pollCard(poll) {
  const opts = poll.options.map((o) => {
    const pct = poll.totalVotes ? Math.round((o.votes / poll.totalVotes) * 100) : 0;
    const show = poll.myVote || poll.expired;
    return '<button class="btn poll-opt" data-act="poll-vote" data-poll="' + esc(poll.id) + '" data-opt="' + esc(o.id) + '"' +
      (poll.expired || poll.myVote ? ' disabled' : '') + '><span class="poll-bar" style="width:' + (show ? pct : 0) + '%"></span>' +
      '<span><span>' + esc(o.text) + (poll.myVote === o.id ? ' ✓' : '') + '</span><span>' + (show ? pct + '% · ' + o.votes : '') + '</span></span></button>';
  }).join('');
  return '<article class="card"><div class="meta"><span class="avatar' + (poll.authorIsAdmin ? ' avatar-admin' : '') + '">' + esc((poll.alias || 'A').charAt(0)) + '</span>' +
    '<span>' + authorHtml(poll) + ' · ' + timeAgo(poll.createdAt) + '</span><span class="pill">Poll</span>' +
    '<span class="pill">' + (poll.expired ? 'Ended' : 'Ends in ' + timeAgo(poll.expiresAt).replace(' ago', '')) + '</span></div>' +
    '<h3>' + esc(poll.question) + '</h3>' + opts +
    '<div class="card-actions"><span class="muted small">' + poll.totalVotes + ' votes · anonymous</span>' +
    (poll.isMine ? '<button class="link-btn post-id" data-act="delete-poll" data-id="' + esc(poll.id) + '">🗑 Delete poll</button>' : '') +
    '</div></article>';
}

const SORTS = [['hot', '🔥 Hot'], ['new', '✨ New'], ['top', '⬆ Top'], ['rising', '📈 Rising']];
function sortBar(sort, scope) {
  return '<div class="sort-bar"><div class="sort-pills" role="tablist" aria-label="Sort posts">' +
    SORTS.map(([v, l]) => '<button class="sort-pill' + (sort === v ? ' active' : '') + '" data-act="sort" data-sort="' + v + '">' + l + '</button>').join('') +
    '</div>' + (scope !== undefined
      ? '<div class="scope-pills"><button class="sort-pill' + (scope === 'all' ? ' active' : '') + '" data-act="scope" data-scope="all">All</button>' +
        '<button class="sort-pill' + (scope === 'joined' ? ' active' : '') + '" data-act="scope" data-scope="joined">Joined</button></div>'
      : '') + '</div>';
}
function communityChips(activeStored) {
  return '<div class="chips mobile-chips">' +
    '<a class="chip' + (!activeStored ? ' active' : '') + '" href="#/">All</a>' +
    boot.categories.map((c) => '<a class="chip' + (activeStored === c ? ' active' : '') + '" href="#/s/' + esc(communityName(c)) + '"><span class="chip-dot" style="--comm:' + communityColor(c) + '"></span>s/' + esc(communityName(c)) + '</a>').join('') +
    '</div>';
}

let feedState = { sort: 'hot', scope: 'all', category: null, offset: 0, total: 0 };
async function viewFeed(opts) {
  opts = opts || {};
  const seq = ++renderSeq;
  feedState.category = opts.category || null;
  if (opts.sort) feedState.sort = opts.sort;
  feedState.offset = 0;
  let head = '';
  if (opts.category) {
    const name = communityName(opts.category);
    head = '<section class="comm-head" style="--comm:' + communityColor(opts.category) + '"><div class="comm-head-top">' + communityIcon(opts.category) +
      '<div><h2>s/' + esc(name) + '</h2><p class="muted">' + esc(COMMUNITY_DESC[name] || 'An anonymous SECRET community.') + '</p></div>' +
      '<button class="btn ' + (isJoined(opts.category) ? 'btn-ghost' : 'btn-primary') + ' btn-sm comm-join" data-act="join" data-cat="' + esc(opts.category) + '">' +
      (isJoined(opts.category) ? 'Joined' : 'Join') + '</button></div>' +
      '<p class="small muted">' + ((boot.communityCounts || {})[opts.category] || 0) + ' posts · anonymous posting, no signup</p></section>';
  } else if (opts.popular) {
    head = '<div class="feed-head"><h2>Popular</h2><span class="feed-note">What SECRET is upvoting now</span></div>';
  } else {
    head = (boot.announcement ? '<div class="announce">' + esc(boot.announcement) + '</div>' : '') +
      '<div class="feed-head"><h2>Home</h2><span class="feed-note">Anonymous communities · no signup</span></div>';
  }
  $app.innerHTML = head + communityChips(feedState.category) +
    '<div id="sortBar">' + sortBar(feedState.sort, opts.category ? undefined : feedState.scope) + '</div>' +
    '<div id="feed">' + skeleton() + '</div>';
  await loadFeed(seq, false);
}
async function loadFeed(seq, append) {
  const el = document.getElementById('feed');
  if (!el) return;
  const q = new URLSearchParams({ filter: feedState.sort, limit: '30', offset: String(feedState.offset) });
  if (feedState.category) q.set('category', feedState.category);
  try {
    const data = await api('/feed?' + q.toString());
    if (seq !== renderSeq) return;
    feedState.total = data.total;
    let posts = data.posts;
    if (!feedState.category && feedState.scope === 'joined') {
      posts = posts.filter((p) => isJoined(p.category));
    }
    const emptyMsg = feedState.scope === 'joined' && !feedState.category
      ? emptyState('s/', 'No joined-community posts yet', joined.length
          ? 'Posts from communities you joined will show here. Browse All meanwhile.'
          : 'Join a community from the list and its posts will collect here.',
          '<p><a class="btn btn-primary" href="#/popular">Browse Popular</a></p>')
      : emptyState('s/', 'No posts here yet', 'This community is honestly empty — start the first discussion.',
          '<p><a class="btn btn-primary" href="#/create' + (feedState.category ? '?cat=' + encodeURIComponent(feedState.category) : '') + '">Create the first post</a></p>');
    const html = posts.length ? '<div class="feed-list">' + posts.map((p) => postCard(p)).join('') + '</div>' : emptyMsg;
    const more = feedState.offset + data.posts.length < data.total
      ? '<p class="load-more"><button class="btn" data-act="load-more">Load more</button></p>' : '';
    if (append && el.querySelector('.feed-list')) {
      el.querySelector('.feed-list').insertAdjacentHTML('beforeend', posts.map((p) => postCard(p)).join(''));
      const b = el.querySelector('[data-act=load-more]'); if (b) b.parentElement.outerHTML = more;
    } else el.innerHTML = html + more;
  } catch (e) { if (seq === renderSeq) el.innerHTML = emptyState('!', 'Could not load posts', e.message, '<p><button class="btn" onclick="location.reload()">Retry</button></p>'); }
}

async function viewPolls(params) {
  const seq = ++renderSeq;
  const filter = params.get('filter') === 'trending' ? 'trending' : 'latest';
  $app.innerHTML = '<h2 class="section-title">Polls</h2><p class="muted">Community polls with anonymous voting — one vote per guest, real counts only.</p>' +
    '<div class="chips"><a class="chip' + (filter === 'latest' ? ' active' : '') + '" href="#/polls">New</a>' +
    '<a class="chip' + (filter === 'trending' ? ' active' : '') + '" href="#/polls?filter=trending">Top</a></div>' +
    '<div class="panel panel-wide"><h3 class="panel-title">Create a poll</h3><form id="pollForm">' +
    '<label for="pollQ">Question</label><input type="text" id="pollQ" maxlength="200" placeholder="What should the community decide?" required>' +
    '<div id="pollOpts"><label>Options</label>' +
    '<input type="text" class="poll-opt-input" maxlength="90" placeholder="Option 1" required>' +
    '<input type="text" class="poll-opt-input" maxlength="90" placeholder="Option 2" required></div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="add-option">+ Add option</button>' +
    '<label for="pollDays">Poll length</label><select id="pollDays"><option value="1">1 day</option><option value="3" selected>3 days</option><option value="7">7 days</option><option value="30">30 days</option></select>' +
    '<p class="form-foot"><button class="btn btn-primary" type="submit">Post poll</button></p></form></div>' +
    '<div id="pollList">' + skeleton() + '</div>';
  try {
    const data = await api('/polls?filter=' + filter);
    if (seq !== renderSeq) return;
    document.getElementById('pollList').innerHTML = data.polls.length
      ? '<div class="feed-list">' + data.polls.map(pollCard).join('') + '</div>'
      : emptyState('▦', 'No polls yet', 'Create the first community poll above.', '');
  } catch (e) { if (seq === renderSeq) document.getElementById('pollList').innerHTML = emptyState('!', 'Could not load polls', e.message, ''); }
}

async function viewSearch(params) {
  const seq = ++renderSeq;
  const q = params.get('q') || '';
  $app.innerHTML = '<h2 class="section-title">Search SECRET</h2><form id="searchForm" class="toolbar">' +
    '<input type="search" id="searchQ" placeholder="Search posts, communities, tags, polls…" value="' + esc(q) + '" class="search-input">' +
    '<select id="searchFilter"><option value="hot">Hot</option><option value="new">New</option><option value="top">Top</option></select>' +
    '<button class="btn btn-primary" type="submit">Search</button></form><div id="searchBody">' +
    (q ? skeleton() : communityChips(null) + emptyState('⌕', 'Search SECRET', 'Find posts by word or #tag, communities, and poll questions.', '')) + '</div>';
  if (!q) return;
  try {
    const data = await api('/search?q=' + encodeURIComponent(q));
    if (seq !== renderSeq) return;
    const commMatches = boot.categories.filter((c) =>
      communityName(c).toLowerCase().includes(q.toLowerCase()) || c.toLowerCase().includes(q.toLowerCase()));
    const render = (filter) => {
      const posts = [...data.posts];
      if (filter === 'top') posts.sort((a, b) => (b.score || 0) - (a.score || 0));
      else if (filter === 'hot') posts.sort((a, b) => ((b.score || 0) + b.commentsCount * 2) - ((a.score || 0) + a.commentsCount * 2));
      else posts.sort((a, b) => b.createdAt - a.createdAt);
      document.getElementById('searchBody').innerHTML =
        (commMatches.length ? '<h3>Communities</h3><p>' + commMatches.map((c) =>
          '<a class="chip" href="#/s/' + esc(communityName(c)) + '">s/' + esc(communityName(c)) + '</a>').join(' ') + '</p>' : '') +
        '<h3>Posts (' + posts.length + ')</h3>' +
        (posts.length ? '<div class="feed-list">' + posts.map((p) => postCard(p)).join('') + '</div>' : '<p class="muted">No posts matched.</p>') +
        '<h3 class="search-polls">Polls (' + data.polls.length + ')</h3>' +
        (data.polls.length ? '<div class="feed-list">' + data.polls.map(pollCard).join('') + '</div>' : '<p class="muted">No polls matched.</p>');
    };
    render('hot');
    document.getElementById('searchFilter').onchange = (e) => render(e.target.value);
  } catch (e) { if (seq === renderSeq) document.getElementById('searchBody').innerHTML = emptyState('!', 'Search failed', e.message, ''); }
}

async function viewCreate(params) {
  const seq = ++renderSeq;
  const editId = params.get('edit'); const presetCat = params.get('cat') || '';
  pendingImage = null;
  $app.innerHTML = '<div class="panel panel-wide"><h2 class="section-title">' + (editId ? 'Edit post' : 'Create post') + '</h2>' +
    (boot.isAdmin
      ? '<p class="muted">You are posting as ' + authorHtml({ authorIsAdmin: true }) + ' — everyone sees the golden admin badge on your posts and comments.</p>'
      : '<p class="muted">Posted anonymously as u/&lt;random alias&gt;. Never include phone numbers, emails, or someone else\'s private details — those posts are held for review.</p>') +
    '<form id="postForm"><label for="cCat">Community</label><select id="cCat">' + boot.categories.map((c) =>
      '<option value="' + esc(c) + '"' + (c === presetCat ? ' selected' : '') + '>s/' + esc(communityName(c)) + '</option>').join('') + '</select>' +
    '<label for="cTitle">Title</label><input type="text" id="cTitle" maxlength="140" placeholder="An interesting title" required>' +
    '<label for="cBody">Text (optional details)</label><textarea id="cBody" maxlength="5000" placeholder="Share your story, question or opinion…" required></textarea>' +
    '<div class="toolbar ai-toolbar"><span class="pill">AI Post Helper</span>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="titles">Title ideas</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="rewrite">Improve post</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="safety">Check before posting</button></div>' +
    '<div id="aiOut"></div>' +
    '<label for="cMood">Flair (optional)</label><select id="cMood"><option value="">No flair</option>' +
    boot.moods.map((m) => '<option>' + esc(m) + '</option>').join('') + '</select>' +
    '<label for="cTags">Tags (comma separated, max 6)</label><input type="text" id="cTags" placeholder="campus, dhaka, discussion">' +
    '<label for="cImg">Image (optional, JPG/PNG/WebP — compressed automatically)</label><input type="file" id="cImg" accept="image/jpeg,image/png,image/webp">' +
    '<div id="imgPreview"></div>' +
    '<p class="form-foot"><button class="btn btn-primary" type="submit" id="postSubmit">' + (editId ? 'Save changes' : 'Post') + '</button></p></form></div>';
  document.getElementById('cImg').onchange = (e) => compressImage(e.target.files[0]);
  if (editId) {
    try {
      const data = await api('/post/' + encodeURIComponent(editId));
      if (seq !== renderSeq) return;
      const p = data.post;
      document.getElementById('cTitle').value = p.title;
      document.getElementById('cBody').value = p.body;
      document.getElementById('cCat').value = p.category;
      document.getElementById('cMood').value = flairName(p.mood) || '';
      document.getElementById('cTags').value = (p.tags || []).join(', ');
      pendingImage = p.image || null;
      if (pendingImage) document.getElementById('imgPreview').innerHTML = '<img class="post-img" alt="Current image" src="' + esc(pendingImage) + '">';
    } catch (e) { toast(e.message, true); }
  }
}
function compressImage(file) {
  if (!file) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { toast('Only JPG, PNG or WebP images are supported.', true); return; }
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    let quality = 0.72; let url = canvas.toDataURL('image/jpeg', quality);
    while (url.length > 320000 && quality > 0.35) { quality -= 0.12; url = canvas.toDataURL('image/jpeg', quality); }
    if (url.length > 340000) { toast('That image is too detailed to compress enough. Try a smaller one.', true); return; }
    pendingImage = url;
    document.getElementById('imgPreview').innerHTML = '<img class="post-img" alt="Image preview" src="' + url + '">';
    URL.revokeObjectURL(img.src);
  };
  img.onerror = () => toast('Could not read that image.', true);
  img.src = URL.createObjectURL(file);
}

function commentHtml(c, postId) {
  const rb = reactionBlock(c, 'comment', c.id, 0);
  return '<div class="comment"><span class="avatar' + (c.authorIsAdmin ? ' avatar-admin' : '') + '">' + esc((c.alias || 'A').charAt(0)) + '</span><div class="comment-main">' +
    '<div class="meta">' + authorHtml(c, true) + '<span>· ' + timeAgo(c.createdAt) + '</span></div>' +
    '<p class="body-text comment-body">' + esc(c.body) + '</p>' + rb.summary +
    '<div class="card-actions comment-actions">' + rb.button +
    '<span class="comment-votes">' +
    '<button class="vote-btn up' + (c.myVote === 1 ? ' active' : '') + '" data-act="vote-comment" data-id="' + esc(c.id) + '" data-dir="1" aria-label="Upvote comment">▲</button>' +
    '<span class="vote-score' + (c.myVote === 1 ? ' up' : c.myVote === -1 ? ' down' : '') + '">' + (c.score || 0) + '</span>' +
    '<button class="vote-btn down' + (c.myVote === -1 ? ' active' : '') + '" data-act="vote-comment" data-id="' + esc(c.id) + '" data-dir="-1" aria-label="Downvote comment">▼</button></span>' +
    '<button class="link-btn" data-act="reply-toggle" data-id="' + esc(c.id) + '">↩ Reply</button>' +
    (c.isMine ? '<button class="link-btn" data-act="delete-comment" data-id="' + esc(c.id) + '">🗑 Delete</button>'
      : '<button class="link-btn" data-act="report-comment" data-id="' + esc(c.id) + '">🚩 Report</button><button class="link-btn" data-act="block-comment" data-id="' + esc(c.id) + '">⛔ Block</button>' +
        (boot.isAdmin && !c.authorIsAdmin
          ? '<button class="link-btn link-btn-danger" data-act="ban-open" data-comment="' + esc(c.id) + '" data-alias="' + esc(c.alias) + '">🚫 Ban author</button>' : '')) +
    '</div>' +
    '<form class="reply-form" data-parent="' + esc(c.id) + '" hidden>' +
    '<textarea maxlength="2000" placeholder="Add your reply…" required class="reply-box"></textarea>' +
    '<p><button class="btn btn-primary btn-sm" type="submit">Comment</button></p></form></div></div>' +
    (c.replies && c.replies.length ? '<div class="replies">' + c.replies.map((r) => commentHtml(r, postId)).join('') + '</div>' : '');
}
async function viewPost(publicId) {
  const seq = ++renderSeq;
  $app.innerHTML = skeleton();
  try {
    const data = await api('/post/' + encodeURIComponent(publicId));
    if (seq !== renderSeq) return;
    document.title = data.post.title + ' — s/' + communityName(data.post.category) + ' — SECRET';
    $app.innerHTML = '<p><a href="#/s/' + esc(communityName(data.post.category)) + '">← s/' + esc(communityName(data.post.category)) + '</a></p>' +
      postCard(data.post) +
      '<div class="card comments-card"><h3>Comments (' + data.post.commentsCount + ')</h3>' +
      '<form id="commentForm"><textarea id="commentBody" maxlength="2000" placeholder="Join the discussion — you are anonymous here." required class="comment-box"></textarea>' +
      '<p><button class="btn btn-primary" type="submit">Comment</button></p></form>' +
      '<div id="comments">' + (data.comments.length ? data.comments.map((c) => commentHtml(c, publicId)).join('')
        : emptyState('💬', 'No comments yet', 'Start the discussion.', '')) + '</div></div>';
    document.getElementById('commentForm').dataset.post = publicId;
  } catch (e) {
    if (seq === renderSeq) $app.innerHTML = emptyState('§', 'Post not found', e.message, '<p><a class="btn" href="#/">Back home</a></p>');
  }
}

function viewAI() {
  $app.innerHTML = '<div class="panel panel-wide"><h2 class="section-title">AI Post Helper</h2>' +
    '<p class="muted">Clearly-labeled AI writing help — <b>not a human</b>, never posts fake content. ' +
    'It runs with on-device templates (no external AI key), so treat suggestions as a starting point.</p>' +
    '<label for="aiText">Your draft</label><textarea id="aiText" maxlength="4000" placeholder="Write your post draft…"></textarea>' +
    '<div class="toolbar ai-toolbar">' +
    [['titles', 'Title ideas'], ['rewrite', 'Improve post'], ['reply', 'Comment ideas'], ['safety', 'Check before posting']]
      .map(([m, l]) => '<button class="btn btn-ghost btn-sm" data-act="ai-page" data-mode="' + m + '">' + l + '</button>').join('') +
    '</div><div id="aiOut"></div>' +
    '<p class="small muted">In crisis? Call 999 (Bangladesh emergency) or Kaan Pete Roi: 09612-119911.</p></div>';
}
async function runAI(mode, text, outEl) {
  outEl.innerHTML = '<p class="muted">AI Post Helper is thinking…</p>';
  try {
    const r = await api('/ai', { method: 'POST', body: { mode, text } });
    let html = '<div class="card ai-card"><span class="pill">AI Post Helper</span>';
    if (r.suggestions) html += '<ul>' + r.suggestions.map((s) => '<li class="body-text">' + esc(s) + '</li>').join('') + '</ul>';
    if (r.rewritten) html += '<p class="body-text">' + esc(r.rewritten) + '</p>' + (r.note ? '<p class="small muted">' + esc(r.note) + '</p>' : '');
    if (r.message) html += '<p class="body-text">' + esc(r.message) + '</p>';
    if (r.advice) html += '<p class="body-text">' + (r.safe ? '✅ ' : '⚠️ ') + esc(r.advice) + '</p>';
    if (r.support && r.support !== r.message) html += '<p class="body-text">' + esc(r.support) + '</p>';
    html += '<p class="small muted">' + esc(r.disclaimer || '') + '</p></div>';
    outEl.innerHTML = html;
    return r;
  } catch (e) { outEl.innerHTML = ''; toast(e.message, true); return null; }
}

async function viewProfile(params) {
  const seq = ++renderSeq;
  const tab = params.get('tab') || 'mine';
  $app.innerHTML = '<h2 class="section-title">Profile</h2>' +
    '<p class="muted">Your anonymous guest profile, stored in this browser. Nobody sees who you are.</p><div id="dashBody">' + skeleton() + '</div>';
  try {
    const d = await api('/dashboard');
    if (seq !== renderSeq) return;
    const tabs = [['mine', 'My Posts'], ['saved', 'Saved'], ['polls', 'My Polls'], ['blocked', 'Blocked'], ['appeals', 'Appeals']];
    let body = '';
    if (tab === 'mine') body = d.mine.length ? '<div class="feed-list">' + d.mine.map((p) => postCard(p)).join('') + '</div>'
      : emptyState('§', 'No posts yet', 'Your anonymous posts will live here.', '<p><a class="btn btn-primary" href="#/create">Create post</a></p>');
    else if (tab === 'saved') body = d.saved.length ? '<div class="feed-list">' + d.saved.map((p) => postCard(p)).join('') + '</div>'
      : emptyState('§', 'Nothing saved', 'Tap Save on any post to keep it here.', '');
    else if (tab === 'polls') body = d.myPolls.length ? '<div class="feed-list">' + d.myPolls.map(pollCard).join('') + '</div>'
      : emptyState('§', 'No polls yet', 'Create a community poll.', '<p><a class="btn" href="#/polls">Create poll</a></p>');
    else if (tab === 'blocked') body = d.blocked.length ? d.blocked.map((b) =>
      '<div class="list-row"><span>⛔ <b>u/' + esc(b.alias) + '</b> <span class="muted small">blocked ' + timeAgo(b.createdAt) + '</span></span>' +
      '<button class="btn btn-ghost btn-sm" data-act="unblock" data-id="' + esc(b.id) + '">Unblock</button></div>').join('')
      : emptyState('§', 'Nobody blocked', 'Blocked aliases will appear here. Their posts and comments stay hidden from you.', '');
    else body = '<form id="appealForm"><label for="appealMsg">Appeal to moderation</label>' +
      '<textarea id="appealMsg" maxlength="1000" placeholder="Explain what happened…" required class="comment-box"></textarea>' +
      '<p><button class="btn btn-primary" type="submit">Submit appeal</button></p></form>' +
      (d.appeals.length ? d.appeals.map((a) => '<div class="list-row"><span>' + esc(a.message) + '</span><span class="pill">' + esc(a.status) + '</span></div>').join('')
        : '<p class="muted">No appeals yet.</p>');
    document.getElementById('dashBody').innerHTML =
      (d.suspended ? '<div class="announce">This guest identity is suspended. You can still browse and submit an appeal below.</div>' : '') +
      (d.isAdmin ? '<p class="admin-identity">' + authorHtml({ authorIsAdmin: true }) +
        ' <span class="muted small">— you are the SECRET admin. Your posts and comments carry the golden badge.</span></p>' : '') +
      '<div class="tabs">' + tabs.map(([v, l]) => '<a class="chip' + (tab === v ? ' active' : '') + '" href="#/profile?tab=' + v + '">' + l + '</a>').join('') +
      '<a class="chip" href="#/notifications">Notifications</a><a class="chip" href="#/settings">Settings</a>' +
      (d.isAdmin ? '<a class="chip" href="#/reports">🚩 Reports' +
        (d.openReports ? '<span class="nav-count">' + d.openReports + '</span>' : '') + '</a>' +
        '<a class="chip" href="#/admin">Admin panel</a>' : '') + '</div>' + body;
  } catch (e) { if (seq === renderSeq) document.getElementById('dashBody').innerHTML = emptyState('!', 'Could not load profile', e.message, ''); }
}

async function viewNotifications() {
  const seq = ++renderSeq;
  $app.innerHTML = '<h2 class="section-title">Notifications</h2><div id="notifBody">' + skeleton() + '</div>';
  try {
    const d = await api('/notifications');
    if (seq !== renderSeq) return;
    document.getElementById('notifBody').innerHTML =
      (d.unread ? '<p><button class="btn btn-ghost btn-sm" data-act="mark-read">Mark all read</button></p>' : '') +
      (d.notifications.length ? d.notifications.map((n) =>
        '<a href="' + esc(n.link) + '" class="notif-link"><div class="card notif-card' + (n.read ? '' : ' notif-unread') + '">' +
        '<p class="body-text notif-text">' + esc(n.text.replace(/confessions/gi, 'posts').replace(/confession/gi, 'post')) + '</p><p class="muted small">' + timeAgo(n.createdAt) + (n.read ? '' : ' · new') + '</p></div></a>').join('')
        : emptyState('§', 'No notifications yet', 'Upvotes, comments, replies and poll results on your posts will appear here — always anonymously.', ''));
  } catch (e) { if (seq === renderSeq) document.getElementById('notifBody').innerHTML = emptyState('!', 'Could not load notifications', e.message, ''); }
}

function viewSettings() {
  const code = guest && guest.code ? guest.code : '(created before codes were shown — restore is unavailable for this guest)';
  $app.innerHTML = '<div class="panel panel-wide"><h2 class="section-title">Settings</h2>' +
    (boot.isAdmin ? '<p class="admin-identity">' + authorHtml({ authorIsAdmin: true }) +
      ' <span class="muted small">— admin identity active on this browser.</span></p>' : '') +
    '<h3>Your guest code</h3><p class="muted">This code restores your anonymous identity (your posts, saved items, notifications) on another device. ' +
    'Keep it private — anyone with the code becomes this guest. There is no email or password.</p>' +
    '<div class="code-box"><span class="code-text">' + esc(code) + '</span>' +
    (guest && guest.code ? '<button class="btn btn-ghost btn-sm" data-act="copy-code">Copy</button>' : '') + '</div>' +
    '<h3 class="settings-head">Restore a guest</h3><form id="restoreForm"><label for="restoreCode">Guest code</label>' +
    '<input type="text" id="restoreCode" placeholder="SECRET-XXXXXX-XXXXXX" required>' +
    '<p><button class="btn btn-primary" type="submit">Restore identity</button></p></form>' +
    '<h3 class="settings-head">Privacy</h3><p class="body-text">SECRET never asks for your name, email or phone. ' +
    'Each post gets a fresh random alias. Clearing browser data creates a brand-new guest unless you restore with your code.</p>' +
    '<p><a class="btn btn-ghost btn-sm" href="#/privacy">Privacy Policy</a> <a class="btn btn-ghost btn-sm" href="#/guidelines">Community Guidelines</a></p>' +
    '<h3 class="settings-head">Start fresh</h3><p class="muted">Abandon this guest identity on this browser and begin as a new anonymous guest. Old posts stay, but you lose control of them unless you saved the code.</p>' +
    '<button class="btn btn-danger" data-act="start-fresh">Start fresh as a new guest</button></div>';
}

/* ---------- Admin: Reports panel, ban dialog, banned list ---------- */
function reportGroupHtml(gr) {
  const t = gr.target;
  const head = '<div class="meta"><span class="pill pill-danger">🚩 ' + gr.reportCount +
    (gr.reportCount === 1 ? ' report' : ' reports') + '</span>' +
    '<span class="pill">' + esc(gr.targetType) + '</span>' +
    (t && t.category ? '<span>s/' + esc(communityName(t.category)) + '</span>' : '') +
    (t ? '<span>by ' + authorHtml(t) + ' · ' + timeAgo(t.createdAt) + '</span>' : '<span>(content gone)</span>') +
    (t && t.status !== 'published' ? '<span class="pill">' + esc(t.status) + '</span>' : '') + '</div>';
  const title = !t ? '<h3>(deleted content)</h3>'
    : t.type === 'post'
      ? '<h3><a href="#/post/' + esc(t.publicId) + '">' + esc(t.title) + '</a></h3><p class="body-text">' + esc(t.body) + '</p>'
      : '<p class="body-text report-comment-body">' + esc(t.body) + '</p>' +
        (t.postPublicId ? '<p class="small muted">on post <a href="#/post/' + esc(t.postPublicId) + '">' + esc(t.postTitle || t.postPublicId) + '</a></p>' : '');
  const rows = gr.reports.map((r) =>
    '<div class="report-reason-row"><span>“' + esc(r.reason) + '”</span>' +
    '<span class="muted small">— ' + (r.reporterIsSystem ? 'System' : 'u/' + esc(r.reporterAlias)) +
    ' · ' + timeAgo(r.createdAt) + '</span></div>').join('');
  const viewBtn = t && (t.publicId || t.postPublicId)
    ? '<a class="btn btn-ghost btn-sm" href="#/post/' + esc(t.publicId || t.postPublicId) + '">View post</a> ' : '';
  const deleteBtn = t && t.status !== 'removed'
    ? '<button class="btn btn-danger btn-sm" data-act="admin-delete-target"' +
      (t.type === 'post' ? ' data-public="' + esc(t.publicId) + '"' : ' data-comment="' + esc(t.commentId) + '"') +
      '>Delete ' + t.type + '</button> ' : '';
  const banBtn = t && !t.authorIsAdmin
    ? '<button class="btn btn-danger btn-sm" data-act="ban-open"' +
      (t.type === 'post' ? ' data-public="' + esc(t.publicId) + '"' : ' data-comment="' + esc(t.commentId) + '"') +
      ' data-alias="' + esc(t.alias) + '" data-has-ip="' + (t.hasIp ? '1' : '0') +
      '" data-has-device="' + (t.hasDevice ? '1' : '0') + '">🚫 Ban author</button> ' : '';
  const dismissBtn = '<button class="btn btn-ghost btn-sm" data-act="dismiss-reports"' +
    (t && t.type === 'post' ? ' data-public="' + esc(t.publicId) + '"'
      : t ? ' data-comment="' + esc(t.commentId) + '"' : ' data-target="' + esc(gr.targetId) + '"') +
    '>Dismiss reports</button>';
  return '<div class="card admin-card report-card">' + head + title +
    '<div class="report-reasons">' + rows + '</div>' +
    '<div class="card-actions">' + viewBtn + deleteBtn + banBtn + dismissBtn + '</div></div>';
}
function bansHtml(bans) {
  const active = (bans || []).filter((b) => b.active);
  const inactive = (bans || []).length - active.length;
  if (!active.length) return '<p class="muted">Nobody is banned right now.' +
    (inactive ? ' (' + inactive + ' past ban' + (inactive === 1 ? '' : 's') + ' lifted.)' : '') + '</p>';
  return active.map((b) =>
    '<div class="list-row"><span>🚫 <b>' + esc(b.alias ? 'u/' + b.alias : 'Guest ' + (b.guestRef || '')) + '</b> ' +
    (b.scopes.guest ? '<span class="pill">Account</span> ' : '') +
    (b.scopes.ip ? '<span class="pill">IP</span> ' : '') +
    (b.scopes.device ? '<span class="pill">Device</span> ' : '') +
    '<span class="muted small">' + esc(b.reason) + ' · banned ' + timeAgo(b.createdAt) +
    (b.postPublicId ? ' · <a href="#/post/' + esc(b.postPublicId) + '">' + esc(b.postPublicId) + '</a>' : '') +
    '</span></span>' +
    '<button class="btn btn-ghost btn-sm" data-act="unban" data-id="' + esc(b.id) + '">Unban</button></div>').join('') +
    (inactive ? '<p class="muted small">' + inactive + ' past ban' + (inactive === 1 ? '' : 's') + ' lifted.</p>' : '');
}
function banDialog(opts) {
  return new Promise((resolve) => {
    const wrap = document.getElementById('modalWrap');
    if (!wrap) { resolve(null); return; }
    const ipKnown = opts.hasIp !== '0';
    const deviceKnown = opts.hasDevice !== '0';
    wrap.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Ban user">' +
      '<h3>🚫 Ban ' + esc(opts.alias ? 'u/' + opts.alias : 'this user') + '</h3>' +
      '<p class="muted">They will never access SECRET again from the banned account, IP and device. ' +
      'You can undo this anytime from the Banned users list.</p>' +
      '<label for="banReason">Reason</label>' +
      '<input type="text" id="banReason" maxlength="300" placeholder="Spam, harassment, doxxing…">' +
      '<label class="check-row"><input type="checkbox" id="banDevice" checked' + (deviceKnown ? '' : ' disabled') + '>' +
      '<span><b>Device ban</b><small>' + (deviceKnown
        ? 'This phone/computer can never open SECRET again, even as a new guest.'
        : 'Device unknown (old post, no fingerprint yet) — not possible for this one.') + '</small></span></label>' +
      '<label class="check-row"><input type="checkbox" id="banIp" checked' + (ipKnown ? '' : ' disabled') + '>' +
      '<span><b>IP ban</b><small>' + (ipKnown
        ? 'This internet connection is blocked. ⚠️ Mobile networks share IPs (CGNAT) — this may also block other people on the same carrier. Uncheck if unsure.'
        : 'IP unknown (old post) — not possible for this one.') + '</small></span></label>' +
      '<label class="check-row"><input type="checkbox" id="banGuest" checked>' +
      '<span><b>Account ban</b><small>This guest identity (and its guest code) is blocked forever.</small></span></label>' +
      (opts.canDelete
        ? '<label class="check-row"><input type="checkbox" id="banDelete">' +
          '<span><b>Also delete this ' + esc(opts.deleteLabel || 'post') + '</b><small>Removes the reported content for everyone.</small></span></label>'
        : '') +
      '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button>' +
      '<button class="btn btn-danger" data-m="ok">Ban user</button></div></div></div>';
    const done = (v) => { wrap.innerHTML = ''; resolve(v); };
    wrap.querySelector('[data-m=cancel]').onclick = () => done(null);
    wrap.querySelector('.modal-bg').onclick = (e) => { if (e.target.classList.contains('modal-bg')) done(null); };
    wrap.querySelector('[data-m=ok]').onclick = () => {
      const scopes = {
        device: document.getElementById('banDevice').checked,
        ip: document.getElementById('banIp').checked,
        guest: document.getElementById('banGuest').checked
      };
      if (!scopes.device && !scopes.ip && !scopes.guest) { toast('Choose at least one ban type.', true); return; }
      const del = document.getElementById('banDelete');
      done({ reason: document.getElementById('banReason').value.trim(), scopes,
        deletePost: !!(del && del.checked) });
    };
  });
}
async function viewReports() {
  const seq = ++renderSeq;
  $app.innerHTML = '<h2 class="section-title">Reports</h2><div id="reportsBody">' + skeleton() + '</div>';
  try {
    const d = await api('/admin/reports');
    if (seq !== renderSeq) return;
    document.getElementById('reportsBody').innerHTML =
      '<p class="muted">' + d.openReports + ' open report' + (d.openReports === 1 ? '' : 's') +
      ' on ' + d.groups.length + ' item' + (d.groups.length === 1 ? '' : 's') +
      '. Only you, ' + authorHtml({ authorIsAdmin: true }) + ', can see this page.</p>' +
      (d.groups.length ? d.groups.map(reportGroupHtml).join('')
        : emptyState('✓', 'No open reports', 'The community is behaving. New reports will appear here with the reason and who reported.', '')) +
      '<h3 class="admin-head">Banned users</h3>' + bansHtml(d.bans);
  } catch (e) {
    if (seq !== renderSeq) return;
    document.getElementById('reportsBody').innerHTML =
      '<div class="panel"><h3>Admin only</h3><p class="muted">Reports are visible only after claiming admin with the setup code.</p>' +
      '<p><a class="btn btn-primary" href="#/admin">Claim admin</a></p>' +
      '<p class="small muted">' + esc(e.message) + '</p></div>';
  }
}

async function viewAdmin() {
  const seq = ++renderSeq;
  $app.innerHTML = '<h2 class="section-title">Admin</h2><div id="adminBody">' + skeleton() + '</div>';
  try {
    const d = await api('/admin');
    if (seq !== renderSeq) return;
    const s = d.stats;
    const stat = (label, val) => '<div class="stat"><b>' + val + '</b><span class="muted small">' + label + '</span></div>';
    document.getElementById('adminBody').innerHTML =
      '<div class="stats">' + stat('Guests', s.guests) + stat('Active today', s.activeDay) + stat('Active this week', s.activeWeek) +
      stat('Posts', s.posts) + stat('Pending posts', s.pendingPosts) + stat('Comments', s.comments) +
      stat('Votes', s.votes) + stat('Polls', s.polls) + stat('Pending reports', s.pendingReports) +
      stat('Banned', s.banned || 0) +
      stat('Removed content', s.removed) + stat('Suspended guests', s.suspended) + '</div>' +
      '<p class="admin-identity">' + authorHtml({ authorIsAdmin: true }) +
      ' <span class="muted small">— admin power active: <a href="#/reports">open the Reports panel</a> to ban users and delete reported posts.</span></p>' +
      '<h3>Held for review (' + d.pending.length + ')</h3>' +
      (d.pending.length ? d.pending.map((p) => '<div class="card admin-card"><b>' + esc(p.title) + '</b> <span class="pill">' + esc(p.publicId) + '</span> <span class="pill">s/' + esc(communityName(p.category)) + '</span>' +
        '<p class="body-text">' + esc(p.body.slice(0, 300)) + '</p><p class="small flag-note">' + esc(p.flagReason || '') + '</p>' +
        '<button class="btn btn-primary btn-sm" data-act="admin" data-action="approvePost" data-public="' + esc(p.publicId) + '">Approve</button> ' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removePost" data-public="' + esc(p.publicId) + '">Remove</button></div>').join('')
        : '<p class="muted">Nothing held. Auto-hold catches phone numbers, emails and contact handles.</p>') +
      (d.pendingComments.length ? '<h3>Held comments</h3>' + d.pendingComments.map((c) =>
        '<div class="list-row"><span>' + esc(c.body.slice(0, 160)) + ' <span class="muted small">' + esc(c.flagReason || '') + '</span></span><span>' +
        '<button class="btn btn-primary btn-sm" data-act="admin" data-action="approveComment" data-comment="' + esc(c.id) + '">Approve</button> ' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removeComment" data-comment="' + esc(c.id) + '">Remove</button></span></div>').join('') : '') +
      '<h3 class="admin-head">🚩 Reports (' + d.reports.length + ' open)</h3>' +
      ((d.reportGroups && d.reportGroups.length) ? d.reportGroups.map(reportGroupHtml).join('')
        : '<p class="muted">No pending reports. When someone reports a post or comment, it appears here with the reason — delete the content or ban the author (account + IP + device) right from the report.</p>') +
      '<h3 class="admin-head">Banned users</h3>' + bansHtml(d.bans) +
      '<h3 class="admin-head">Recent posts</h3>' +
      (d.recentPosts.length ? d.recentPosts.map((p) => '<div class="list-row"><span><a href="#/post/' + esc(p.publicId) + '">' + esc(p.title) + '</a> ' +
        '<span class="pill">' + esc(p.status) + '</span> <span class="muted small">s/' + esc(communityName(p.category)) + ' · score ' + (p.score || 0) + ' · ' + timeAgo(p.createdAt) + '</span></span><span>' +
        (p.status === 'removed'
          ? '<button class="btn btn-ghost btn-sm" data-act="admin" data-action="restorePost" data-public="' + esc(p.publicId) + '">Restore</button>'
          : '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removePost" data-public="' + esc(p.publicId) + '">Remove</button>') +
        (p.authorIsAdmin ? ' ' + ADMIN_BADGE
          : ' <button class="btn btn-danger btn-sm" data-act="ban-open" data-public="' + esc(p.publicId) + '" data-alias="' + esc(p.alias) + '">🚫 Ban</button>') +
        '</span></div>').join('')
        : '<p class="muted">No posts yet.</p>') +
      '<h3 class="admin-head">Polls</h3>' +
      (d.polls.length ? d.polls.map((p) => '<div class="list-row"><span>' + esc(p.question) + ' <span class="muted small">' + p.totalVotes + ' votes</span></span>' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="deletePoll" data-poll="' + esc(p.id) + '">Delete</button></div>').join('')
        : '<p class="muted">No polls yet.</p>') +
      '<h3 class="admin-head">Guests</h3>' +
      (d.guests.length ? d.guests.map((g) => '<div class="list-row"><span>' +
        (g.isAdmin ? authorHtml({ authorIsAdmin: true }) : 'Guest <code>' + esc(g.ref) + '</code>') +
        ' <span class="muted small">' +
        g.posts + ' posts · ' + g.comments + ' comments · joined ' + timeAgo(g.createdAt) +
        (g.suspended ? ' · SUSPENDED' : '') + (g.banned ? ' · BANNED' : '') + '</span></span><span>' +
        (g.isAdmin ? '<span class="pill pill-gold">Admin</span>'
          : '<button class="btn ' + (g.suspended ? 'btn-ghost' : 'btn-danger') + ' btn-sm" data-act="admin" data-action="' + (g.suspended ? 'unsuspendGuest' : 'suspendGuest') + '" data-guest="' + esc(g.ref) + '">' +
            (g.suspended ? 'Unsuspend' : 'Suspend') + '</button> ' +
            (g.banned ? '' : '<button class="btn btn-danger btn-sm" data-act="ban-open" data-guest="' + esc(g.ref) + '" data-alias="' + esc(g.alias || '') + '">🚫 Ban</button>')) +
        '</span></div>').join('') : '<p class="muted">No guests yet.</p>') +
      '<h3 class="admin-head">Appeals (' + d.appeals.length + ')</h3>' +
      (d.appeals.length ? d.appeals.map((a) => '<div class="list-row"><span>' + esc(a.message) + ' <span class="muted small">guest ' + esc(a.guestRef) + '</span></span><span>' +
        '<button class="btn btn-primary btn-sm" data-act="admin-appeal" data-id="' + esc(a.id) + '" data-approve="1">Approve</button> ' +
        '<button class="btn btn-ghost btn-sm" data-act="admin-appeal" data-id="' + esc(a.id) + '">Reject</button></span></div>').join('')
        : '<p class="muted">No pending appeals.</p>') +
      '<h3 class="admin-head">Communities</h3><div>' +
      d.categories.map((c) => '<button class="chip' + (c.active ? ' active' : '') + '" data-act="admin" data-action="toggleCategory" data-cat-id="' + esc(c.id) + '" title="Stored value: ' + esc(c.name) + '">' +
        's/' + esc(communityName(c.name)) + (c.active ? '' : ' (off)') + '</button>').join(' ') + '</div>' +
      '<form id="addCatForm" class="toolbar"><input type="text" id="newCat" maxlength="40" placeholder="New community name" class="add-cat-input">' +
      '<button class="btn btn-ghost btn-sm" type="submit">Add community</button></form>' +
      '<h3 class="admin-head">Site settings</h3><form id="siteSettingsForm">' +
      '<label for="announce">Announcement banner (blank = hidden)</label><input type="text" id="announce" maxlength="300" value="' + esc(d.settings.announcement) + '">' +
      '<label><input type="checkbox" id="aiEnabled" ' + (d.settings.aiEnabled ? 'checked' : '') + '> AI Post Helper enabled</label>' +
      '<p><button class="btn btn-primary" type="submit">Save settings</button></p></form>' +
      '<h3 class="admin-head">Moderation log</h3>' +
      (d.logs.length ? d.logs.map((l) => '<div class="list-row"><span>' + esc(l.action) + ' <span class="muted small">' + esc(l.detail) + '</span></span><span class="muted small">' + timeAgo(l.createdAt) + '</span></div>').join('')
        : '<p class="muted">No moderation actions yet.</p>');
  } catch (e) {
    if (seq !== renderSeq) return;
    document.getElementById('adminBody').innerHTML =
      '<div class="panel"><h3>Claim admin</h3><p class="muted">Claim admin with the server setup code. ' +
      'On the same device/network you can claim again in another browser with the same code; from another network the code alone gives no access.</p>' +
      '<form id="claimForm"><label for="claimCode">Setup code</label><input type="text" id="claimCode" autocomplete="off" required>' +
      '<p><button class="btn btn-primary" type="submit">Claim admin</button></p></form>' +
      '<p class="small muted">' + esc(e.message) + '</p></div>';
  }
}

const STATIC_PAGES = {
  about: ['About SECRET', '<p>SECRET is an anonymous community platform built for Gen-Z, students and young adults — starting in Bangladesh, open to the world.</p>' +
    '<p>There is no signup and no real name. You arrive as a guest, join communities like s/Bangladesh, s/AskSECRET and s/CollegeLife, ' +
    'post under a fresh random alias (u/YourAlias), upvote what deserves attention, discuss in comments, and vote in community polls. ' +
    'A clearly-labeled AI Post Helper offers title ideas and a pre-posting check — it never pretends to be human and never invents fake posts.</p>' +
    '<h2>Your Secret. Your Identity. Your Freedom.</h2><p>That is the whole promise: speak honestly, stay anonymous, and treat other people with kindness.</p>'],
  privacy: ['Privacy Policy', '<p>SECRET is guest-only. We do not ask for your name, email, phone number or password, and there is no login or signup.</p>' +
    '<h2>What is stored</h2><p>Your anonymous guest identity (a random ID and a hashed restore code), the posts, comments, votes, poll votes, saved posts, blocks, reports and notifications you create. ' +
    'Each post shows only a random alias — never your guest ID or code. Communities you join are remembered only in your own browser.</p>' +
    '<h2>Your guest code</h2><p>The code in Settings restores your identity on another device. Anyone holding it can act as your guest, so keep it private. Only its hash is stored on the server.</p>' +
    '<h2>Moderation</h2><p>Posts containing phone numbers, emails or contact handles are held for review. Moderators can remove content and suspend guest identities; a privacy-conscious log records moderation actions.</p>' +
    '<h2>Ban enforcement</h2><p>To keep banned users out, SECRET stores a one-way hash of your IP address (never the raw IP) and a hashed device fingerprint (a SHA-256 hash computed in your browser from device signals). ' +
    'These hashes are used only to enforce bans and admin security — never to identify or track you, and they are never shown to other users.</p>' +
    '<h2>What we never do</h2><p>No fake posts, no fake vote counts, no selling personal data, and no identifying or tracking other people.</p>'],
  terms: ['Terms of Service', '<p>By using SECRET you agree to these terms. SECRET is recommended for users aged 18+.</p>' +
    '<h2>Your content</h2><p>You are responsible for what you post. Do not post illegal content, threats, harassment, doxxing, impersonation, or non-consensual intimate material. ' +
    'Do not share another person\'s private information, contact details or identifiable photos without their consent.</p>' +
    '<h2>Moderation</h2><p>Content may be held, removed, or guest identities suspended for breaking these terms or the Community Guidelines. You may appeal from your profile.</p>' +
    '<h2>Availability</h2><p>SECRET is provided as-is. Guest identities live in your browser; losing your guest code and browser data means losing control of that identity.</p>'],
  guidelines: ['Community Guidelines', '<p>SECRET works when strangers are kind to strangers.</p>' +
    '<h2>Be kind</h2><p>No harassment, bullying, hate, threats or shaming. Disagree with ideas, never attack people. Upvote good discussion; downvote is not a disagree button for abuse.</p>' +
    '<h2>Protect privacy</h2><p>No phone numbers, emails, addresses, school/office details that identify someone, or photos of others without consent. Such posts are auto-held for review.</p>' +
    '<h2>No spam or fakes</h2><p>No spam, scams, duplicate posting, impersonation, vote manipulation, or fake engagement. The AI Post Helper is labeled and never poses as a person.</p>' +
    '<h2>If you are struggling</h2><p>You matter. If you might harm yourself, contact local emergency services (999 in Bangladesh) or a trusted person now. ' +
    'Kaan Pete Roi (Bangladesh) offers emotional support: 09612-119911. Reporting a post that worries you helps moderators respond supportively.</p>' +
    '<h2>Reporting</h2><p>Use Report on any post or comment, and Block to hide an alias from your feed. The admin (SECRETADMIN, golden badge) reviews reports and can delete content or ban a user by account, IP and device. ' +
    'Banned users lose access to SECRET permanently unless the admin lifts the ban.</p>']
};
function viewStatic(key) {
  const page = STATIC_PAGES[key];
  $app.innerHTML = '<div class="prose"><h2 class="section-title">' + esc(page[0]) + '</h2>' + page[1] + '</div>';
}

async function refresh() { await loadBoot(); route(); }
function paintVote(scopeEl, score, myVote) {
  const scoreEl = scopeEl.querySelector('.vote-score');
  if (scoreEl) {
    scoreEl.textContent = score;
    scoreEl.className = 'vote-score' + (myVote === 1 ? ' up' : myVote === -1 ? ' down' : '');
  }
  scopeEl.querySelectorAll('.vote-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.dir) === myVote);
  });
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  try {
    if (act === 'sort') {
      feedState.sort = el.dataset.sort; feedState.offset = 0;
      document.getElementById('sortBar').innerHTML = sortBar(feedState.sort, feedState.category ? undefined : feedState.scope);
      document.getElementById('feed').innerHTML = skeleton();
      await loadFeed(renderSeq, false);
    } else if (act === 'scope') {
      feedState.scope = el.dataset.scope; feedState.offset = 0;
      document.getElementById('sortBar').innerHTML = sortBar(feedState.sort, feedState.scope);
      document.getElementById('feed').innerHTML = skeleton();
      await loadFeed(renderSeq, false);
    } else if (act === 'load-more') { feedState.offset += 30; await loadFeed(renderSeq, true); }
    else if (act === 'join') {
      toggleJoin(el.dataset.cat);
      renderRails();
      if (feedState.category === el.dataset.cat) route();
      else toast(isJoined(el.dataset.cat) ? 'Joined s/' + communityName(el.dataset.cat) + '.' : 'Left s/' + communityName(el.dataset.cat) + '.');
    } else if (act === 'vote-post') {
      const col = el.closest('.vote-col');
      const dir = Number(el.dataset.dir);
      const current = col.querySelector('.vote-btn.active');
      const next = current && Number(current.dataset.dir) === dir ? 0 : dir;
      const r = await api('/posts/' + el.dataset.id + '/vote', { method: 'POST', body: { dir: next } });
      paintVote(col, r.score, r.myVote);
    } else if (act === 'vote-comment') {
      const wrap = el.closest('.comment-votes');
      const dir = Number(el.dataset.dir);
      const current = wrap.querySelector('.vote-btn.active');
      const next = current && Number(current.dataset.dir) === dir ? 0 : dir;
      const r = await api('/comments/' + el.dataset.id + '/vote', { method: 'POST', body: { dir: next } });
      paintVote(wrap, r.score, r.myVote);
    } else if (act === 'like-post' || act === 'like-comment') {
      if (Date.now() < rxSuppressClickUntil) return;
      const wrap = el.closest('.react-wrap');
      const my = wrapState(wrap).my;
      await setReaction(wrap, my ? null : 'Like');
    } else if (act === 'save') {
      const r = await api('/posts/' + el.dataset.id + '/save', { method: 'POST', body: {} });
      el.textContent = r.saved ? '🔖 Saved' : '🔖 Save';
      toast(r.saved ? 'Saved to your profile.' : 'Removed from saved.');
    } else if (act === 'share') {
      const url = location.origin + '/#/post/' + el.dataset.id;
      if (navigator.share) { try { await navigator.share({ title: 'SECRET post', url }); } catch (_) { /* cancelled */ } }
      else { await navigator.clipboard.writeText(url); toast('Share link copied: ' + url); }
    } else if (act === 'delete-post') {
      if (!await confirmModal('Delete post?', 'This removes your post for everyone. This cannot be undone from the app.', 'Delete')) return;
      await api('/posts/' + el.dataset.id, { method: 'DELETE' });
      toast('Post deleted.'); refresh();
    } else if (act === 'report-post' || act === 'report-comment') {
      const reason = prompt('Why are you reporting this? (doxxing, harassment, spam…)');
      if (reason === null) return;
      const base = act === 'report-post' ? '/posts/' : '/comments/';
      await api(base + el.dataset.id + '/report', { method: 'POST', body: { reason } });
      toast('Reported. Moderators will review it anonymously.');
    } else if (act === 'block-post' || act === 'block-comment') {
      if (!await confirmModal('Block this alias?', 'Their posts and comments will be hidden from you.', 'Block')) return;
      const base = act === 'block-post' ? '/posts/' : '/comments/';
      const r = await api(base + el.dataset.id + '/block', { method: 'POST', body: {} });
      toast('Blocked ' + (r.alias === 'SECRETADMIN' ? 'SECRETADMIN' : 'u/' + r.alias) + '.'); refresh();
    } else if (act === 'reply-toggle') {
      const form = el.closest('.comment-main').querySelector('.reply-form');
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector('textarea').focus();
    } else if (act === 'delete-comment') {
      if (!await confirmModal('Delete comment?', 'This removes your comment for everyone.', 'Delete')) return;
      await api('/comments/' + el.dataset.id, { method: 'DELETE' });
      toast('Comment deleted.'); route();
    } else if (act === 'poll-vote') {
      await api('/polls/' + el.dataset.poll + '/vote', { method: 'POST', body: { optionId: el.dataset.opt } });
      toast('Vote counted anonymously.'); route();
    } else if (act === 'delete-poll') {
      if (!await confirmModal('Delete poll?', 'This removes your poll and its votes from view.', 'Delete')) return;
      await api('/polls/' + el.dataset.id, { method: 'DELETE' });
      toast('Poll deleted.'); route();
    } else if (act === 'add-option') {
      const box = document.getElementById('pollOpts');
      if (box.querySelectorAll('.poll-opt-input').length >= 6) { toast('Maximum 6 options.', true); return; }
      const input = document.createElement('input');
      input.type = 'text'; input.className = 'poll-opt-input'; input.maxLength = 90;
      input.placeholder = 'Another option';
      box.appendChild(input);
    } else if (act === 'ai') {
      const text = document.getElementById('cBody').value || document.getElementById('cTitle').value;
      const r = await runAI(el.dataset.mode, text, document.getElementById('aiOut'));
      if (r && el.dataset.mode === 'rewrite' && r.rewritten) document.getElementById('cBody').value = r.rewritten;
    } else if (act === 'ai-page') {
      await runAI(el.dataset.mode, document.getElementById('aiText').value, document.getElementById('aiOut'));
    } else if (act === 'mark-read') {
      await api('/notifications/read', { method: 'POST', body: {} });
      await loadBoot(); route();
    } else if (act === 'unblock') {
      await api('/blocked/' + el.dataset.id, { method: 'DELETE' });
      toast('Unblocked.'); route();
    } else if (act === 'copy-code') {
      await navigator.clipboard.writeText(guest.code);
      toast('Guest code copied. Keep it private.');
    } else if (act === 'start-fresh') {
      if (!await confirmModal('Start fresh?', 'This browser will abandon the current guest identity. Save your guest code first if you may return.', 'Start fresh')) return;
      localStorage.removeItem('secret_guest'); guest = null;
      await ensureGuest(); await loadBoot();
      toast('You are now a brand-new anonymous guest. Your new code is in Settings.');
      location.hash = '#/settings'; route();
    } else if (act === 'admin') {
      await api('/admin/action', { method: 'POST', body: { action: el.dataset.action, publicId: el.dataset.public,
        commentId: el.dataset.comment, pollId: el.dataset.poll, guestRef: el.dataset.guest, categoryId: el.dataset.catId } });
      toast('Done.'); await loadBoot(); route();
    } else if (act === 'admin-report') {
      await api('/admin/action', { method: 'POST', body: { action: 'resolveReport', reportId: el.dataset.id, removeTarget: !!el.dataset.remove } });
      toast('Report resolved.'); route();
    } else if (act === 'admin-appeal') {
      await api('/admin/action', { method: 'POST', body: { action: 'resolveAppeal', appealId: el.dataset.id, approve: !!el.dataset.approve } });
      toast('Appeal resolved.'); route();
    } else if (act === 'ban-open') {
      const choice = await banDialog({ alias: el.dataset.alias, hasIp: el.dataset.hasIp,
        hasDevice: el.dataset.hasDevice,
        canDelete: !!(el.dataset.public || el.dataset.comment),
        deleteLabel: el.dataset.comment ? 'comment' : 'post' });
      if (!choice) return;
      const r = await api('/admin/ban', { method: 'POST', body: {
        postId: el.dataset.public || undefined, commentId: el.dataset.comment || undefined,
        guestRef: el.dataset.guest || undefined,
        reason: choice.reason, scopes: choice.scopes, deletePost: choice.deletePost } });
      const applied = [r.scopes.guest && 'account', r.scopes.ip && 'IP', r.scopes.device && 'device']
        .filter(Boolean).join(' + ');
      toast('🚫 Banned (' + applied + ')' + (r.deleted ? ' and content deleted' : '') + '. They cannot access SECRET again.');
      (r.warnings || []).forEach((w) => toast(w, true));
      await loadBoot(); route();
    } else if (act === 'unban') {
      if (!await confirmModal('Unban this user?', 'Their account, IP and device will be able to access SECRET again.', 'Unban')) return;
      await api('/admin/unban', { method: 'POST', body: { banId: el.dataset.id } });
      toast('Unbanned. Access restored.'); await loadBoot(); route();
    } else if (act === 'dismiss-reports') {
      await api('/admin/action', { method: 'POST', body: { action: 'dismissReports',
        publicId: el.dataset.public, commentId: el.dataset.comment, targetId: el.dataset.target } });
      toast('Reports dismissed.'); await loadBoot(); route();
    } else if (act === 'admin-delete-target') {
      const isComment = !!el.dataset.comment;
      if (!await confirmModal('Delete this ' + (isComment ? 'comment' : 'post') + '?',
        'It will be removed for everyone. The reports on it stay open until you dismiss or ban.', 'Delete')) return;
      await api('/admin/action', { method: 'POST', body: {
        action: isComment ? 'removeComment' : 'removePost',
        publicId: el.dataset.public, commentId: el.dataset.comment } });
      toast('Deleted.'); await loadBoot(); route();
    }
  } catch (err) { toast(err.message, true); }
});
document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (form.id === 'topSearch') {
    e.preventDefault();
    location.hash = '#/search?q=' + encodeURIComponent(document.getElementById('topSearchQ').value.trim());
    return;
  }
  if (!form.id && !form.classList.contains('reply-form')) return;
  e.preventDefault();
  try {
    if (form.id === 'postForm') {
      const editId = new URLSearchParams(location.hash.split('?')[1] || '').get('edit');
      const payload = { title: document.getElementById('cTitle').value, body: document.getElementById('cBody').value,
        category: document.getElementById('cCat').value, mood: document.getElementById('cMood').value,
        tags: document.getElementById('cTags').value.split(',').map((t) => t.trim()).filter(Boolean), image: pendingImage };
      const btn = document.getElementById('postSubmit'); btn.disabled = true;
      const r = editId
        ? await api('/posts/' + editId, { method: 'PATCH', body: payload })
        : await api('/posts', { method: 'POST', body: payload });
      if (r.support) toast(r.support);
      toast(r.held ? 'Held for review: it contains contact details. It will appear after moderator approval.'
        : r.post.authorIsAdmin ? 'Posted as SECRETADMIN in s/' + communityName(r.post.category) + '.'
        : 'Posted anonymously as u/' + r.post.alias + ' in s/' + communityName(r.post.category) + '.');
      await loadBoot();
      location.hash = '#/post/' + r.post.publicId;
    } else if (form.id === 'commentForm') {
      const r = await api('/comments', { method: 'POST', body: { postId: form.dataset.post, body: document.getElementById('commentBody').value } });
      if (r.support) toast(r.support);
      toast(r.held ? 'Comment held for review (contact details).' : 'Comment posted anonymously.');
      route();
    } else if (form.classList.contains('reply-form')) {
      const postId = location.hash.replace('#/post/', '').split('?')[0];
      const r = await api('/comments', { method: 'POST', body: { postId, parentId: form.dataset.parent, body: form.querySelector('textarea').value } });
      toast(r.held ? 'Reply held for review (contact details).' : 'Reply posted anonymously.');
      route();
    } else if (form.id === 'pollForm') {
      const options = [...form.querySelectorAll('.poll-opt-input')].map((i) => i.value.trim()).filter(Boolean);
      await api('/polls', { method: 'POST', body: { question: document.getElementById('pollQ').value, options,
        expiryDays: document.getElementById('pollDays').value } });
      toast('Poll published anonymously.'); route();
    } else if (form.id === 'searchForm') {
      location.hash = '#/search?q=' + encodeURIComponent(document.getElementById('searchQ').value.trim());
    } else if (form.id === 'restoreForm') {
      const r = await api('/guest/restore', { method: 'POST', body: { code: document.getElementById('restoreCode').value } });
      saveGuest(r); await loadBoot();
      toast('Guest identity restored. Welcome back, anonymously.');
      location.hash = '#/profile';
    } else if (form.id === 'appealForm') {
      await api('/appeals', { method: 'POST', body: { message: document.getElementById('appealMsg').value } });
      toast('Appeal submitted.'); route();
    } else if (form.id === 'claimForm') {
      await api('/admin/claim', { method: 'POST', body: { code: document.getElementById('claimCode').value } });
      await loadBoot(); toast('Admin claimed. You are now SECRETADMIN — Reports panel and ban power are unlocked.'); route();
    } else if (form.id === 'addCatForm') {
      await api('/admin/action', { method: 'POST', body: { action: 'addCategory', name: document.getElementById('newCat').value } });
      await loadBoot(); toast('Community added.'); route();
    } else if (form.id === 'siteSettingsForm') {
      await api('/admin/action', { method: 'POST', body: { action: 'updateSettings',
        announcement: document.getElementById('announce').value, aiEnabled: document.getElementById('aiEnabled').checked } });
      await loadBoot(); toast('Settings saved.'); route();
    }
  } catch (err) {
    toast(err.message, true);
    const btn = document.getElementById('postSubmit'); if (btn) btn.disabled = false;
  }
});

function route() {
  document.title = 'SECRET — Anonymous Communities';
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const params = new URLSearchParams(queryPart || '');
  const seg = pathPart.split('/').filter(Boolean);
  const navKey = seg[0] === 'popular' || seg[0] === 'trending' ? 'popular' : seg[0] === 'polls' ? 'polls'
    : seg[0] === 'ai' ? 'ai' : seg[0] === 'profile' ? 'profile' : seg[0] === 'notifications' ? 'notifications'
    : seg[0] === 'reports' ? 'reports' : seg[0] === 'admin' ? 'admin' : 'home';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === navKey));
  window.scrollTo(0, 0);
  if (!seg.length) {
    const legacyCat = params.get('cat');
    if (legacyCat && boot.categories.includes(legacyCat)) viewFeed({ category: legacyCat });
    else viewFeed({});
  }
  else if (seg[0] === 'crush') { location.hash = '#/'; }
  else if (seg[0] === 'popular' || seg[0] === 'trending') viewFeed({ popular: true, sort: 'hot' });
  else if (seg[0] === 's' && seg[1]) {
    const stored = storedFor(decodeURIComponent(seg[1]));
    if (stored) viewFeed({ category: stored });
    else $app.innerHTML = emptyState('s/', 'Community not found', 'That community does not exist on SECRET.', '<p><a class="btn" href="#/">Back home</a></p>');
  }
  else if (seg[0] === 'polls') viewPolls(params);
  else if (seg[0] === 'search') viewSearch(params);
  else if (seg[0] === 'create') viewCreate(params);
  else if (seg[0] === 'post' && seg[1]) viewPost(decodeURIComponent(seg[1]));
  else if (seg[0] === 'profile') viewProfile(params);
  else if (seg[0] === 'notifications') viewNotifications();
  else if (seg[0] === 'settings') viewSettings();
  else if (seg[0] === 'admin') viewAdmin();
  else if (seg[0] === 'reports') viewReports();
  else if (seg[0] === 'ai') viewAI();
  else if (STATIC_PAGES[seg[0]]) viewStatic(seg[0]);
  else $app.innerHTML = emptyState('§', 'Page not found', 'That corner of SECRET does not exist.', '<p><a class="btn" href="#/">Back home</a></p>');
}
window.addEventListener('hashchange', route);
(async function init() {
  try { await computeDeviceId(); } catch (e) { /* fingerprint is best-effort */ }
  try { await ensureGuest(); } catch (e) {
    if (!e.banned) toast('Could not create your guest identity: ' + e.message, true);
  }
  if (bannedShown) return;
  await loadBoot();
  if (bannedShown) return;
  route();
})();
