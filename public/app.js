// The studio's side: projects, quotes, reviewing what clients send, settings.
import { h, api, act, cell, copy, day, grow, problem, siteOf, toast, ApiError } from './dom.js';
import { CURRENCIES, fileSize, isIn, linePrice, money, toCents, totals } from './shared.js';

const app = document.getElementById('app');
let home;
let site = null; // 'quote', 'content', or null when one address does both
let dirty = false;
let here = location.hash;
const clientLink = (p) => `${site ? home.sites[p.status === 'accepted' ? 'content' : 'quote'] : location.origin}/c/${p.token}`;
const go = (hash) => {
  dirty = false;
  if (location.hash === hash) route();
  else location.hash = hash;
};
addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});
addEventListener('hashchange', () => {
  if (location.hash === here) return;
  if (dirty && !confirm('Leave without saving your changes?')) {
    history.replaceState(null, '', here || '#/');
    return;
  }
  dirty = false;
  route();
});

async function route() {
  here = location.hash;
  const [, page, id] = here.split('/');
  try {
    home = await api('GET', '/api/home');
    site = siteOf(home.sites);
    document.title = { quote: 'Quotes', content: 'Content' }[site] || 'Intake';
    // Writing quotes and settings happen on the quote site.
    if (site === 'content' && (page === 'settings' || page === 'new')) return location.replace(`${home.sites.quote}/#/${page}`);
    const first = !home.settings.name && site !== 'content';
    if (page === 'settings' || first) show(settings(first), 'settings');
    else if (page === 'new') show(editor(null), 'new');
    else if (page === 'p') {
      const found = await api('GET', `/api/projects/${encodeURIComponent(id)}`);
      showProject(found);
    } else show(projects(), 'projects');
    scrollTo(0, 0);
  } catch (e) {
    if (e.status === 401) return app.replaceChildren(login());
    if (!(e instanceof ApiError)) console.error(e);
    app.replaceChildren(h('main', { class: 'narrow stack' }, h('h1', {}, 'This page didn’t load'), h('p', {}, e instanceof ApiError ? e.message : 'Reload to try again.'), h('p', {}, h('a', { href: '#/' }, 'Back to projects'))));
  }
}

function show(view, page) {
  const link = (href, name, label) => h('a', { href, 'aria-current': page === name && 'page' }, label);
  const away = (name, label) => h('a', { href: home.sites[name] }, label);
  const nav = site === 'content'
    ? [away('quote', 'Quotes'), link('#/', 'projects', 'Content')]
    : site === 'quote'
      ? [link('#/', 'projects', 'Quotes'), away('content', 'Content'), link('#/settings', 'settings', 'Settings')]
      : [link('#/', 'projects', 'Projects'), link('#/settings', 'settings', 'Settings')];
  app.replaceChildren(h('header', { class: 'top' }, h('strong', {}, h('a', { href: '#/' }, 'Intake')), nav), view);
}
function showProject(found) {
  const accepted = found.project.status === 'accepted';
  // Once a quote is accepted, the project moves to the content site.
  if (site === (accepted ? 'quote' : 'content')) {
    dirty = false;
    return location.replace(`${home.sites[accepted ? 'content' : 'quote']}/#/p/${found.project.id}`);
  }
  show(accepted ? review(found) : editor(found.project), 'project');
}

function login() {
  const key = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const wrong = problem();
  const button = h('button', { class: 'btn main' }, 'Sign in');
  const form = h('form', { class: 'stack' }, h('div', { class: 'form' }, cell('Your key', key, { wide: true })), wrong, h('div', {}, button));
  form.addEventListener('submit', act(button, wrong, async () => {
    await api('POST', '/api/login', { key: key.value });
    await route();
  }));
  return h('main', { class: 'narrow stack' }, h('h1', {}, 'Sign in to Intake'), form);
}

/* ---------- Projects ---------- */

