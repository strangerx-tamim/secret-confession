'use strict';
/* SECRET frontend — guest-only, no login/signup anywhere. */
const $app = document.getElementById('app');
const REACTION_ICONS = { Love: '❤️', Sad: '😢', Angry: '😠', Funny: '😂', Shocked: '😮', Relatable: '🫂' };
let guest = null;
try { guest = JSON.parse(localStorage.getItem('secret_guest') || 'null'); } catch (e) { guest = null; }
let boot = { categories: [], moods: [], reactions: Object.keys(REACTION_ICONS), isAdmin: false, announcement: '', aiEnabled: true };
let renderSeq = 0;
let pendingImage = null;

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function toast(msg, isErr) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  document.getElementById('toastWrap').appendChild(el);
  setTimeout(() => el.remove(), 4200);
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
  const res = await fetch('/api' + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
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
  } catch (e) { /* keep defaults */ }
}
const skeleton = () => '<div class="grid"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
const emptyState = (big, title, text, cta) => '<div class="empty"><div class="big">' + big + '</div><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' + (cta || '') + '</div>';

function reactionBar(p) {
  return '<div class="reactions">' + boot.reactions.map((t) =>
    '<button class="react' + (t === 'Love' ? ' react-love' : '') + (p.myReaction === t ? ' mine' : '') + '" data-act="react" data-id="' + esc(p.publicId) + '" data-type="' + esc(t) + '" aria-label="React ' + esc(t) + '">' +
    REACTION_ICONS[t] + ' ' + esc(t) + (p.reactions[t] ? ' · ' + p.reactions[t] : '') + '</button>').join('') + '</div>';
}
function postCard(p, rank) {
  const status = p.status && p.status !== 'published'
    ? '<span class="pill">' + (p.status === 'pending' ? 'Pending review' : esc(p.status)) + '</span>' : '';
  return '<article class="card">' +
    '<div class="meta"><span class="avatar">' + esc((p.alias || 'A').charAt(0)) + '</span><b>' + esc(p.alias) + '</b>' +
    '<span>· ' + timeAgo(p.createdAt) + '</span><span class="pill pill-cat">' + esc(p.category) + '</span>' +
    (p.mood ? '<span class="pill">' + esc(p.mood) + '</span>' : '') + status +
    (rank ? '<span class="pill">#' + rank + ' trending</span>' : '') + '</div>' +
    '<h3><a href="#/post/' + esc(p.publicId) + '">' + esc(p.title) + '</a></h3>' +
    '<p class="body-text">' + esc(p.body.length > 320 ? p.body.slice(0, 320) + '…' : p.body) + '</p>' +
    (p.image ? '<img class="post-img" alt="Confession image" loading="lazy" src="' + esc(p.image) + '">' : '') +
    (p.flagReason ? '<p class="small" style="color:#D58C9F">' + esc(p.flagReason) + '</p>' : '') +
    (p.tags && p.tags.length ? '<div class="tags">' + p.tags.map((t) => '<a class="tagchip" href="#/search?q=' + encodeURIComponent(t) + '">#' + esc(t) + '</a>').join('') + '</div>' : '') +
    reactionBar(p) +
    '<div class="card-actions">' +
    '<a class="link-btn" href="#/post/' + esc(p.publicId) + '">💬 ' + p.commentsCount + ' comments</a>' +
    '<button class="link-btn" data-act="save" data-id="' + esc(p.publicId) + '">' + (p.saved ? '🔖 Saved' : '🔖 Save') + '</button>' +
    '<button class="link-btn" data-act="share" data-id="' + esc(p.publicId) + '">↗ Share</button>' +
    (p.isMine
      ? '<a class="link-btn" href="#/create?edit=' + esc(p.publicId) + '">✏️ Edit</a><button class="link-btn" data-act="delete-post" data-id="' + esc(p.publicId) + '">🗑 Delete</button>'
      : '<button class="link-btn" data-act="report-post" data-id="' + esc(p.publicId) + '">🚩 Report</button><button class="link-btn" data-act="block-post" data-id="' + esc(p.publicId) + '">⛔ Block</button>') +
    '<span class="muted small" style="margin-left:auto">' + esc(p.publicId) + '</span></div></article>';
}
function pollCard(poll) {
  const opts = poll.options.map((o) => {
    const pct = poll.totalVotes ? Math.round((o.votes / poll.totalVotes) * 100) : 0;
    const show = poll.myVote || poll.expired;
    return '<button class="btn poll-opt" data-act="vote" data-poll="' + esc(poll.id) + '" data-opt="' + esc(o.id) + '"' +
      (poll.expired || poll.myVote ? ' disabled' : '') + '><span class="poll-bar" style="width:' + (show ? pct : 0) + '%"></span>' +
      '<span><span>' + esc(o.text) + (poll.myVote === o.id ? ' ✓' : '') + '</span><span>' + (show ? pct + '% · ' + o.votes : '') + '</span></span></button>';
  }).join('');
  return '<article class="card"><div class="meta"><span class="avatar">' + esc((poll.alias || 'A').charAt(0)) + '</span><b>' + esc(poll.alias) + '</b>' +
    '<span>· ' + timeAgo(poll.createdAt) + '</span><span class="pill">' + (poll.category === 'love' ? 'Love poll' : 'Poll') + '</span>' +
    '<span class="pill">' + (poll.expired ? 'Ended' : 'Ends ' + timeAgo(poll.expiresAt).replace(' ago', '') + ' left') + '</span></div>' +
    '<h3>' + esc(poll.question) + '</h3>' + opts +
    '<div class="card-actions"><span class="muted small">' + poll.totalVotes + ' votes · anonymous</span>' +
    (poll.isMine ? '<button class="link-btn" data-act="delete-poll" data-id="' + esc(poll.id) + '" style="margin-left:auto">🗑 Delete poll</button>' : '') +
    '</div></article>';
}
function feedControls(activeCat, filter) {
  const cats = ['All'].concat(boot.categories);
  return '<div class="chips" role="tablist">' + cats.map((c) =>
    '<button class="chip' + ((activeCat || 'All') === c ? ' active' : '') + '" data-act="chip-cat" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' +
    '<div class="toolbar"><label for="filterSel" style="margin:0">Sort</label><select id="filterSel">' +
    [['latest', 'Latest'], ['trending', 'Trending'], ['discussed', 'Most Discussed'], ['loved', 'Most Loved']]
      .map(([v, l]) => '<option value="' + v + '"' + (filter === v ? ' selected' : '') + '>' + l + '</option>').join('') +
    '</select><span class="spacer"></span><a class="btn btn-primary btn-sm" href="#/create">New confession</a></div>';
}

let feedState = { category: 'All', filter: 'latest', offset: 0, total: 0 };
async function viewHome(params) {
  const seq = ++renderSeq;
  if (params.get('cat')) feedState.category = params.get('cat');
  feedState.offset = 0;
  $app.innerHTML =
    '<section class="hero">' +
    '<div class="hero-eyebrow"><span class="issue">SECRET — after dark · anonymous confessions</span><span>Guest-only · No signup</span></div>' +
    '<div class="hero-inner"><h1>Some feelings are too deep to say <em>out loud.</em></h1>' +
    '<p class="sub">Your thoughts. Your secrets. Your story. Say it here, in the dark, ' +
    'where no one knows your name — anonymously, under a random alias, with no account.</p>' +
    '<p class="tag">Your Secret. Your Identity. Your Freedom.</p>' +
    '<div class="hero-cta"><a class="btn btn-primary" href="#/create">Enter the Secret World</a>' +
    '<a class="btn" href="#/trending">Explore Confessions</a></div>' +
    '<div class="hero-links"><a href="#/crush">Crush Zone</a><a href="#/polls">Secret Polls</a><a href="#/ai">AI Assistant</a></div></div>' +
    '<div class="hero-meta"><span><b>Anonymous</b> by design</span><span><b>No</b> real names</span><span><b>Real</b> engagement only</span></div></section>' +
    (boot.announcement ? '<div class="announce">' + esc(boot.announcement) + '</div>' : '') +
    '<div class="feed-head"><h2>The Feed</h2><span class="feed-note">Confessions, anonymously</span></div>' +
    '<div id="feedControls">' + feedControls(feedState.category, feedState.filter) + '</div><div id="feed">' + skeleton() + '</div>';
  await loadFeed(seq, false);
}
async function loadFeed(seq, append) {
  const el = document.getElementById('feed');
  if (!el) return;
  const q = new URLSearchParams({ filter: feedState.filter, limit: '30', offset: String(feedState.offset) });
  if (feedState.category && feedState.category !== 'All') q.set('category', feedState.category);
  try {
    const data = await api('/feed?' + q.toString());
    if (seq !== renderSeq) return;
    feedState.total = data.total;
    const html = data.posts.length ? '<div class="grid">' + data.posts.map((p) => postCard(p)).join('') + '</div>'
      : emptyState('♡', 'No secrets here yet', 'This space is honestly empty — be the first to confess anonymously.',
          '<p><a class="btn btn-primary" href="#/create">Share the first secret</a></p>');
    const more = feedState.offset + data.posts.length < data.total
      ? '<p style="text-align:center;margin-top:20px"><button class="btn" data-act="load-more">Load more</button></p>' : '';
    if (append) { el.querySelector('.grid').insertAdjacentHTML('beforeend', data.posts.map((p) => postCard(p)).join('')); const b = el.querySelector('[data-act=load-more]'); if (b) b.parentElement.outerHTML = more; }
    else el.innerHTML = html + more;
  } catch (e) { if (seq === renderSeq) el.innerHTML = emptyState('!', 'Could not load the feed', e.message, '<p><button class="btn" onclick="location.reload()">Retry</button></p>'); }
}

async function viewCrush() {
  const seq = ++renderSeq;
  $app.innerHTML = '<section class="crush-zone"><h2 class="section-title">Crush Zone</h2><p class="muted">Anonymous crush confessions, romantic stories and love polls. ' +
    'Never post someone\'s private details or identifiable photos without consent — SECRET does not identify or track anyone.</p>' +
    '<p><a class="btn btn-primary" href="#/create?cat=Crush">Confess your crush</a> <a class="btn" href="#/polls?cat=love">Love polls</a></p><div id="crushBody">' + skeleton() + '</div></section>';
  try {
    const [crush, love, polls] = await Promise.all([
      api('/feed?category=Crush&filter=trending&limit=20'), api('/feed?category=Love&filter=trending&limit=20'),
      api('/polls?category=love&filter=trending')]);
    if (seq !== renderSeq) return;
    const seen = new Set(); const posts = [];
    for (const p of crush.posts.concat(love.posts)) if (!seen.has(p.publicId)) { seen.add(p.publicId); posts.push(p); }
    posts.sort((a, b) => (b.reactionsTotal + b.commentsCount) - (a.reactionsTotal + a.commentsCount));
    const featured = posts.filter((p) => p.reactionsTotal + p.commentsCount > 0).slice(0, 3);
    document.getElementById('crushBody').innerHTML =
      (featured.length ? '<h3>Featured crush stories</h3><div class="grid">' + featured.map((p) => postCard(p)).join('') + '</div>' : '') +
      '<h3>Crush & love confessions</h3>' +
      (posts.length ? '<div class="grid">' + posts.map((p) => postCard(p)).join('') + '</div>'
        : emptyState('♡', 'No crush confessions yet', 'Your story could be the first one here.', '<p><a class="btn btn-primary" href="#/create?cat=Crush">Confess anonymously</a></p>')) +
      '<h3>Love polls</h3>' +
      (polls.polls.length ? '<div class="grid">' + polls.polls.map(pollCard).join('') + '</div>'
        : emptyState('§', 'No love polls yet', 'Ask the community a love question, anonymously.', '<p><a class="btn" href="#/polls?cat=love">Create a love poll</a></p>')) +
      '<div class="card" style="margin-top:24px"><h3>Need anonymous advice?</h3><p class="body-text">Post your situation in Crush or Relationship and let the community reply — or ask the clearly-labeled AI Assistant for supportive words.</p>' +
      '<p><a class="btn" href="#/create?cat=Relationship">Ask anonymously</a> <a class="btn btn-ghost" href="#/ai">AI Assistant</a></p></div>';
  } catch (e) { if (seq === renderSeq) document.getElementById('crushBody').innerHTML = emptyState('!', 'Could not load Crush Zone', e.message, ''); }
}

async function viewPolls(params) {
  const seq = ++renderSeq;
  const cat = params.get('cat') || 'all'; const filter = params.get('filter') || 'latest';
  $app.innerHTML = '<h2 class="section-title">Secret Polls</h2><p class="muted">Anonymous voting — one vote per guest, real counts only.</p>' +
    '<div class="chips">' + [['all', 'All polls'], ['love', 'Love polls'], ['general', 'General']].map(([v, l]) =>
      '<a class="chip' + (cat === v ? ' active' : '') + '" href="#/polls?cat=' + v + '&filter=' + filter + '">' + l + '</a>').join('') +
    '<a class="chip' + (filter === 'trending' ? ' active' : '') + '" href="#/polls?cat=' + cat + '&filter=trending">Trending</a></div>' +
    '<div class="panel" style="margin:0 0 22px;max-width:none"><h3 style="margin-top:0">Create a poll</h3><form id="pollForm">' +
    '<label for="pollQ">Question</label><input type="text" id="pollQ" maxlength="200" placeholder="Should I tell my crush?" required>' +
    '<div id="pollOpts"><label>Options</label>' +
    '<input type="text" class="poll-opt-input" maxlength="90" placeholder="Option 1" required style="margin-bottom:8px">' +
    '<input type="text" class="poll-opt-input" maxlength="90" placeholder="Option 2" required style="margin-bottom:8px"></div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="add-option">+ Add option</button>' +
    '<label for="pollCat">Type</label><select id="pollCat"><option value="general">General</option><option value="love"' + (cat === 'love' ? ' selected' : '') + '>Love poll</option></select>' +
    '<label for="pollDays">Expires in</label><select id="pollDays"><option value="1">1 day</option><option value="3" selected>3 days</option><option value="7">7 days</option><option value="30">30 days</option></select>' +
    '<p style="margin-top:18px"><button class="btn btn-primary" type="submit">Publish poll</button></p></form></div>' +
    '<div id="pollList">' + skeleton() + '</div>';
  try {
    const q = new URLSearchParams({ filter }); if (cat !== 'all') q.set('category', cat);
    const data = await api('/polls?' + q.toString());
    if (seq !== renderSeq) return;
    document.getElementById('pollList').innerHTML = data.polls.length
      ? '<div class="grid">' + data.polls.map(pollCard).join('') + '</div>'
      : emptyState('§', 'No polls yet', 'Create the first anonymous poll above.', '');
  } catch (e) { if (seq === renderSeq) document.getElementById('pollList').innerHTML = emptyState('!', 'Could not load polls', e.message, ''); }
}

async function viewTrending() {
  const seq = ++renderSeq;
  $app.innerHTML = '<h2 class="section-title">Trending</h2><p class="muted">Ranked by reactions, discussion and recency — reported posts are pushed down. Real engagement only.</p><div id="trendBody">' + skeleton() + '</div>';
  try {
    const data = await api('/feed?filter=trending&limit=30');
    if (seq !== renderSeq) return;
    document.getElementById('trendBody').innerHTML = data.posts.length
      ? '<div class="grid">' + data.posts.map((p, i) => postCard(p, i + 1)).join('') + '</div>'
      : emptyState('§', 'Nothing trending yet', 'When confessions get reactions and comments, they will rise here.', '<p><a class="btn btn-primary" href="#/create">Share a secret</a></p>');
  } catch (e) { if (seq === renderSeq) document.getElementById('trendBody').innerHTML = emptyState('!', 'Could not load trending', e.message, ''); }
}

async function viewSearch(params) {
  const seq = ++renderSeq;
  const q = params.get('q') || '';
  $app.innerHTML = '<h2 class="section-title">Search</h2><form id="searchForm" class="toolbar">' +
    '<input type="search" id="searchQ" placeholder="Search confessions, tags, categories, polls…" value="' + esc(q) + '" style="flex:1;min-width:220px">' +
    '<select id="searchFilter"><option value="latest">Latest</option><option value="trending">Trending</option><option value="discussed">Most Discussed</option><option value="loved">Most Loved</option></select>' +
    '<button class="btn btn-primary" type="submit">Search</button></form><div id="searchBody">' +
    (q ? skeleton() : '<div class="chips">' + boot.categories.map((c) => '<a class="chip" href="#/search?q=' + encodeURIComponent(c) + '">' + esc(c) + '</a>').join('') + '</div>' +
      emptyState('§', 'Search SECRET', 'Find confessions by word, #tag, category or poll question.', '')) + '</div>';
  if (!q) return;
  try {
    const data = await api('/search?q=' + encodeURIComponent(q));
    if (seq !== renderSeq) return;
    const render = (filter) => {
      const posts = [...data.posts];
      if (filter === 'discussed') posts.sort((a, b) => b.commentsCount - a.commentsCount);
      else if (filter === 'loved') posts.sort((a, b) => (b.reactions.Love || 0) - (a.reactions.Love || 0));
      else if (filter === 'trending') posts.sort((a, b) => (b.reactionsTotal + b.commentsCount * 2) - (a.reactionsTotal + a.commentsCount * 2));
      document.getElementById('searchBody').innerHTML =
        (data.categories.length ? '<p>' + data.categories.map((c) => '<a class="chip" href="#/?cat=' + encodeURIComponent(c) + '">' + esc(c) + '</a>').join(' ') + '</p>' : '') +
        '<h3>Confessions (' + posts.length + ')</h3>' +
        (posts.length ? '<div class="grid">' + posts.map((p) => postCard(p)).join('') + '</div>' : '<p class="muted">No confessions matched.</p>') +
        '<h3 style="margin-top:26px">Polls (' + data.polls.length + ')</h3>' +
        (data.polls.length ? '<div class="grid">' + data.polls.map(pollCard).join('') + '</div>' : '<p class="muted">No polls matched.</p>');
    };
    render('latest');
    document.getElementById('searchFilter').onchange = (e) => render(e.target.value);
  } catch (e) { if (seq === renderSeq) document.getElementById('searchBody').innerHTML = emptyState('!', 'Search failed', e.message, ''); }
}

async function viewCreate(params) {
  const seq = ++renderSeq;
  const editId = params.get('edit'); const presetCat = params.get('cat') || '';
  pendingImage = null;
  $app.innerHTML = '<div class="panel journal"><h2 class="section-title">' + (editId ? 'Edit confession' : 'Share a secret') + '</h2>' +
    '<p class="muted">Posted under a random alias. Never include phone numbers, emails, or someone else\'s private details — those posts are held for review.</p>' +
    '<form id="confessForm"><label for="cTitle">Title</label><input type="text" id="cTitle" maxlength="140" placeholder="A title only you would know…" required>' +
    '<label for="cBody">Your confession</label><textarea id="cBody" maxlength="5000" placeholder="Write it like nobody knows your name. Because here, nobody does." required></textarea>' +
    '<div class="toolbar" style="margin-top:10px"><span class="pill">AI Assistant</span>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="titles">Suggest titles</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="rewrite">Polish my text</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-act="ai" data-mode="safety">Safety check</button></div>' +
    '<div id="aiOut"></div>' +
    '<label for="cCat">Category</label><select id="cCat">' + boot.categories.map((c) =>
      '<option' + (c === presetCat ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select>' +
    '<label for="cMood">Mood (optional)</label><select id="cMood"><option value="">No mood</option>' +
    boot.moods.map((m) => '<option>' + esc(m) + '</option>').join('') + '</select>' +
    '<label for="cTags">Tags (comma separated, max 6)</label><input type="text" id="cTags" placeholder="campus, firstlove, dhaka">' +
    '<label for="cImg">Image (optional, JPG/PNG/WebP — compressed automatically)</label><input type="file" id="cImg" accept="image/jpeg,image/png,image/webp">' +
    '<div id="imgPreview"></div>' +
    '<p style="margin-top:22px"><button class="btn btn-primary" type="submit" id="confessSubmit">' + (editId ? 'Save changes' : 'Publish anonymously') + '</button></p></form></div>';
  document.getElementById('cImg').onchange = (e) => compressImage(e.target.files[0]);
  if (editId) {
    try {
      const data = await api('/post/' + encodeURIComponent(editId));
      if (seq !== renderSeq) return;
      const p = data.post;
      document.getElementById('cTitle').value = p.title;
      document.getElementById('cBody').value = p.body;
      document.getElementById('cCat').value = p.category;
      document.getElementById('cMood').value = p.mood || '';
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
  const reacts = boot.reactions.map((t) =>
    '<button class="react' + (t === 'Love' ? ' react-love' : '') + (c.myReaction === t ? ' mine' : '') + '" data-act="react-comment" data-id="' + esc(c.id) + '" data-type="' + esc(t) + '">' +
    REACTION_ICONS[t] + (c.reactions[t] ? ' ' + c.reactions[t] : '') + '</button>').join('');
  return '<div class="comment"><span class="avatar">' + esc((c.alias || 'A').charAt(0)) + '</span><div class="comment-main">' +
    '<div class="meta"><b>' + esc(c.alias) + '</b><span>· ' + timeAgo(c.createdAt) + '</span></div>' +
    '<p class="body-text" style="margin:6px 0">' + esc(c.body) + '</p><div class="reactions" style="margin-top:6px">' + reacts + '</div>' +
    '<div class="card-actions" style="margin-top:8px;padding-top:8px">' +
    '<button class="link-btn" data-act="reply-toggle" data-id="' + esc(c.id) + '">↩ Reply</button>' +
    (c.isMine ? '<button class="link-btn" data-act="delete-comment" data-id="' + esc(c.id) + '">🗑 Delete</button>'
      : '<button class="link-btn" data-act="report-comment" data-id="' + esc(c.id) + '">🚩 Report</button><button class="link-btn" data-act="block-comment" data-id="' + esc(c.id) + '">⛔ Block</button>') +
    '</div><form class="reply-form" data-parent="' + esc(c.id) + '" hidden style="margin-top:10px">' +
    '<textarea maxlength="2000" placeholder="Reply anonymously…" required style="min-height:70px"></textarea>' +
    '<p><button class="btn btn-primary btn-sm" type="submit">Reply</button></p></form></div></div>' +
    (c.replies && c.replies.length ? '<div class="replies">' + c.replies.map((r) => commentHtml(r, postId)).join('') + '</div>' : '');
}
async function viewPost(publicId) {
  const seq = ++renderSeq;
  $app.innerHTML = skeleton();
  try {
    const data = await api('/post/' + encodeURIComponent(publicId));
    if (seq !== renderSeq) return;
    document.title = data.post.title + ' — SECRET';
    $app.innerHTML = '<p><a href="#/">← Back to feed</a></p><div style="max-width:760px;margin:0 auto">' + postCard(data.post) +
      '<h3 style="margin-top:28px">Anonymous comments (' + data.post.commentsCount + ')</h3>' +
      '<form id="commentForm"><textarea id="commentBody" maxlength="2000" placeholder="Respond with kindness. You are anonymous here." required style="min-height:84px"></textarea>' +
      '<p><button class="btn btn-primary" type="submit">Comment anonymously</button></p></form>' +
      '<div id="comments">' + (data.comments.length ? data.comments.map((c) => commentHtml(c, publicId)).join('')
        : emptyState('§', 'No comments yet', 'Be the first kind voice here.', '')) + '</div></div>';
    document.getElementById('commentForm').dataset.post = publicId;
  } catch (e) {
    if (seq === renderSeq) $app.innerHTML = emptyState('§', 'Confession not found', e.message, '<p><a class="btn" href="#/">Back to feed</a></p>');
  }
}

function viewAI() {
  $app.innerHTML = '<div class="panel"><h2 class="section-title">AI Assistant</h2>' +
    '<p class="muted">Clearly-labeled AI writing help — <b>not a human</b>, never posts fake confessions. ' +
    'It runs with on-device templates (no external AI key), so treat suggestions as a starting point.</p>' +
    '<label for="aiText">Your text</label><textarea id="aiText" maxlength="4000" placeholder="Write what is on your mind…"></textarea>' +
    '<div class="toolbar" style="margin-top:12px">' +
    [['support', 'Emotional support'], ['titles', 'Title ideas'], ['rewrite', 'Polish text'], ['reply', 'Reply ideas'], ['safety', 'Safety check']]
      .map(([m, l]) => '<button class="btn btn-ghost btn-sm" data-act="ai-page" data-mode="' + m + '">' + l + '</button>').join('') +
    '</div><div id="aiOut"></div>' +
    '<p class="small muted">In crisis? Call 999 (Bangladesh emergency) or Kaan Pete Roi: 09612-119911.</p></div>';
}
async function runAI(mode, text, outEl) {
  outEl.innerHTML = '<p class="muted">AI Assistant is thinking…</p>';
  try {
    const r = await api('/ai', { method: 'POST', body: { mode, text } });
    let html = '<div class="card" style="margin-top:14px"><span class="pill">AI Assistant</span>';
    if (r.suggestions) html += '<ul>' + r.suggestions.map((s) => '<li class="body-text">' + esc(s) + '</li>').join('') + '</ul>';
    if (r.rewritten) html += '<p class="body-text">' + esc(r.rewritten) + '</p>' + (r.note ? '<p class="small muted">' + esc(r.note) + '</p>' : '');
    if (r.message) html += '<p class="body-text">' + esc(r.message) + '</p>';
    if (r.advice) html += '<p class="body-text">' + (r.safe ? '✅ ' : '⚠️ ') + esc(r.advice) + '</p>';
    if (r.support && r.support !== r.message) html += '<p class="body-text">💜 ' + esc(r.support) + '</p>';
    html += '<p class="small muted">' + esc(r.disclaimer || '') + '</p></div>';
    outEl.innerHTML = html;
    return r;
  } catch (e) { outEl.innerHTML = ''; toast(e.message, true); return null; }
}

async function viewProfile(params) {
  const seq = ++renderSeq;
  const tab = params.get('tab') || 'mine';
  $app.innerHTML = '<h2 class="section-title">Your anonymous profile</h2>' +
    '<p class="muted">Guest-only identity stored in this browser. Nobody sees who you are.</p><div id="dashBody">' + skeleton() + '</div>';
  try {
    const d = await api('/dashboard');
    if (seq !== renderSeq) return;
    const tabs = [['mine', 'My Secrets'], ['saved', 'Saved'], ['polls', 'My Polls'], ['blocked', 'Blocked'], ['appeals', 'Appeals']];
    let body = '';
    if (tab === 'mine') body = d.mine.length ? '<div class="grid">' + d.mine.map((p) => postCard(p)).join('') + '</div>'
      : emptyState('§', 'No confessions yet', 'Your anonymous posts will live here.', '<p><a class="btn btn-primary" href="#/create">Share a secret</a></p>');
    else if (tab === 'saved') body = d.saved.length ? '<div class="grid">' + d.saved.map((p) => postCard(p)).join('') + '</div>'
      : emptyState('§', 'Nothing saved', 'Tap Save on any confession to keep it here.', '');
    else if (tab === 'polls') body = d.myPolls.length ? '<div class="grid">' + d.myPolls.map(pollCard).join('') + '</div>'
      : emptyState('§', 'No polls yet', 'Create an anonymous poll.', '<p><a class="btn" href="#/polls">Create poll</a></p>');
    else if (tab === 'blocked') body = d.blocked.length ? d.blocked.map((b) =>
      '<div class="list-row"><span>⛔ <b>' + esc(b.alias) + '</b> <span class="muted small">blocked ' + timeAgo(b.createdAt) + '</span></span>' +
      '<button class="btn btn-ghost btn-sm" data-act="unblock" data-id="' + esc(b.id) + '">Unblock</button></div>').join('')
      : emptyState('§', 'Nobody blocked', 'Blocked aliases will appear here. Their posts and comments stay hidden from you.', '');
    else body = '<form id="appealForm"><label for="appealMsg">Appeal to moderation</label>' +
      '<textarea id="appealMsg" maxlength="1000" placeholder="Explain what happened…" required style="min-height:84px"></textarea>' +
      '<p><button class="btn btn-primary" type="submit">Submit appeal</button></p></form>' +
      (d.appeals.length ? d.appeals.map((a) => '<div class="list-row"><span>' + esc(a.message) + '</span><span class="pill">' + esc(a.status) + '</span></div>').join('')
        : '<p class="muted">No appeals yet.</p>');
    document.getElementById('dashBody').innerHTML =
      (d.suspended ? '<div class="announce">This guest identity is suspended. You can still browse and submit an appeal below.</div>' : '') +
      '<div class="tabs">' + tabs.map(([v, l]) => '<a class="chip' + (tab === v ? ' active' : '') + '" href="#/profile?tab=' + v + '">' + l + '</a>').join('') +
      '<a class="chip" href="#/notifications">Notifications</a><a class="chip" href="#/settings">Settings</a>' +
      (d.isAdmin ? '<a class="chip" href="#/admin">Admin panel</a>' : '') + '</div>' + body;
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
        '<a href="' + esc(n.link) + '" style="color:inherit;text-decoration:none"><div class="card' + (n.read ? '' : ' notif-unread') + '" style="margin-bottom:10px">' +
        '<p class="body-text" style="margin:0">' + esc(n.text) + '</p><p class="muted small">' + timeAgo(n.createdAt) + (n.read ? '' : ' · new') + '</p></div></a>').join('')
        : emptyState('§', 'No notifications yet', 'Comments, replies, reactions and poll results on your posts will appear here — always anonymously.', ''));
  } catch (e) { if (seq === renderSeq) document.getElementById('notifBody').innerHTML = emptyState('!', 'Could not load notifications', e.message, ''); }
}

function viewSettings() {
  const code = guest && guest.code ? guest.code : '(created before codes were shown — restore is unavailable for this guest)';
  $app.innerHTML = '<div class="panel"><h2 class="section-title">Settings</h2>' +
    '<h3>Your guest code</h3><p class="muted">This code restores your anonymous identity (your posts, saved items, notifications) on another device. ' +
    'Keep it private — anyone with the code becomes this guest. There is no email or password.</p>' +
    '<div class="code-box"><span style="flex:1">' + esc(code) + '</span>' +
    (guest && guest.code ? '<button class="btn btn-ghost btn-sm" data-act="copy-code">Copy</button>' : '') + '</div>' +
    '<h3 style="margin-top:28px">Restore a guest</h3><form id="restoreForm"><label for="restoreCode">Guest code</label>' +
    '<input type="text" id="restoreCode" placeholder="SECRET-XXXXXX-XXXXXX" required>' +
    '<p><button class="btn btn-primary" type="submit">Restore identity</button></p></form>' +
    '<h3 style="margin-top:28px">Privacy</h3><p class="body-text">SECRET never asks for your name, email or phone. ' +
    'Each post gets a fresh random alias. Clearing browser data creates a brand-new guest unless you restore with your code.</p>' +
    '<p><a class="btn btn-ghost btn-sm" href="#/privacy">Privacy Policy</a> <a class="btn btn-ghost btn-sm" href="#/guidelines">Community Guidelines</a></p>' +
    '<h3 style="margin-top:28px">Start fresh</h3><p class="muted">Abandon this guest identity on this browser and begin as a new anonymous guest. Old posts stay, but you lose control of them unless you saved the code.</p>' +
    '<button class="btn btn-danger" data-act="start-fresh">Start fresh as a new guest</button></div>';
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
      stat('Confessions', s.confessions) + stat('Pending posts', s.pendingPosts) + stat('Comments', s.comments) +
      stat('Reactions', s.reactions) + stat('Polls', s.polls) + stat('Pending reports', s.pendingReports) +
      stat('Removed content', s.removed) + stat('Suspended guests', s.suspended) + '</div>' +
      '<h3>Held for review (' + d.pending.length + ')</h3>' +
      (d.pending.length ? d.pending.map((p) => '<div class="card" style="margin-bottom:12px"><b>' + esc(p.title) + '</b> <span class="pill">' + esc(p.publicId) + '</span>' +
        '<p class="body-text">' + esc(p.body.slice(0, 300)) + '</p><p class="small" style="color:#D58C9F">' + esc(p.flagReason || '') + '</p>' +
        '<button class="btn btn-primary btn-sm" data-act="admin" data-action="approvePost" data-public="' + esc(p.publicId) + '">Approve</button> ' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removePost" data-public="' + esc(p.publicId) + '">Remove</button></div>').join('')
        : '<p class="muted">Nothing held. Auto-hold catches phone numbers, emails and contact handles.</p>') +
      (d.pendingComments.length ? '<h3>Held comments</h3>' + d.pendingComments.map((c) =>
        '<div class="list-row"><span>' + esc(c.body.slice(0, 160)) + ' <span class="muted small">' + esc(c.flagReason || '') + '</span></span><span>' +
        '<button class="btn btn-primary btn-sm" data-act="admin" data-action="approveComment" data-comment="' + esc(c.id) + '">Approve</button> ' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removeComment" data-comment="' + esc(c.id) + '">Remove</button></span></div>').join('') : '') +
      '<h3 style="margin-top:26px">Reports queue (' + d.reports.length + ')</h3>' +
      (d.reports.length ? d.reports.map((r) => '<div class="list-row"><span><b>' + esc(r.targetType) + '</b> — ' + esc(r.reason) +
        '<br><span class="muted small">' + esc(r.target ? (r.target.title || r.target.body || '') : '(target gone)') + ' · ' + timeAgo(r.createdAt) + '</span></span><span>' +
        '<button class="btn btn-danger btn-sm" data-act="admin-report" data-id="' + esc(r.id) + '" data-remove="1">Remove content</button> ' +
        '<button class="btn btn-ghost btn-sm" data-act="admin-report" data-id="' + esc(r.id) + '">Dismiss</button></span></div>').join('')
        : '<p class="muted">No pending reports.</p>') +
      '<h3 style="margin-top:26px">Recent confessions</h3>' +
      (d.recentPosts.length ? d.recentPosts.map((p) => '<div class="list-row"><span><a href="#/post/' + esc(p.publicId) + '">' + esc(p.title) + '</a> ' +
        '<span class="pill">' + esc(p.status) + '</span> <span class="muted small">' + esc(p.category) + ' · ' + timeAgo(p.createdAt) + '</span></span><span>' +
        (p.status === 'removed'
          ? '<button class="btn btn-ghost btn-sm" data-act="admin" data-action="restorePost" data-public="' + esc(p.publicId) + '">Restore</button>'
          : '<button class="btn btn-danger btn-sm" data-act="admin" data-action="removePost" data-public="' + esc(p.publicId) + '">Remove</button>') + '</span></div>').join('')
        : '<p class="muted">No confessions yet.</p>') +
      '<h3 style="margin-top:26px">Polls</h3>' +
      (d.polls.length ? d.polls.map((p) => '<div class="list-row"><span>' + esc(p.question) + ' <span class="muted small">' + p.totalVotes + ' votes</span></span>' +
        '<button class="btn btn-danger btn-sm" data-act="admin" data-action="deletePoll" data-poll="' + esc(p.id) + '">Delete</button></div>').join('')
        : '<p class="muted">No polls yet.</p>') +
      '<h3 style="margin-top:26px">Guests</h3>' +
      (d.guests.length ? d.guests.map((g) => '<div class="list-row"><span>Guest <code>' + esc(g.ref) + '</code> <span class="muted small">' +
        g.posts + ' posts · ' + g.comments + ' comments · joined ' + timeAgo(g.createdAt) + (g.suspended ? ' · SUSPENDED' : '') + '</span></span>' +
        '<button class="btn ' + (g.suspended ? 'btn-ghost' : 'btn-danger') + ' btn-sm" data-act="admin" data-action="' + (g.suspended ? 'unsuspendGuest' : 'suspendGuest') + '" data-guest="' + esc(g.ref) + '">' +
        (g.suspended ? 'Unsuspend' : 'Suspend') + '</button></div>').join('') : '<p class="muted">No guests yet.</p>') +
      '<h3 style="margin-top:26px">Appeals (' + d.appeals.length + ')</h3>' +
      (d.appeals.length ? d.appeals.map((a) => '<div class="list-row"><span>' + esc(a.message) + ' <span class="muted small">guest ' + esc(a.guestRef) + '</span></span><span>' +
        '<button class="btn btn-primary btn-sm" data-act="admin-appeal" data-id="' + esc(a.id) + '" data-approve="1">Approve</button> ' +
        '<button class="btn btn-ghost btn-sm" data-act="admin-appeal" data-id="' + esc(a.id) + '">Reject</button></span></div>').join('')
        : '<p class="muted">No pending appeals.</p>') +
      '<h3 style="margin-top:26px">Categories</h3><div>' +
      d.categories.map((c) => '<button class="chip' + (c.active ? ' active' : '') + '" data-act="admin" data-action="toggleCategory" data-cat-id="' + esc(c.id) + '" style="margin:0 6px 8px 0">' +
        esc(c.name) + (c.active ? '' : ' (off)') + '</button>').join('') + '</div>' +
      '<form id="addCatForm" class="toolbar"><input type="text" id="newCat" maxlength="40" placeholder="New category" style="max-width:260px">' +
      '<button class="btn btn-ghost btn-sm" type="submit">Add category</button></form>' +
      '<h3 style="margin-top:26px">Site settings</h3><form id="siteSettingsForm">' +
      '<label for="announce">Announcement banner (blank = hidden)</label><input type="text" id="announce" maxlength="300" value="' + esc(d.settings.announcement) + '">' +
      '<label><input type="checkbox" id="aiEnabled" ' + (d.settings.aiEnabled ? 'checked' : '') + '> AI Assistant enabled</label>' +
      '<p><button class="btn btn-primary" type="submit">Save settings</button></p></form>' +
      '<h3 style="margin-top:26px">Moderation log</h3>' +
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
  about: ['About SECRET', '<p>SECRET is an anonymous confession platform built for Gen-Z, students and young adults — starting in Bangladesh, open to the world.</p>' +
    '<p>There is no signup and no real name. You arrive as a guest, every post wears a fresh random alias, and your identity stays yours. ' +
    'Confess, react, comment, join the Crush Zone, vote in Secret Polls, and get writing help from a clearly-labeled AI Assistant that never pretends to be human and never invents fake confessions.</p>' +
    '<h2>Your Secret. Your Identity. Your Freedom.</h2><p>That is the whole promise: speak honestly, stay anonymous, and treat other people\'s secrets with kindness.</p>'],
  privacy: ['Privacy Policy', '<p>SECRET is guest-only. We do not ask for your name, email, phone number or password, and there is no login or signup.</p>' +
    '<h2>What is stored</h2><p>Your anonymous guest identity (a random ID and a hashed restore code), the confessions, comments, reactions, poll votes, saved posts, blocks, reports and notifications you create. ' +
    'Each post shows only a random alias — never your guest ID or code.</p>' +
    '<h2>Your guest code</h2><p>The code in Settings restores your identity on another device. Anyone holding it can act as your guest, so keep it private. Only its hash is stored on the server.</p>' +
    '<h2>Moderation</h2><p>Posts containing phone numbers, emails or contact handles are held for review. Moderators can remove content and suspend guest identities; a privacy-conscious log records moderation actions.</p>' +
    '<h2>What we never do</h2><p>No fake confessions, no fake engagement counts, no selling personal data, and no identifying or tracking other people.</p>'],
  terms: ['Terms of Service', '<p>By using SECRET you agree to these terms. SECRET is recommended for users aged 18+.</p>' +
    '<h2>Your content</h2><p>You are responsible for what you post. Do not post illegal content, threats, harassment, doxxing, impersonation, or non-consensual intimate material. ' +
    'Do not share another person\'s private information, contact details or identifiable photos without their consent.</p>' +
    '<h2>Moderation</h2><p>Content may be held, removed, or guest identities suspended for breaking these terms or the Community Guidelines. You may appeal from your dashboard.</p>' +
    '<h2>Availability</h2><p>SECRET is provided as-is. Guest identities live in your browser; losing your guest code and browser data means losing control of that identity.</p>'],
  guidelines: ['Community Guidelines', '<p>SECRET works when strangers are kind to strangers.</p>' +
    '<h2>Be kind</h2><p>No harassment, bullying, hate, threats or shaming. Disagree with ideas, never attack people.</p>' +
    '<h2>Protect privacy</h2><p>No phone numbers, emails, addresses, school/office details that identify someone, or photos of others without consent. Such posts are auto-held for review.</p>' +
    '<h2>No spam or fakes</h2><p>No spam, scams, duplicate posting, impersonation, or fake engagement. The AI Assistant is labeled and never poses as a person.</p>' +
    '<h2>If you are struggling</h2><p>You matter. If you might harm yourself, contact local emergency services (999 in Bangladesh) or a trusted person now. ' +
    'Kaan Pete Roi (Bangladesh) offers emotional support: 09612-119911. Reporting a post that worries you helps moderators respond supportively.</p>' +
    '<h2>Reporting</h2><p>Use Report on any post or comment, and Block to hide an alias from your feed. Moderators review the queue and can remove content or suspend guests; appeals are available in your dashboard.</p>']
};
function viewStatic(key) {
  const page = STATIC_PAGES[key];
  $app.innerHTML = '<div class="prose"><h2 class="section-title">' + esc(page[0]) + '</h2>' + page[1] + '</div>';
}

async function refresh() { await loadBoot(); route(); }
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  try {
    if (act === 'chip-cat') {
      feedState.category = el.dataset.cat; feedState.offset = 0;
      document.getElementById('feedControls').innerHTML = feedControls(feedState.category, feedState.filter);
      document.getElementById('feed').innerHTML = skeleton();
      await loadFeed(renderSeq, false);
    } else if (act === 'load-more') { feedState.offset += 30; await loadFeed(renderSeq, true); }
    else if (act === 'react') {
      const card = el.closest('.card');
      const current = card.querySelector('.react.mine');
      const type = current && current.dataset.type === el.dataset.type ? null : el.dataset.type;
      const r = await api('/confessions/' + el.dataset.id + '/react', { method: 'POST', body: { type } });
      const tmp = document.createElement('div'); tmp.innerHTML = postCard(r.post);
      card.replaceWith(tmp.firstElementChild);
    } else if (act === 'save') {
      const r = await api('/confessions/' + el.dataset.id + '/save', { method: 'POST', body: {} });
      el.textContent = r.saved ? '🔖 Saved' : '🔖 Save';
      toast(r.saved ? 'Saved to your profile.' : 'Removed from saved.');
    } else if (act === 'share') {
      const url = location.origin + '/#/post/' + el.dataset.id;
      if (navigator.share) { try { await navigator.share({ title: 'SECRET confession', url }); } catch (_) { /* cancelled */ } }
      else { await navigator.clipboard.writeText(url); toast('Share link copied: ' + url); }
    } else if (act === 'delete-post') {
      if (!await confirmModal('Delete confession?', 'This removes your confession for everyone. This cannot be undone from the app.', 'Delete')) return;
      await api('/confessions/' + el.dataset.id, { method: 'DELETE' });
      toast('Confession deleted.'); refresh();
    } else if (act === 'report-post' || act === 'report-comment') {
      const reason = prompt('Why are you reporting this? (doxxing, harassment, spam…)');
      if (reason === null) return;
      const base = act === 'report-post' ? '/confessions/' : '/comments/';
      await api(base + el.dataset.id + '/report', { method: 'POST', body: { reason } });
      toast('Reported. Moderators will review it anonymously.');
    } else if (act === 'block-post' || act === 'block-comment') {
      if (!await confirmModal('Block this alias?', 'Their posts and comments will be hidden from you.', 'Block')) return;
      const base = act === 'block-post' ? '/confessions/' : '/comments/';
      const r = await api(base + el.dataset.id + '/block', { method: 'POST', body: {} });
      toast('Blocked ' + r.alias + '.'); refresh();
    } else if (act === 'react-comment') {
      const wrap = el.closest('.reactions');
      const current = wrap.querySelector('.react.mine');
      const type = current && current.dataset.type === el.dataset.type ? null : el.dataset.type;
      await api('/comments/' + el.dataset.id + '/react', { method: 'POST', body: { type } });
      route();
    } else if (act === 'reply-toggle') {
      const form = el.closest('.comment-main').querySelector('.reply-form');
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector('textarea').focus();
    } else if (act === 'delete-comment') {
      if (!await confirmModal('Delete comment?', 'This removes your comment for everyone.', 'Delete')) return;
      await api('/comments/' + el.dataset.id, { method: 'DELETE' });
      toast('Comment deleted.'); route();
    } else if (act === 'vote') {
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
      input.placeholder = 'Another option'; input.style.marginBottom = '8px';
      box.appendChild(input);
    } else if (act === 'ai') {
      const text = document.getElementById('cBody').value || document.getElementById('cTitle').value;
      const r = await runAI(el.dataset.mode, text, document.getElementById('aiOut'));
      if (r && el.dataset.mode === 'rewrite' && r.rewritten) document.getElementById('cBody').value = r.rewritten;
      if (r && el.dataset.mode === 'titles' && r.suggestions && r.suggestions[0]) toast('Tap a title idea into the Title field manually, or copy it.');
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
      toast('Done.'); route();
    } else if (act === 'admin-report') {
      await api('/admin/action', { method: 'POST', body: { action: 'resolveReport', reportId: el.dataset.id, removeTarget: !!el.dataset.remove } });
      toast('Report resolved.'); route();
    } else if (act === 'admin-appeal') {
      await api('/admin/action', { method: 'POST', body: { action: 'resolveAppeal', appealId: el.dataset.id, approve: !!el.dataset.approve } });
      toast('Appeal resolved.'); route();
    }
  } catch (err) { toast(err.message, true); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'filterSel') {
    feedState.filter = e.target.value; feedState.offset = 0;
    document.getElementById('feed').innerHTML = skeleton();
    loadFeed(renderSeq, false);
  }
});
document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (!form.id && !form.classList.contains('reply-form')) return;
  e.preventDefault();
  try {
    if (form.id === 'confessForm') {
      const editId = new URLSearchParams(location.hash.split('?')[1] || '').get('edit');
      const payload = { title: document.getElementById('cTitle').value, body: document.getElementById('cBody').value,
        category: document.getElementById('cCat').value, mood: document.getElementById('cMood').value,
        tags: document.getElementById('cTags').value.split(',').map((t) => t.trim()).filter(Boolean), image: pendingImage };
      const btn = document.getElementById('confessSubmit'); btn.disabled = true;
      const r = editId
        ? await api('/confessions/' + editId, { method: 'PATCH', body: payload })
        : await api('/confessions', { method: 'POST', body: payload });
      if (r.support) toast(r.support);
      toast(r.held ? 'Held for review: it contains contact details. It will appear after moderator approval.' : 'Published anonymously as ' + r.post.alias + '.');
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
        category: document.getElementById('pollCat').value, expiryDays: document.getElementById('pollDays').value } });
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
      await loadBoot(); toast('Admin claimed. This guest is now the admin.'); route();
    } else if (form.id === 'addCatForm') {
      await api('/admin/action', { method: 'POST', body: { action: 'addCategory', name: document.getElementById('newCat').value } });
      await loadBoot(); toast('Category added.'); route();
    } else if (form.id === 'siteSettingsForm') {
      await api('/admin/action', { method: 'POST', body: { action: 'updateSettings',
        announcement: document.getElementById('announce').value, aiEnabled: document.getElementById('aiEnabled').checked } });
      await loadBoot(); toast('Settings saved.'); route();
    }
  } catch (err) {
    toast(err.message, true);
    const btn = document.getElementById('confessSubmit'); if (btn) btn.disabled = false;
  }
});

