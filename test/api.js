import assert from 'node:assert/strict';
import { start, client, KEY } from './server.js';
import { toCents, totals, expired, money } from '../public/shared.js';
import { SERVICES, checklist } from '../src/services.js';

// Maths, by hand: 1,234.55 + 10% = 1,358.01 (tax rounds 123.455 up to 123.46)
assert.deepEqual(totals({ lines: [{ price: 100000 }, { price: 23455 }], taxRate: 1000, deposit: 50 }),
  { subtotal: 123455, tax: 12346, total: 135801, deposit: 67901 });
for (const [t, c] of [['1,200.5', 120050], ['$99', 9900], ['-50', -5000], ['.5', 50], ['0.29', 29], ['', null], ['1.234', null], ['abc', null], ['1-2', null]]) assert.equal(toCents(t), c, t);
assert.equal(money(120000, 'AUD'), '$1,200.00');
assert.equal(expired('2026-12-23', Date.parse('2026-12-24T11:59Z')), false);
assert.equal(expired('2026-12-23', Date.parse('2026-12-24T12:01Z')), true);
assert.equal(expired('', Date.now()), false);
const both = checklist(['brand', 'website', 'search']);
assert.equal(new Set(both.map((n) => n.key)).size, both.length, 'nothing asked for twice');
assert.equal(both.find((n) => n.key === 'logo').required, true, 'required by the website, optional for brand');
for (const s of SERVICES) for (const n of s.needs) assert(n.key && n.section && n.label && n.help && ['text', 'files'].includes(n.kind));