function stage(p) {
  if (p.status === 'draft') return 'Draft quote';
  if (p.status === 'sent') return p.seen_at ? `Quote opened ${day(p.seen_at)}` : 'Quote sent, not opened yet';
  const got = p.received === p.needed ? 'Everything is in' : `${p.received} of ${p.needed} in`;
  return p.review ? `${got}, ${p.review} to check` : got;
}
function projects() {
  const add = h('a', { class: 'btn main', href: '#/new' }, 'New quote');
  const content = site === 'content';
  const list = content ? home.projects.filter((p) => p.status === 'accepted') : home.projects;
  const heading = { quote: 'Quotes', content: 'Content' }[site] || 'Projects';
  if (content && !list.length) {
    return h('main', {}, h('div', { class: 'title' }, h('h1', {}, heading)),
      h('div', { class: 'sheet empty' }, h('h2', {}, 'Nothing to collect yet'),
        h('p', {}, 'A project appears here once its client accepts the quote.'), h('a', { class: 'btn main', href: home.sites.quote }, 'Go to quotes')));
  }
  if (!list.length) {
    return h('main', {}, h('div', { class: 'title' }, h('h1', {}, heading)),
      h('div', { class: 'sheet empty' }, h('h2', {}, 'Write your first quote'),
        h('p', {}, 'Pick the services, set the hours, and send one link. When the client accepts, the same link becomes a checklist of everything you need from them.'), add));
  }
  return h('main', {}, h('div', { class: 'title' }, h('h1', {}, heading), !content && add),
    h('ul', { class: 'projects' }, list.map((p) => h('li', {},
      h('a', { href: `#/p/${p.id}`, class: p.review ? 'yours' : '' }, h('strong', {}, p.client), h('span', {}, stage(p)), h('span', { class: 'num' }, money(p.total, p.currency)))))));
}

/* ---------- Quote editor ---------- */

const amount = (cents) => (cents / 100).toLocaleString('en', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false });
const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** A number box. Marks itself wrong, and calls back with null, when the text isn't a number. */
function numeric(value, onvalue, props = {}) {
  const input = h('input', { inputMode: 'decimal', autocomplete: 'off', value, ...props });
  input.addEventListener('input', () => {
    const parsed = input.value.trim() === '' ? 0 : toCents(input.value);
    input.setAttribute('aria-invalid', String(parsed === null));
    onvalue(parsed);
  });
  return input;
}

