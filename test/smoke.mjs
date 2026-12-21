import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4179;
const BASE = 'http://127.0.0.1:' + PORT;
const server = spawn('node', ['server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), ADMIN_SETUP_CODE: 'test-setup-code', SESSION_SECRET: 'test-secret', DATABASE_URL: '' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? JSON.stringify(extra).slice(0, 300) : ''); }
};
async function call(method, p, guest, body, extraHeaders) {
  const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
  if (guest) { headers['x-guest-id'] = guest.guestId; headers['x-guest-token'] = guest.token; }
  const res = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data, text };
}
try {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  let r = await call('GET', '/api/health');
  check('health ok + db memory honest', r.status === 200 && r.data.ok && r.data.db === 'memory' && r.data.guestOnly, r.data);
  for (const p of ['/api/login', '/api/register', '/api/signup', '/api/auth/login', '/api/forgot-password']) {
    r = await call('POST', p, null, {});
    check('no auth route ' + p, r.status === 404, r.data);
  }
  const home = await (await fetch(BASE + '/')).text();
  check('homepage serves SECRET shell', home.includes('SECRET') && home.includes('app.js'));
  const deep = await (await fetch(BASE + '/post/S-ABC123')).text();
  check('deep link falls back to SPA', deep.includes('SECRET'));
  const js = await fetch(BASE + '/app.js?v=20261221a');
  check('app.js serves', js.status === 200);

  const A = (await call('POST', '/api/guest', null, {})).data;
  const B = (await call('POST', '/api/guest', null, {})).data;
  check('guest create A/B with codes', !!A.guestId && !!A.code && A.guestId !== B.guestId, { A, B });
  r = await call('POST', '/api/guest/restore', null, { code: A.code });
  check('guest restore valid code', r.status === 200 && r.data.guestId === A.guestId, r.data);
  r = await call('POST', '/api/guest/restore', null, { code: 'SECRET-000000-000000' });
  check('guest restore invalid code rejected', r.status === 401, r.data);

  r = await call('GET', '/api/bootstrap', A);
  check('bootstrap 12 communities incl Bangladesh', r.data.categories.length === 12 && r.data.categories.includes('Bangladesh'), r.data.categories);

  r = await call('POST', '/api/confessions', A, { title: 'Campus discussion post', body: 'I have studied in this class for two years and never shared my notes.', category: 'Crush', mood: 'Discussion', tags: ['campus'] });
  const post = r.data.post;
  check('post publish + public ID + alias', r.status === 201 && /^S-[0-9A-F]{6}$/.test(post.publicId) && !!post.alias, r.data);
  check('post view hides guest identity', !JSON.stringify(post).includes(A.guestId) && !('guestId' in post), post);
  r = await call('POST', '/api/confessions', A, { title: 'Campus discussion post', body: 'I have studied in this class for two years and never shared my notes.', category: 'Crush' });
  check('duplicate post blocked', r.status === 409, r.data);
  r = await call('GET', '/api/feed?category=Crush', B);
  check('feed contains post', r.data.posts.some((p) => p.publicId === post.publicId), r.data);

  r = await call('POST', '/api/confessions/' + post.publicId + '/react', B, { type: 'Love' });
  check('reaction Love counts 1', r.data.post.reactions.Love === 1 && r.data.post.reactionsTotal === 1, r.data.post);
  r = await call('POST', '/api/confessions/' + post.publicId + '/react', B, { type: 'Sad' });
  check('reaction change, no duplicate', r.data.post.reactions.Love === 0 && r.data.post.reactions.Sad === 1 && r.data.post.reactionsTotal === 1, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'Funny' });
  check('legacy Funny normalized to Haha', r.data.post.reactions.Haha === 1 && r.data.post.myReaction === 'Haha' && r.data.post.reactionsTotal === 2, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: null });
  check('reaction toggle off', r.data.post.reactions.Haha === 0 && r.data.post.myReaction === null && r.data.post.reactionsTotal === 1, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'Like' });
  check('reaction Like accepted', r.data.post.reactions.Like === 1 && r.data.post.myReaction === 'Like' && r.data.post.reactionsTotal === 2, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'care' });
  check('reaction change Like->Care (lowercase ok)', r.data.post.reactions.Like === 0 && r.data.post.reactions.Care === 1 && r.data.post.myReaction === 'Care' && r.data.post.reactionsTotal === 2, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'Wow' });
  check('reaction Wow accepted', r.data.post.reactions.Wow === 1 && r.data.post.reactions.Care === 0 && r.data.post.reactionsTotal === 2, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'Relatable' });
  check('legacy Relatable normalized to Care', r.data.post.reactions.Care === 1 && r.data.post.myReaction === 'Care' && r.data.post.reactionsTotal === 2, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: null });
  check('reaction remove after change', r.data.post.reactionsTotal === 1 && r.data.post.myReaction === null, r.data.post);
  r = await call('POST', '/api/posts/' + post.publicId + '/react', A, { type: 'Nope' });
  check('unknown reaction rejected', r.status === 400, r.data);
  r = await call('GET', '/api/feed', B);
  check('feed carries reactions + myReaction', r.data.posts.find((p) => p.publicId === post.publicId).myReaction === 'Sad', r.data.posts);

  // Voting: legacy reaction total (1) seeds the score.
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', B, { dir: 1 });
  check('upvote adds to score + myVote', r.data.score === 2 && r.data.myVote === 1, r.data);
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', B, { dir: 1 });
  check('repeat upvote one-per-guest no double count', r.data.score === 2 && r.data.myVote === 1, r.data);
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', B, { dir: -1 });
  check('change to downvote', r.data.score === 0 && r.data.myVote === -1, r.data);
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', B, { dir: 0 });
  check('toggle vote off', r.data.score === 1 && r.data.myVote === 0, r.data);
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', A, { dir: 1 });
  check('second guest vote counts separately', r.data.score === 2 && r.data.myVote === 1, r.data);
  r = await call('POST', '/api/posts/' + post.publicId + '/vote', B, { dir: 5 });
  check('invalid vote dir rejected', r.status === 400, r.data);
  r = await call('GET', '/api/feed?filter=top', B);
  check('feed carries score + myVote', r.data.posts[0].score === 2 && r.data.posts[0].myVote === 0, r.data.posts[0]);
  for (const f of ['hot', 'new', 'top', 'rising']) {
    r = await call('GET', '/api/feed?filter=' + f, B);
    check('feed sort ' + f, r.status === 200 && r.data.posts.length >= 1, r.data);
  }
  r = await call('POST', '/api/posts', B, { title: 'Dhaka traffic discussion', body: 'What is the best way to cross the city during rush hour?', category: 'Bangladesh', mood: 'Question' });
  check('post in new s/Bangladesh community', r.status === 201 && r.data.post.category === 'Bangladesh', r.data);

  r = await call('POST', '/api/comments', B, { postId: post.publicId, body: 'You are brave for saying this.' });
  const comment = r.data.comment;
  check('anonymous comment', r.status === 201 && !!comment.alias, r.data);
  r = await call('POST', '/api/comments', A, { postId: post.publicId, parentId: comment.id, body: 'Thank you, that means a lot.' });
  check('nested reply created', r.status === 201 && r.data.comment.parentId === comment.id, r.data);
  r = await call('GET', '/api/post/' + post.publicId, B);
  check('post detail nests replies', r.data.comments.length === 1 && r.data.comments[0].replies.length === 1, r.data.comments);
  r = await call('POST', '/api/comments/' + comment.id + '/react', A, { type: 'Love' });
  check('comment legacy reaction seeds score', r.data.comment.reactions.Love === 1 && r.data.comment.score === 1, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/react', B, { type: 'Funny' });
  check('comment legacy Funny normalized to Haha', r.data.comment.reactions.Haha === 1 && r.data.comment.myReaction === 'Haha' && r.data.comment.score === 2, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/react', B, { type: null });
  check('comment reaction toggle off', !r.data.comment.reactions.Haha && r.data.comment.myReaction === null && r.data.comment.score === 1, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/react', B, { type: 'Like' });
  check('comment Like accepted', r.data.comment.reactions.Like === 1 && r.data.comment.myReaction === 'Like' && r.data.comment.score === 2, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/react', B, { type: null });
  check('comment Like removed', r.data.comment.reactions.Like === 0 && r.data.comment.myReaction === null && r.data.comment.score === 1, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/vote', A, { dir: 1 });
  check('comment upvote', r.data.score === 2 && r.data.myVote === 1, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/vote', A, { dir: -1 });
  check('comment change to downvote', r.data.score === 0 && r.data.myVote === -1, r.data);
  r = await call('POST', '/api/comments/' + comment.id + '/vote', A, { dir: 0 });
  check('comment toggle vote off', r.data.score === 1 && r.data.myVote === 0, r.data);

  r = await call('POST', '/api/polls', A, { question: 'Best study time?', options: ['Morning', 'Night'], expiryDays: 3 });
  const poll = r.data.poll;
  check('poll create with options', r.status === 201 && poll.options.length === 2, r.data);
  r = await call('POST', '/api/polls/' + poll.id + '/vote', B, { optionId: poll.options[0].id });
  check('poll vote counted', r.data.poll.totalVotes === 1, r.data.poll);
  r = await call('POST', '/api/polls/' + poll.id + '/vote', B, { optionId: poll.options[1].id });
  check('duplicate vote blocked', r.status === 409, r.data);

  r = await call('GET', '/api/search?q=campus', B);
  check('search finds post by tag/text', r.data.posts.some((p) => p.publicId === post.publicId), r.data);
  r = await call('GET', '/api/feed?filter=trending', B);
  check('trending feed works', r.status === 200 && r.data.posts.length >= 1, r.data);

  r = await call('POST', '/api/confessions', B, { title: 'Call me maybe', body: 'My number is 01712345678 please call me tonight.', category: 'Love' });
  check('phone number post auto-held', r.status === 201 && r.data.held === true && r.data.post.status === 'pending', r.data);
  const heldId = r.data.post.publicId;
  r = await call('GET', '/api/feed', A);
  check('held post not in public feed', !r.data.posts.some((p) => p.publicId === heldId), r.data.posts.map((p) => p.publicId));
  r = await call('GET', '/api/dashboard', B);
  check('held post visible to author as pending', r.data.mine.some((p) => p.publicId === heldId && p.status === 'pending'), r.data.mine);

  r = await call('POST', '/api/confessions/' + post.publicId + '/report', B, { reason: 'test report' });
  check('report post', r.data.reported === true, r.data);
  r = await call('POST', '/api/confessions/' + post.publicId + '/save', B, {});
  check('save post', r.data.saved === true, r.data);
  r = await call('GET', '/api/notifications', A);
  check('author notifications (reaction/comment)', r.data.notifications.length >= 2, r.data);

  r = await call('POST', '/api/ai', B, { mode: 'titles', text: 'I miss my best friend who moved abroad last year' });
  check('AI title suggestions labeled', r.data.ai === true && r.data.suggestions.length >= 3, r.data);
  r = await call('POST', '/api/ai', B, { mode: 'safety', text: 'call me on 01712345678' });
  check('AI safety flags phone', r.data.safe === false && r.data.flags.includes('phone number'), r.data);

  r = await call('POST', '/api/confessions/' + post.publicId + '/block', B, {});
  check('block alias', r.data.blocked === true, r.data);
  r = await call('GET', '/api/feed', B);
  check('blocked author hidden from feed', !r.data.posts.some((p) => p.publicId === post.publicId), r.data.posts.map((p) => p.publicId));
  r = await call('GET', '/api/dashboard', B);
  const blockId = r.data.blocked[0] && r.data.blocked[0].id;
  r = await call('DELETE', '/api/blocked/' + blockId, B);
  check('unblock works', r.data.unblocked === true, r.data);

  r = await call('GET', '/api/admin', B);
  check('admin panel denied before claim', r.status === 403, r.data);
  r = await call('POST', '/api/admin/claim', A, { code: 'wrong' });
  check('admin claim wrong code rejected', r.status === 401, r.data);
  r = await call('POST', '/api/admin/claim', A, { code: 'test-setup-code' });
  check('admin claim with setup code', r.data.admin === true, r.data);
  r = await call('POST', '/api/admin/claim', B, { code: 'test-setup-code' });
  check('same-IP other browser re-claims admin with code', r.status === 200 && r.data.admin === true && r.data.reclaim === true, r.data);
  r = await call('GET', '/api/admin', B);
  check('re-claimed browser has admin panel', r.status === 200 && !!r.data.stats, r.data);
  const C = (await call('POST', '/api/guest', null, {})).data;
  r = await call('POST', '/api/admin/claim', C, { code: 'test-setup-code' }, { 'x-forwarded-for': '203.0.113.9' });
  check('other-IP setup code cannot grant admin', r.status === 403, r.data);
  r = await call('GET', '/api/admin', C);
  check('other-IP guest has no admin panel', r.status === 403, r.data);
  r = await call('GET', '/api/admin', A);
  check('admin stats + pending queue + reports', r.data.stats.guests >= 2 && r.data.pending.some((p) => p.publicId === heldId) && r.data.reports.length >= 1, r.data.stats);
  const { createHash } = await import('crypto');
  const guestBRef = createHash('sha256').update(B.guestId).digest('hex').slice(0, 10);
  r = await call('POST', '/api/admin/action', A, { action: 'approvePost', publicId: heldId });
  check('admin approves held post', r.data.done === true, r.data);
  r = await call('GET', '/api/feed', A);
  check('approved post now public', r.data.posts.some((p) => p.publicId === heldId), r.data.posts.map((p) => p.publicId));
  r = await call('POST', '/api/admin/action', A, { action: 'removePost', publicId: heldId });
  check('admin removes content', r.data.done === true, r.data);
  r = await call('GET', '/api/feed', A);
  check('removed post gone from feed', !r.data.posts.some((p) => p.publicId === heldId));

  if (guestBRef) {
    r = await call('POST', '/api/admin/action', A, { action: 'suspendGuest', guestRef: guestBRef });
    check('admin suspends guest', r.data.done === true, r.data);
    r = await call('POST', '/api/confessions', B, { title: 'While suspended', body: 'This should not be allowed to post at all.', category: 'Other' });
    check('suspended guest cannot post', r.status === 403, r.data);
    r = await call('POST', '/api/appeals', B, { message: 'Please review my suspension, I understand the rules now.' });
    check('appeal submitted', r.status === 201, r.data);
    const adminNow = await call('GET', '/api/admin', A);
    const appealId = adminNow.data.appeals[0] && adminNow.data.appeals[0].id;
    r = await call('POST', '/api/admin/action', A, { action: 'resolveAppeal', appealId, approve: true });
    check('admin approves appeal (unsuspends)', r.data.done === true, r.data);
    r = await call('POST', '/api/confessions', B, { title: 'Back again', body: 'Thank you for reviewing my appeal, posting kindly now.', category: 'Other' });
    check('unsuspended guest can post again', r.status === 201, r.data);
  } else {
    check('admin guest list has refs', false);
  }

  r = await call('PATCH', '/api/confessions/' + post.publicId, A, { title: 'Campus discussion post (updated)' });
  check('edit own post', r.data.post.title.includes('updated'), r.data);
  r = await call('DELETE', '/api/confessions/' + post.publicId, C);
  check('non-admin cannot delete others post', r.status === 403, r.data);
} catch (e) {
  fail++; console.log('FAIL harness error', e.message);
} finally {
  server.kill();
  console.log('\nSMOKE RESULT: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