function route() {
  document.title = 'SECRET — Your Secret. Your Identity. Your Freedom.';
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const params = new URLSearchParams(queryPart || '');
  const seg = pathPart.split('/').filter(Boolean);
  const navKey = seg[0] === 'crush' ? 'crush' : seg[0] === 'polls' ? 'polls' : seg[0] === 'trending' ? 'trending'
    : seg[0] === 'search' ? 'search' : seg[0] === 'ai' ? 'ai' : seg[0] === 'profile' ? 'profile' : 'home';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === navKey));
  window.scrollTo(0, 0);
  if (!seg.length) viewHome(params);
  else if (seg[0] === 'crush') viewCrush();
  else if (seg[0] === 'polls') viewPolls(params);
  else if (seg[0] === 'trending') viewTrending();
  else if (seg[0] === 'search') viewSearch(params);
  else if (seg[0] === 'create') viewCreate(params);
  else if (seg[0] === 'post' && seg[1]) viewPost(decodeURIComponent(seg[1]));
  else if (seg[0] === 'profile') viewProfile(params);
  else if (seg[0] === 'notifications') viewNotifications();
  else if (seg[0] === 'settings') viewSettings();
  else if (seg[0] === 'admin') viewAdmin();
  else if (seg[0] === 'ai') viewAI();
  else if (STATIC_PAGES[seg[0]]) viewStatic(seg[0]);
  else $app.innerHTML = emptyState('§', 'Page not found', 'That corner of SECRET does not exist.', '<p><a class="btn" href="#/">Back home</a></p>');
}
window.addEventListener('hashchange', route);
(async function init() {
  try { await ensureGuest(); } catch (e) { toast('Could not create your guest identity: ' + e.message, true); }
  await loadBoot();
  route();
})();