function editor(project) {
  const s = home.settings;
  const q = project ? structuredClone(project.quote) : {
    intro: '', terms: s.terms, currency: s.currency, taxName: s.taxName, taxRate: s.taxRate, deposit: s.deposit, rate: s.rate, lines: [],
    validUntil: isoDay(new Date(Date.now() + s.days * 86400e3)),
  };
  const sent = project?.status === 'sent';
  const touch = () => { dirty = true; sums(); };
  const field = (props) => h('input', { maxLength: 200, autocomplete: 'off', oninput: () => (dirty = true), ...props });
  const client = field({ value: project?.client || '', maxLength: 160 });
  const contact = field({ value: project?.contact || '', maxLength: 120 });
  const email = field({ value: project?.email || '', type: 'email' });

  const lines = h('div');
  const side = h('div', { class: 'stack' });
  const lineViews = [];
  const refresh = () => lineViews.forEach((v) => v());

  function drawLines() {
    lineViews.length = 0;
    lines.replaceChildren(...(q.lines.length ? q.lines.map(lineRow) : [h('p', { class: 'mute' }, 'No lines yet. Add a service below.')]));
  }
  function lineRow(l) {
    const name = h('input', { value: l.name, maxLength: 200, oninput: () => { l.name = name.value; dirty = true; } });
    const detail = grow(h('textarea', { value: l.detail, maxLength: 2000, rows: 1, oninput: () => { l.detail = detail.value; dirty = true; } }));
    const price = numeric(amount(l.price), (v) => { l.auto = false; l.price = v; hint(); touch(); }, { 'data-price': '' });
    const hrs = numeric(l.hours || '', (v) => { l.hours = v === null ? null : v / 100; if (l.hours !== null) l.auto = true; fill(); touch(); });
    const note = h('p', { class: 'hint' });
    const fill = () => {
      if (!l.auto) return;
      l.price = linePrice(l, q.rate || 0);
      price.value = amount(l.price);
      price.setAttribute('aria-invalid', 'false');
      hint();
    };
    const hint = () => (note.textContent = l.auto ? 'Hours × rate' : 'Set by hand');
    fill();
    hint();
    lineViews.push(fill);
    const cut = h('button', { type: 'button', 'aria-label': `Remove ${l.name || 'this line'}`, onclick: () => { q.lines.splice(q.lines.indexOf(l), 1); drawLines(); drawAdd(); touch(); } });
    cut.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>';
    const put = (kind, label, input, extra) => { const c = cell(label, input); c.classList.add(kind); if (extra) c.append(extra); return c; };
    return h('div', { class: 'form line', role: 'group', 'aria-label': l.name || 'New line' },
      put('name', 'Service', name), put('hrs', 'Hours', hrs), put('amt', `Price, ${q.currency}`, price, note), put('desc', 'What’s included', detail), h('div', { class: 'cut' }, cut));
  }

  const adders = h('div', { class: 'row' });
  function drawAdd() {
    const left = home.services.filter((x) => !q.lines.some((l) => l.service === x.id));
    const add = (line) => () => {
      q.lines.push(line);
      drawLines();
      drawAdd();
      touch();
      lines.lastElementChild.querySelector(line.name ? '.hrs input' : '.name input').focus();
    };
    adders.replaceChildren(
      ...left.map((x) => h('button', { class: 'btn', type: 'button', onclick: add({ service: x.id, name: x.name, detail: x.detail, hours: s.hours[x.id] || 0, auto: true, price: 0 }) }, `Add ${x.name.toLowerCase()}`)),
      h('button', { class: 'btn', type: 'button', onclick: add({ service: '', name: '', detail: '', hours: 0, auto: true, price: 0 }) }, 'Add something else'));
  }

  const figures = h('dl', { class: 'sums' });
  function sums() {
    const t = totals({ ...q, lines: q.lines.map((l) => ({ price: l.price || 0 })), taxRate: q.taxRate || 0, deposit: q.deposit || 0 });
    const m = (c) => money(c, q.currency);
    const hoursTotal = q.lines.reduce((n, l) => n + (l.hours || 0), 0);
    figures.replaceChildren(...[
      h('dt', {}, 'Subtotal'), h('dd', {}, m(t.subtotal)), h('dt', {}, `${q.taxName || 'Tax'} (${(q.taxRate || 0) / 100}%)`), h('dd', {}, m(t.tax)),
      h('dt', { class: 'big' }, 'Total'), h('dd', { class: 'big' }, m(t.total)),
      ...(q.deposit ? [h('dt', {}, 'Deposit'), h('dd', {}, m(t.deposit))] : []),
      ...(hoursTotal ? [h('dt', { class: 'mute' }, 'Hours'), h('dd', { class: 'mute' }, hoursTotal.toLocaleString('en', { maximumFractionDigits: 2 }))] : []),
    ]);
  }

  const wrong = problem();
  async function save() {
    if (app.querySelector('[aria-invalid="true"]')) {
      app.querySelector('[aria-invalid="true"]').focus();
      throw new ApiError(400, { error: 'Fix the highlighted number first.' });
    }
    const body = { client: client.value, contact: contact.value, email: email.value, quote: q, version: project?.version };
    const out = project ? await api('PUT', `/api/projects/${project.id}`, body) : await api('POST', '/api/projects', body);
    dirty = false;
    return out.project;
  }
  /** Moves to the saved project's own address without losing the page if a later step fails. */
  const opened = (p) => {
    here = `#/p/${p.id}`;
    history.replaceState(null, '', here);
    project = p;
  };

  const main = h('button', { class: 'btn main', type: 'button' }, sent ? 'Save changes' : 'Save and get client link');
  main.addEventListener('click', act(main, wrong, async () => {
    opened(await save());
    if (!sent) showProject(await api('POST', `/api/projects/${project.id}/send`, {}));
    else showProject(await api('GET', `/api/projects/${project.id}`));
    toast(sent ? 'Changes saved. The client’s link shows them now.' : 'Quote ready. Copy the link and send it to your client.');
    if (!sent) scrollTo(0, 0);
  }));
  const draft = h('button', { class: 'btn', type: 'button' }, 'Save draft');
  draft.addEventListener('click', act(draft, wrong, async () => {
    opened(await save());
    showProject(await api('GET', `/api/projects/${project.id}`));
    toast('Draft saved');
  }));

  const start = h('button', { class: 'btn', type: 'button' }, 'Start the checklist');
  const startWrong = problem();
  start.addEventListener('click', act(start, startWrong, async () => {
    if (dirty) throw new ApiError(0, { error: 'Save your changes first.' });
    if (!confirm('Start the checklist without the client accepting here? The quote can’t be changed after this.')) return;
    showProject(await api('POST', `/api/projects/${project.id}/start`, {}));
    scrollTo(0, 0);
  }));

  const intro = grow(h('textarea', { value: q.intro, maxLength: 5000, oninput: () => { q.intro = intro.value; dirty = true; } }));
  const terms = grow(h('textarea', { value: q.terms, maxLength: 10000, oninput: () => { q.terms = terms.value; dirty = true; } }));
  const until = h('input', { type: 'date', value: q.validUntil, oninput: () => { q.validUntil = until.value; dirty = true; } });
  const deposit = numeric(q.deposit || '', (v) => { q.deposit = v === null ? null : v / 100; touch(); });
  const rate = numeric(q.rate ? amount(q.rate) : '', (v) => { q.rate = v; refresh(); touch(); });

  drawLines();
  drawAdd();
  sums();
  side.append(figures, wrong, main, ...(sent ? [] : [draft]));
  return h('main', {},
    h('div', { class: 'title' }, h('h1', {}, project ? `Quote for ${project.client}` : 'New quote')),
    h('div', { class: 'split' },
      h('div', { class: 'stack wide' },
        sent && h('section', { class: 'sheet share' }, h('h2', {}, 'Client link'), shareLink(project),
          h('p', { class: 'mute' }, project.seen_at ? `Last opened ${day(project.seen_at)}.` : 'Not opened yet.')),
        h('section', { class: 'stack' }, h('h2', {}, 'Who it’s for'),
          h('div', { class: 'form' }, cell('Practice name', client, { wide: true }), cell('Contact', contact, { half: true }), cell('Their email', email, { half: true }))),
        h('section', { class: 'stack' }, h('h2', {}, 'What you’re quoting'), lines, adders,
          h('p', { class: 'hint' }, 'Clients see the name, description and price. They never see hours or your rate. For a discount, add something else and enter a minus price.')),
        h('section', { class: 'stack' }, h('h2', {}, 'Details'),
          h('div', { class: 'form' }, cell(`Hourly rate, ${q.currency}`, rate), cell('Valid until', until), cell('Deposit %', deposit), cell('Message to the client', intro, { wide: true }), cell('Terms', terms, { wide: true }))),
        project && h('section', { class: 'stack' },
          sent && h('div', { class: 'stack' }, h('h2', {}, 'Already agreed another way?'), h('p', {}, 'If they said yes by phone or email, start collecting content now.'), startWrong, h('div', {}, start)),
          h('div', {}, removeProject(project)))),
      h('aside', { class: 'sheet side' }, side)));
}

