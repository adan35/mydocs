// Local end-to-end check of the Worker with real websockets and the same y-websocket client
// the app uses. Start it first: `npm run worker:dev` (with DEV_AUTH=1 in worker/.dev.vars).
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const BASE = process.env.API ?? 'http://localhost:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (path, { token, body, method } = {}) => {
  const res = await fetch(BASE + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = async (email) =>
  (await call('/api/auth/dev', { body: { email, name: email.split('@')[0] } })).body.token;
const join = (id, { token, k }) => {
  const doc = new Y.Doc();
  const q = new URLSearchParams({ ...(token ? { token } : {}), ...(k ? { k } : {}) });
  const provider = new WebsocketProvider(BASE.replace('http', 'ws') + '/ws', id, doc, {
    params: Object.fromEntries(q),
    WebSocketPolyfill: WebSocket,
    disableBc: true,
  });
  return { doc, text: doc.getText('text'), provider, closes: [] };
};
const synced = (c) => new Promise((r) => (c.provider.synced ? r() : c.provider.once('sync', r)));

const stamp = Date.now();
const [alice, bob, carol] = await Promise.all(
  ['alice', 'bob', 'carol'].map((n) => login(`${n}${stamp}@x.com`)),
);
const bobEmail = `bob${stamp}@x.com`;

// Create, then share by link (view) and with Bob (edit).
const made = await call('/api/shares', { token: alice, body: { name: 'Plan.md', text: 'hello' } });
assert.equal(made.status, 200);
const { id, linkKey } = made.body;
assert.equal((await call(`/api/shares/${id}`, {})).status, 401, 'signed out, no key: no access');
assert.equal(
  (await call(`/api/shares/${id}`, { token: carol })).status,
  403,
  'stranger: no access',
);
assert.equal(
  (await call(`/api/shares/${id}/settings`, { token: bob, body: { linkRole: 'edit' } })).status,
  403,
  'non-owner cannot change settings',
);
let s = await call(`/api/shares/${id}/settings`, {
  token: alice,
  body: { linkRole: 'view', addMember: { email: bobEmail, role: 'edit' } },
});
assert.equal(s.status, 200);
assert.equal(
  (await call(`/api/shares/${id}?k=${linkKey}`, {})).body.role,
  'view',
  'link viewer without sign-in',
);
assert.equal((await call(`/api/shares/${id}`, { token: bob })).body.role, 'edit');
assert.deepEqual(
  (await call('/api/shares', { token: bob })).body.map((i) => i.id),
  [id],
  'Bob sees it in his inbox',
);
assert.equal((await call('/api/shares', { token: alice })).body.length, 0);

// Live editing: Alice and Bob edit, Carol views through the link.
const a = join(id, { token: alice });
const b = join(id, { token: bob });
const c = join(id, { k: linkKey });
await Promise.all([synced(a), synced(b), synced(c)]);
assert.equal(a.text.toString(), 'hello');
assert.equal(c.text.toString(), 'hello');
a.text.insert(5, ' world');
await sleep(300);
assert.equal(b.text.toString(), 'hello world', 'Bob sees Alice');
assert.equal(c.text.toString(), 'hello world', 'link viewer sees Alice');
b.text.insert(0, '>> ');
await sleep(300);
assert.equal(a.text.toString(), '>> hello world', 'Alice sees Bob');
c.text.insert(0, 'HACK ');
await sleep(300);
assert.equal(a.text.toString(), '>> hello world', 'a viewer cannot write');
assert.equal(b.text.toString(), '>> hello world');

// History: who changed what, visible to everyone with access; emails only to the owner.
const hist = (await call(`/api/shares/${id}/history`, { token: alice })).body;
assert.deepEqual(hist.authors.map((x) => x.name.replace(/\d+/, '')).sort(), ['alice', 'bob']);
assert.ok(
  hist.authors.every((x) => x.email),
  'owner sees emails',
);
const bobIdx = hist.authors.findIndex((x) => x.name.startsWith('bob'));
const bobSession = hist.sessions.find((x) => x.a === bobIdx);
assert.deepEqual(
  bobSession.lines.map((l) => l.type),
  ['del', 'add'],
  "Bob's change replaced a line",
);
assert.equal(hist.blame.map((l) => l.text).join('\n'), '>> hello world');
const seen = (await call(`/api/shares/${id}/history?k=${linkKey}`, {})).body;
assert.ok(
  seen.authors.every((x) => !('email' in x)),
  'link viewers never see email addresses',
);
assert.equal((await call(`/api/shares/${id}/history`, {})).status, 401);

// Persistence: everyone leaves, a new client still sees the text.
for (const x of [a, b, c]) x.provider.destroy();
await sleep(300);
const d = join(id, { token: bob });
await synced(d);
assert.equal(d.text.toString(), '>> hello world', 'state survives');

// Files: editors upload, anyone with access downloads, limits hold, and deleting frees them.
const file = (path, { token, body } = {}) =>
  fetch(`${BASE}/api/shares/${path}`, {
    method: body ? 'PUT' : 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  });
const pic = `${id}/file?name=${encodeURIComponent('../img/a b.png')}`;
assert.equal((await file(pic, { token: carol, body: 'x' })).status, 403, 'stranger cannot upload');
assert.equal((await file(`${pic}&k=${linkKey}`, { token: carol, body: 'x' })).status, 403);
assert.equal((await file(pic, { token: bob, body: 'png bytes' })).status, 200, 'editor uploads');
assert.equal((await file(pic, {})).status, 401);
const got = await file(`${pic}&k=${linkKey}`);
assert.equal(await got.text(), 'png bytes', 'link viewer downloads');
assert.equal(got.headers.get('content-type'), 'application/octet-stream');
const mb = (n) => new Uint8Array(n * 1024 * 1024);
assert.equal((await file(pic, { token: bob, body: mb(11) })).status, 413, '10 MB a file');
const many = await call('/api/shares', { token: carol, body: { name: 'Many.md', text: '' } });
const up = (n, body) => file(`${many.body.id}/file?name=${n}.png`, { token: carol, body });
for (let i = 0; i < 9; i++) assert.equal((await up(i, mb(10))).status, 200);
const race = await Promise.all([up('x', mb(6)), up('y', mb(6))]);
assert.deepEqual(race.map((r) => r.status).sort(), [200, 507], '100 MB a person, even at once');
assert.equal((await up(0, 'small')).status, 200, 'replacing a file counts only the difference');
await call(`/api/shares/${many.body.id}`, { token: carol, method: 'DELETE' });
const again = await call('/api/shares', {
  token: carol,
  body: { name: 'A.pdf', text: '', file: true },
});
const whole = `${again.body.id}/file?name=file`;
for (let i = 0; i < 9; i++)
  assert.equal(
    (await file(`${again.body.id}/file?name=${i}`, { token: carol, body: mb(10) })).status,
    200,
    'deleting a share frees its space',
  );
await call(`/api/shares/${again.body.id}/settings`, {
  token: carol,
  body: { addMember: { email: bobEmail, role: 'edit' } },
});
assert.equal((await file(whole, { token: bob, body: 'x' })).status, 403, 'only the owner replaces');
await call(`/api/shares/${again.body.id}`, { token: carol, method: 'DELETE' });

// Revoking the link closes the viewer; stopping sharing closes everyone.
const c2 = join(id, { k: linkKey });
await synced(c2);
let closed = false;
c2.provider.on('connection-close', (e) => e?.code === 4403 && (closed = true));
await call(`/api/shares/${id}/settings`, { token: alice, body: { linkRole: 'off' } });
await sleep(400);
assert.ok(closed, 'link viewer is disconnected when the link is turned off');
assert.equal((await call(`/api/shares/${id}?k=${linkKey}`, {})).status, 401);
c2.provider.destroy();
await call(`/api/shares/${id}/settings`, { token: alice, body: { removeMember: bobEmail } });
assert.equal(
  (await call(`/api/shares/${id}`, { token: bob })).status,
  403,
  'removed member loses access',
);
assert.equal((await call('/api/shares', { token: bob })).body.length, 0);
d.provider.destroy();
assert.equal((await call(`/api/shares/${id}`, { token: alice, method: 'DELETE' })).status, 200);
assert.equal((await call(`/api/shares/${id}`, { token: alice })).status, 404);

// Several people at once, with the folder it came from; nobody is added when one address is wrong.
const plan = (await call('/api/shares', { token: alice, body: { name: 'P.md', text: '' } })).body
  .id;
const addAll = (emails) =>
  call(`/api/shares/${plan}/settings`, {
    token: alice,
    body: { folder: 'Trip/Notes', addMembers: { emails, role: 'edit' } },
  });
assert.equal((await addAll([bobEmail, 'nope'])).status, 400);
assert.equal((await call(`/api/shares/${plan}`, { token: bob })).status, 403);
s = await addAll([bobEmail, `carol${stamp}@x.com`, `alice${stamp}@x.com`]);
assert.deepEqual(Object.keys(s.body.members), [bobEmail, `carol${stamp}@x.com`]);
assert.equal((await call(`/api/shares/${plan}`, { token: bob })).body.folder, 'Trip/Notes');
assert.equal((await call('/api/shares', { token: carol })).body[0].folder, 'Trip/Notes');
const dan = `dan${stamp}@x.com`;
// Someone invited to this document alone is not told which folder it is in.
await call(`/api/shares/${plan}/settings`, {
  token: alice,
  body: { addMember: { email: dan, role: 'view' } },
});
const dave = await login(dan);
assert.equal((await call(`/api/shares/${plan}`, { token: dave })).body.folder, undefined);
assert.equal((await call('/api/shares', { token: dave })).body[0].folder, undefined);
await call(`/api/shares/${plan}`, { token: alice, method: 'DELETE' });

// Teams: one change reaches every document shared with the team.
const carolEmail = `carol${stamp}@x.com`;
const team = crypto.randomUUID();
const save = (token, body) => call('/api/teams', { token, body: { id: team, ...body } });
const inbox = async (token) => (await call('/api/shares', { token })).body.map((i) => i.id).sort();
assert.equal((await save(null, { isNew: true, name: 'X', members: [] })).status, 401);
assert.equal((await save(alice, { name: 'X', members: [bobEmail] })).status, 404, 'not made yet');
assert.equal((await save(alice, { isNew: true, name: 'X', members: ['nope'] })).status, 400);
const made2 = await save(alice, { isNew: true, name: 'Crew', members: [bobEmail, bobEmail] });
assert.deepEqual(made2.body.members, [bobEmail]);
const docs = [];
for (const name of ['One.md', 'Two.md']) {
  const d2 = (await call('/api/shares', { token: alice, body: { name, text: name } })).body.id;
  docs.push(d2);
  s = await call(`/api/shares/${d2}/settings`, {
    token: alice,
    body: { folder: 'Plans', addTeam: { id: team, role: 'edit' } },
  });
  assert.equal(s.body.teams[0].name, 'Crew');
}
docs.sort();
assert.equal((await call(`/api/shares/${docs[0]}`, { token: bob })).body.role, 'edit');
assert.equal((await call(`/api/shares/${docs[0]}`, { token: bob })).body.teams, undefined);
assert.equal((await call(`/api/shares/${docs[0]}`, { token: carol })).status, 403);
assert.deepEqual(await inbox(bob), docs);
assert.equal((await call('/api/shares', { token: bob })).body[0].folder, 'Plans');
assert.equal(
  (
    await call(`/api/shares/${docs[0]}/settings`, {
      token: alice,
      body: { addTeam: { id: crypto.randomUUID(), role: 'edit' } },
    })
  ).status,
  404,
  'only a team of the owner',
);
assert.equal((await save(carol, { name: 'Mine', members: [carolEmail] })).status, 404);
assert.deepEqual((await call('/api/teams', { token: carol })).body, [], 'teams are private');
// The folder's name is for the team, not for someone who only has the link.
const pub = await call(`/api/shares/${docs[0]}/settings`, {
  token: alice,
  body: { linkRole: 'view' },
});
const byLink = await call(`/api/shares/${docs[0]}?k=${pub.body.linkKey}`, {});
assert.equal(byLink.body.role, 'view');
assert.equal(byLink.body.folder, undefined);
assert.equal((await call(`/api/shares/${docs[0]}`, { token: bob })).body.folder, 'Plans');
await call(`/api/shares/${docs[0]}/settings`, { token: alice, body: { linkRole: 'off' } });
// Swapping Bob for Carol closes Bob's open document at once.
const bobLive = join(docs[0], { token: bob });
await synced(bobLive);
let kicked = false;
bobLive.provider.on('connection-close', (e) => e?.code === 4403 && (kicked = true));
await save(alice, { name: 'Crew', members: [carolEmail] });
await sleep(400);
assert.ok(kicked, 'someone removed from a team is disconnected');
bobLive.provider.destroy();
assert.equal((await call(`/api/shares/${docs[0]}`, { token: bob })).status, 403);
assert.deepEqual(await inbox(bob), []);
assert.deepEqual(await inbox(carol), docs);
// A team taken off one document, a document deleted, and a team deleted.
await call(`/api/shares/${docs[0]}/settings`, { token: alice, body: { removeTeam: team } });
assert.deepEqual(await inbox(carol), [docs[1]]);
assert.equal((await call(`/api/shares/${docs[0]}`, { token: carol })).status, 403);
await call(`/api/shares/${docs[0]}/settings`, {
  token: alice,
  body: { addTeam: { id: team, role: 'view' } },
});
await call(`/api/shares/${docs[1]}`, { token: alice, method: 'DELETE' });
assert.deepEqual(await inbox(carol), [docs[0]]);
assert.equal((await call('/api/teams', { token: alice })).body[0].documents, 1);
assert.equal((await call(`/api/teams/${team}`, { token: bob, method: 'DELETE' })).status, 200);
assert.equal((await call('/api/teams', { token: alice })).body.length, 1, "not Bob's to delete");
await call(`/api/teams/${team}`, { token: alice, method: 'DELETE' });
assert.equal((await call(`/api/shares/${docs[0]}`, { token: carol })).status, 403);
assert.deepEqual((await call(`/api/shares/${docs[0]}`, { token: alice })).body.teams, []);
await call(`/api/shares/${docs[0]}`, { token: alice, method: 'DELETE' });

// Invite emails, against a stand-in for Resend (RESEND_URL in worker/.dev.vars).
const mails = [];
let answer = 200;
const resend = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (answer === 200) mails.push(...JSON.parse(body));
    res.writeHead(answer, { 'content-type': 'application/json' }).end('{"data":[]}');
  });
}).listen(8799);
const people = Array.from({ length: 21 }, (_, i) => `p${i}-${stamp}@x.com`);
const doc = (await call('/api/shares', { token: alice, body: { name: 'Mail.md', text: '' } })).body;
const email = (token, to, more = {}) =>
  call(`/api/shares/${doc.id}/email`, { token, body: { to, ...more } });