const s = await start(8791);
try {
  const owner = client(s.url), visitor = client(s.url);
  const ok = (r, status = 200) => (assert.equal(r.status, status, JSON.stringify(r.body)), r.body);

  // Signing in
  ok(await visitor('GET', '/api/home'), 401);
  ok(await visitor('POST', '/api/login', { key: 'wrong' }), 401);
  ok(await visitor('GET', '/api/home', undefined, { cookie: '__Host-intake=9999999999999.forged' }), 401);
  ok(await owner('POST', '/api/login', { key: KEY }, { origin: 'https://evil.example' }), 403);
  const signedIn = await owner('POST', '/api/login', { key: KEY });
  ok(signedIn);
  assert.match(signedIn.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  assert.deepEqual(ok(await owner('GET', '/api/home')).sites, { quote: 'https://quote.bysnstudio.com', content: 'https://content.bysnstudio.com' });

  // Settings and a quote
  const settings = { name: 'Test Studio', email: 'hi@studio.test', rate: 15000, currency: 'AUD', taxName: 'GST', taxRate: 1000, deposit: 50, days: 30, terms: 'Standard terms', hours: { website: 40 } };
  const line = { service: 'website', name: 'Website', detail: 'Five pages', hours: 40, auto: true, price: 1 };
  const quote = { ...settings, intro: 'Hello', validUntil: '2099-01-01', lines: [line, { service: '', name: 'Discount', detail: '', hours: 0, auto: false, price: -50000 }] };
  ok(await owner('PUT', '/api/settings', { ...settings, name: '' }), 400);
  ok(await owner('PUT', '/api/settings', settings));
  ok(await owner('POST', '/api/projects', { client: '', quote }), 400);
  ok(await owner('POST', '/api/projects', { client: 'X', quote: { ...quote, lines: [{ ...line, hours: -4 }] } }), 400);
  ok(await owner('POST', '/api/projects', { client: 'X', quote: { ...quote, lines: [{ ...line, auto: false, price: -5 }] } }), 400);
  let { project } = ok(await owner('POST', '/api/projects', { client: 'Harbour Clinic', contact: 'Sam', email: 'sam@clinic.test', quote }), 201);
  assert.equal(project.quote.lines[0].price, 600000, 'the server works out the price, not the page');
  const link = `/api/c/${project.token}`;
  assert(project.token.length === 32);

  // Drafts stay private
  assert.deepEqual(Object.keys(ok(await visitor('GET', link))), ['status', 'from', 'sites']);
  ok(await visitor('POST', `${link}/accept`, { name: 'Sam', version: 1 }), 409);
  ok(await visitor('GET', '/api/c/nope'), 404);

  ok(await owner('POST', `/api/projects/${project.id}/send`, {}));
  let seen = ok(await visitor('GET', link));
  const sent = JSON.stringify(seen);
  for (const secret of ['hours', 'rate"', '15000', '"auto"', '"service"', project.id]) assert(!sent.includes(secret), `client must not see ${secret}`);

  // The quote changes while the client has it open
  project = ok(await owner('GET', `/api/projects/${project.id}`)).project;
  assert(project.seen_at, 'opening it is recorded');
  ok(await owner('PUT', `/api/projects/${project.id}`, { client: 'Harbour Clinic', contact: 'Sam', email: '', version: project.version, quote: { ...quote, lines: [{ ...line, hours: 50 }] } }));
  ok(await owner('PUT', `/api/projects/${project.id}`, { client: 'Harbour Clinic', version: project.version, quote }), 409);
  const stale = await visitor('POST', `${link}/accept`, { name: 'Sam Lee', version: seen.version });
  ok(stale, 409);
  assert.equal(stale.body.latest.quote.lines[0].price, 750000);
  ok(await visitor('POST', `${link}/accept`, { name: '  ', version: stale.body.latest.version }), 400);

  // Two people accept at once: one checklist
  const twice = await Promise.all([1, 2].map(() => visitor('POST', `${link}/accept`, { name: 'Sam Lee', version: stale.body.latest.version })));
  assert(twice.some((r) => r.status === 200));
  seen = ok(await visitor('GET', link));
  assert.equal(seen.status, 'accepted'); assert.equal(seen.acceptedBy, 'Sam Lee');
  assert.equal(seen.items.length, checklist(['website']).length);
  project = ok(await owner('GET', `/api/projects/${project.id}`)).project;
  ok(await owner('PUT', `/api/projects/${project.id}`, { client: 'H', version: project.version, quote }), 409);

  // An expired quote can't be accepted
  const old = ok(await owner('POST', '/api/projects', { client: 'Late Clinic', quote: { ...quote, validUntil: '2020-01-01' } }), 201).project;
  ok(await owner('POST', `/api/projects/${old.id}/send`, {}));
  assert.equal(ok(await visitor('GET', `/api/c/${old.token}`)).expired, true);
  ok(await visitor('POST', `/api/c/${old.token}/accept`, { name: 'A', version: 1 }), 409);
  // ...but the owner can still start the job
  const other = ok(await owner('POST', `/api/projects/${old.id}/start`, {}));
  assert.equal(other.items.length, checklist(['website']).length);

  // Text answers
  const find = (label) => seen.items.find((i) => i.label === label);
  const opening = find('Opening hours');
  const put = (item, data, who = visitor) => who('PUT', `${link}/items/${item.id}`, data);
  let item = ok(await put(opening, { value: 'Mon to Fri, 8 to 6', version: 1 })).item;
  assert.equal(item.state, 'sent');
  const clash = await put(opening, { value: 'Different', version: 1 });
  ok(clash, 409); assert.equal(clash.body.item.value, 'Mon to Fri, 8 to 6');
  item = ok(await put(opening, { value: '', version: 2 })).item; assert.equal(item.state, 'open');
  item = ok(await put(opening, { none: true, version: 3 })).item; assert.equal(item.state, 'none');
  item = ok(await put(opening, { value: 'By appointment', version: 4 })).item; assert.equal(item.state, 'sent');
  ok(await put(opening, { none: true, version: 5 }), 409);

  // Files
  const logo = find('Logo files');
  const data = new TextEncoder().encode('<svg onload="alert(1)"/>');
  item = ok(await visitor('POST', `${link}/items/${logo.id}/files?name=${encodeURIComponent('lógo "v2"/x.svg')}`, data), 201).item;
  assert.equal(item.state, 'sent'); assert.equal(item.files[0].size, data.length);
  const file = item.files[0].id;
  const got = await visitor('GET', `${link}/files/${file}`);
  assert.deepEqual(got.body, data);
  assert.equal(got.headers.get('content-type'), 'application/octet-stream');
  assert.match(got.headers.get('content-disposition'), /^attachment; filename="l_go _v2__x.svg"; filename\*=UTF-8''l%C3%B3go/);
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  ok(await visitor('POST', `${link}/items/${logo.id}/files?name=a.txt`, new Uint8Array(0)), 400);
  ok(await visitor('GET', `/api/files/${file}`), 401);
  assert.deepEqual((await owner('GET', `/api/files/${file}`)).body, data);

  // One client can't reach another's things
  const theirs = `/api/c/${old.token}`;
  ok(await visitor('GET', `${theirs}/files/${file}`), 404);
  ok(await visitor('DELETE', `${theirs}/files/${file}`), 404);
  ok(await visitor('PUT', `${theirs}/items/${opening.id}`, { value: 'x', version: 5 }), 404);
  ok(await visitor('POST', `${theirs}/items/${logo.id}/files?name=a.txt`, data), 404);

  // Reviewing
  const review = (i, d) => owner('PATCH', `/api/projects/${project.id}/items/${i.id}`, d);
  ok(await review(logo, { state: 'approved', version: 1 }), 409);
  ok(await review(logo, { state: 'changes', note: '', version: item.version }), 400);
  ok(await review(logo, { state: 'changes', note: 'Need vector', version: item.version }));
  assert.equal(ok(await visitor('GET', link)).items.find((i) => i.id === logo.id).note, 'Need vector');
  item = ok(await visitor('POST', `${link}/items/${logo.id}/files?name=logo.ai`, data), 201).item;
  assert.equal(item.state, 'sent');
  ok(await review(logo, { state: 'approved', version: item.version }));
  ok(await visitor('DELETE', `${link}/files/${file}`), 409);
  ok(await visitor('POST', `${link}/items/${logo.id}/files?name=b.ai`, data), 409);
  ok(await review(logo, { state: 'sent', version: item.version + 1 }));
  item = ok(await visitor('DELETE', `${link}/files/${file}`)).item; assert.equal(item.files.length, 1);
  item = ok(await visitor('DELETE', `${link}/files/${item.files[0].id}`)).item; assert.equal(item.state, 'open');

  // Extra items, totals on the home page, a new link, deleting
  ok(await owner('POST', `/api/projects/${project.id}/items`, { label: 'Parking map', help: '', kind: 'files' }), 201);
  const home = ok(await owner('GET', '/api/home')).projects.find((p) => p.id === project.id);
  assert.deepEqual([home.received, home.review, home.needed], [1, 1, checklist(['website']).filter((n) => n.required).length + 1]);
  const again = ok(await owner('POST', `/api/projects/${project.id}/link`, {})).project;
  ok(await visitor('GET', link), 404);
  const link2 = `/api/c/${again.token}`;
  item = ok(await visitor('POST', `${link2}/items/${logo.id}/files?name=z.ai`, data), 201).item;
  ok(await owner('DELETE', `/api/projects/${project.id}`));
  ok(await visitor('GET', link2), 404);
  ok(await owner('GET', `/api/files/${item.files[0].id}`), 404);

  // Pages
  const page = await visitor('GET', `/c/${old.token}`);
  assert.equal(page.status, 200); assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  ok(await visitor('GET', '/api/c/%E0%A4%A'), 404);

  // Guessing the key gets slowed down
  const tries = []; for (let i = 0; i < 14; i++) tries.push((await visitor('POST', '/api/login', { key: `guess${i}` })).status);
  assert(tries.includes(429), `tries: ${tries}`);
  assert(!s.log().includes('request failed'), s.log());
  console.log('api ok');
} catch (e) { console.error(e); console.error(s.log().slice(-3000)); process.exitCode = 1; } finally { s.stop(); }