function shareLink(project, more = []) {
  const link = h('input', { value: clientLink(project), readOnly: true, 'aria-label': 'Client link', onfocus: (e) => e.target.select() });
  const button = h('button', { class: 'btn main', type: 'button', onclick: async () => { if (!(await copy(link.value, 'Link copied'))) link.focus(); } }, 'Copy link');
  return [link, h('div', { class: 'row' }, button, h('a', { class: 'btn', href: clientLink(project), target: '_blank', rel: 'noopener' }, 'See what they see'), more)];
}

function removeProject(project) {
  const wrong = problem();
  const button = h('button', { class: 'link bad', type: 'button' }, 'Delete this project');
  button.addEventListener('click', act(button, wrong, async () => {
    if (!confirm(`Delete ${project.client}, including everything they sent? This can’t be undone.`)) return;
    await api('DELETE', `/api/projects/${project.id}`);
    toast('Project deleted');
    go('#/');
  }));
  return [button, wrong];
}

/* ---------- Reviewing what the client sends ---------- */

const STATE = { open: 'Waiting for client', sent: 'Check this', none: 'Client doesn’t have this', changes: 'Asked for a change', approved: 'Approved' };

function reminder(project, items) {
  const left = items.filter((i) => (i.required && i.state === 'open') || i.state === 'changes');
  return [
    `Hi ${project.contact || 'there'},`, '',
    `We’re still waiting on ${left.length === 1 ? 'one thing' : 'a few things'} for ${project.client}:`, '',
    ...left.map((i) => `- ${i.label}${i.state === 'changes' ? ` (${i.note})` : ''}`), '',
    `You can send everything here: ${clientLink(project)}`, '', 'Thanks,', project.quote.from.name,
  ].join('\n');
}