for (const p of people)
  s = await call(`/api/shares/${doc.id}/settings`, {
    token: alice,
    body: { addMember: { email: p, role: 'view' } },
  });
assert.equal(s.body.canEmail, true);
assert.equal((await email(null, [people[0]])).status, 401);
assert.equal((await email(bob, [people[0]])).status, 403, 'only the owner emails');
assert.equal((await email(alice, [bobEmail])).status, 403, 'only people it is shared with');
assert.equal((await email(alice, people)).status, 400, '20 at once');
answer = 429;
assert.equal((await email(alice, people.slice(0, 20))).status, 502, 'refused by the mail service');
answer = 200;
assert.equal((await email(alice, people.slice(0, 2))).status, 200, 'a refusal costs nothing');
assert.deepEqual(
  mails.map((m) => m.to),
  [[people[0]], [people[1]]],
  'one email each',
);
assert.match(mails[0].reply_to, /^alice/);
assert.ok(mails[0].html.includes(`/#/s/${doc.id}"`) && !mails[0].html.includes(doc.linkKey));
for (let i = 0; i < 4; i++) assert.equal((await email(alice, [people[0]])).status, 200);
assert.equal((await email(alice, [people[0], people[2]])).status, 429, '5 a day for one address');
assert.equal((await email(alice, people.slice(2, 16))).status, 200);
assert.equal((await email(alice, [people[17]])).status, 429, '20 a day for one sender');
assert.equal(mails.length, 20);
await call(`/api/shares/${doc.id}`, { token: alice, method: 'DELETE' });
resend.close();

// AI: signed-in only, quota enforced, failed provider calls are refunded.
assert.equal(
  (await call('/api/ai', { body: { messages: [{ role: 'user', content: 'hi' }] } })).status,
  401,
);
const big = await call('/api/ai', {
  token: alice,
  body: { messages: [{ role: 'user', content: 'hi' }], maxTokens: 2000 },
});
assert.equal(big.status, 429, 'over the monthly allowance');
const ok = await call('/api/ai', {
  token: alice,
  body: { messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 },
});
assert.ok([502, 429].includes(ok.status), `fake provider key is rejected (${ok.status})`);
assert.equal(
  (await call('/api/me', { token: alice })).body.ai.used,
  0,
  'rejected calls cost nothing',
);
console.log('worker smoke test: all checks passed');
process.exit(0);