function review({ project, items }) {
  const needed = items.filter((i) => i.required);
  const got = needed.filter(isIn).length;
  const waiting = items.some((i) => (i.required && i.state === 'open') || i.state === 'changes');
  const bar = h('i');
  bar.style.width = `${needed.length ? (got / needed.length) * 100 : 100}%`;
  const q = project.quote;
  const t = totals(q);
  const m = (c) => money(c, q.currency);

  const linkWrong = problem();
  const swap = h('button', { class: 'link', type: 'button' }, 'Make a new link');
  swap.addEventListener('click', act(swap, linkWrong, async () => {
    if (!confirm('Make a new link? The old one stops working straight away.')) return;
    showProject(await api('POST', `/api/projects/${project.id}/link`, {}));
    toast('New link ready. Send it to your client.');
  }));

  const sections = [...new Set(items.map((i) => i.section))];
  return h('main', { class: 'stack wide' },
    h('header', { class: 'stack' }, h('h1', {}, project.client),
      h('p', {}, project.accepted_by ? `${project.accepted_by} accepted the ${m(t.total)} quote on ${day(project.accepted_at)}.` : `Started ${day(project.accepted_at)} from a ${m(t.total)} quote.`),
      items.length > 0 && h('div', { class: 'progress', 'aria-hidden': 'true' }, bar),
      h('p', {}, items.length ? `${got} of ${needed.length} in.` : 'Nothing on the checklist yet. Add what you need below.')),
    h('section', { class: 'sheet share' }, h('h2', {}, 'Client link'),
      shareLink(project, [waiting && h('button', { class: 'btn', type: 'button', onclick: () => copy(reminder(project, items), 'Reminder copied. Paste it into an email.') }, 'Copy a reminder'), swap]), linkWrong),
    sections.map((s) => h('section', { class: 'stack' }, h('h2', {}, s), h('div', { class: 'list' }, items.filter((i) => i.section === s).map((i) => reviewCard(project, i))))),
    addItem(project),
    h('details', {}, h('summary', {}, 'Quote details'), h('div', { class: 'sheet share' },
      h('ul', { class: 'items' }, q.lines.map((l) => h('li', {}, h('h3', {}, l.name), h('span', { class: 'num' }, m(l.price)), h('p', { class: 'mute' }, l.hours ? `${l.hours} hours` : 'Fixed price')))),
      h('dl', { class: 'sums' }, h('dt', {}, q.taxName), h('dd', {}, m(t.tax)), h('dt', { class: 'big' }, 'Total'), h('dd', { class: 'big' }, m(t.total)), q.deposit > 0 && [h('dt', {}, 'Deposit'), h('dd', {}, m(t.deposit))]))),
    h('div', {}, removeProject(project)));
}

function reviewCard(project, item) {
  const wrong = problem();
  const path = `/api/projects/${project.id}/items/${item.id}`;
  const { state } = item;
  const colour = { sent: ' yours', none: ' yours', changes: ' changes', approved: ' approved' }[state] || '';
  async function refresh(work, message) {
    const y = scrollY;
    try {
      showProject(await work());
      if (message) toast(message);
    } catch (e) {
      if (e.status !== 409) throw e;
      showProject(await api('GET', `/api/projects/${project.id}`));
      toast(e.message);
    }
    scrollTo(0, y);
    document.getElementById(`item-${item.id}`)?.focus({ preventScroll: true });
  }
  const button = (label, cls, work) => {
    const b = h('button', { class: cls, type: 'button' }, label);
    b.addEventListener('click', act(b, wrong, () => work(b)));
    return b;
  };
  const set = (body, message) => refresh(() => api('PATCH', path, { ...body, version: item.version }), message);

  const note = h('textarea', { 'aria-label': 'What needs to change?', placeholder: 'What needs to change?', maxLength: 2000 });
  const ask = h('div', { class: 'stack', hidden: true }, note, h('div', { class: 'row' },
    button('Ask for this change', 'btn main', async () => {
      if (!note.value.trim()) { note.focus(); throw new ApiError(0, { error: 'Say what needs to change first.' }); }
      await set({ state: 'changes', note: note.value }, 'The client will see this on their list');
    }),
    h('button', { class: 'link', type: 'button', onclick: () => { ask.hidden = true; actions.hidden = false; } }, 'Cancel')));
  const canReview = state === 'sent' || state === 'none';
  const remove = () => button('Remove from list', 'link', async () => {
    if (confirm(`Remove “${item.label}” from the checklist?`)) await refresh(() => api('DELETE', path));
  });
  const actions = h('div', { class: 'row', hidden: state === 'open' || (state === 'changes' && !item.value) },
    canReview && [button('Approve', 'btn main', () => set({ state: 'approved' }, `${item.label} approved`)),
      h('button', { class: 'btn', type: 'button', onclick: () => { ask.hidden = false; actions.hidden = true; note.focus(); } }, 'Ask for a change')],
    state === 'approved' && button('Unlock', 'link', () => set({ state: 'sent' }, 'The client can change this again')),
    item.value && h('button', { class: 'link', type: 'button', onclick: () => copy(item.value, 'Text copied') }, 'Copy text'),
    state === 'none' && remove());
  return h('article', { class: `item${colour}`, id: `item-${item.id}`, tabIndex: -1 },
    h('div', { class: 'head' }, h('h3', {}, item.label),
      h('div', { class: 'row' }, h('p', { class: 'state' }, state === 'open' && !item.required ? 'Optional' : STATE[state]), state === 'open' && remove())),
    state === 'changes' && h('p', { class: 'note pre' }, item.note),
    item.value && h('p', { class: 'answer pre' }, item.value),
    item.files.length > 0 && h('ul', { class: 'files' }, item.files.map((f) => h('li', {}, h('a', { href: `/api/files/${f.id}`, download: f.name }, f.name), h('span', {}, fileSize(f.size))))),
    wrong, actions, ask);
}

function addItem(project) {
  const label = h('input', { maxLength: 200, autocomplete: 'off' });
  const help = h('input', { maxLength: 1000, autocomplete: 'off' });
  const kind = h('select', {}, h('option', { value: 'text' }, 'Text'), h('option', { value: 'files' }, 'Files'));
  const must = h('select', {}, h('option', { value: 'yes' }, 'Yes'), h('option', { value: 'no' }, 'No, optional'));
  const wrong = problem();
  const button = h('button', { class: 'btn main' }, 'Add to checklist');
  const form = h('form', { class: 'stack', noValidate: true },
    h('div', { class: 'form' }, cell('What you need', label, { wide: true }), cell('A note to help them', help, { wide: true }), cell('They’ll send', kind, { half: true }), cell('Required', must, { half: true })), wrong, h('div', {}, button));
  form.addEventListener('submit', act(button, wrong, async () => {
    const y = scrollY;
    showProject(await api('POST', `/api/projects/${project.id}/items`, { label: label.value, help: help.value, kind: kind.value, required: must.value === 'yes' }));
    toast('Added to the client’s list');
    scrollTo(0, y);
  }));
  return h('details', {}, h('summary', {}, 'Ask for something else'), form);
}

/* ---------- Settings ---------- */

function settings(first) {
  const s = structuredClone(home.settings);
  const mark = () => (dirty = true);
  const plain = (key, props) => {
    const input = h('input', { value: s[key], maxLength: 200, ...props, oninput: () => { s[key] = input.value; mark(); } });
    return input;
  };
  const rate = numeric(s.rate ? amount(s.rate) : '', (v) => { s.rate = v; mark(); });
  const tax = numeric(s.taxRate / 100, (v) => { s.taxRate = v; mark(); });
  const deposit = numeric(s.deposit || '', (v) => { s.deposit = v === null ? null : v / 100; mark(); });
  const days = numeric(s.days, (v) => { s.days = v === null ? null : v / 100; mark(); });
  const currency = h('select', { onchange: () => { s.currency = currency.value; mark(); } }, CURRENCIES.map((c) => h('option', { value: c, selected: c === s.currency }, c)));
  const terms = grow(h('textarea', { value: s.terms, maxLength: 10000, oninput: () => { s.terms = terms.value; mark(); } }));
  const wrong = problem();
  const button = h('button', { class: 'btn main' }, 'Save settings');
  const form = h('form', { class: 'stack wide', noValidate: true },
    h('section', { class: 'stack' }, h('h2', {}, 'Your business'),
      h('div', { class: 'form' }, cell('Name on quotes', plain('name', { maxLength: 120, autocomplete: 'organization' }), { half: true }), cell('Email for questions', plain('email', { type: 'email', autocomplete: 'email' }), { half: true }))),
    h('section', { class: 'stack' }, h('h2', {}, 'Pricing'),
      h('div', { class: 'form' }, cell('Hourly rate', rate), cell('Currency', currency), cell('Quotes valid for (days)', days), cell('Tax name', plain('taxName', { maxLength: 20 })), cell('Tax %', tax), cell('Deposit %', deposit))),
    h('section', { class: 'stack' }, h('h2', {}, 'Usual hours'), h('p', {}, 'Filled in when you add the service to a quote. You can change them each time.'),
      h('div', { class: 'form' }, home.services.map((x) => cell(x.name, numeric(s.hours[x.id] || '', (v) => { s.hours[x.id] = v === null ? null : v / 100; mark(); }), { half: true })))),
    h('section', { class: 'stack' }, h('h2', {}, 'Standard terms'), h('div', { class: 'form' }, cell('Added to every new quote', terms, { wide: true }))),
    wrong, h('div', {}, button));
  form.addEventListener('submit', act(button, wrong, async () => {
    const bad = form.querySelector('[aria-invalid="true"]');
    if (bad) { bad.focus(); throw new ApiError(400, { error: 'Fix the highlighted number first.' }); }
    await api('PUT', '/api/settings', s);
    toast('Settings saved');
    dirty = false;
    if (first) go('#/');
    else home.settings = s;
  }));
  const out = h('button', { class: 'link', type: 'button' }, 'Sign out');
  const outWrong = problem();
  out.addEventListener('click', act(out, outWrong, async () => { await api('POST', '/api/logout', {}); go('#/'); }));
  return h('main', { class: 'stack wide' }, h('header', { class: 'stack' }, h('h1', {}, first ? 'Set up your quotes' : 'Settings'), first && h('p', {}, 'Only your business name is needed to start. Everything here can be changed later.')), form, h('div', {}, out, outWrong));
}

route();
