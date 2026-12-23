// What the client sees at their private link: the quote, then the checklist.
import { h, api, act, day, grow, problem, siteOf, toast, ApiError } from './dom.js';
import { MAX_FILE, fileSize, isIn, money, totals } from './shared.js';

const app = document.getElementById('app');
const token = location.pathname.split('/')[2] || '';
const base = `/api/c/${encodeURIComponent(token)}`;
let data;
const unsaved = new Set();
addEventListener('beforeunload', (e) => {
  if (unsaved.size) e.preventDefault();
});

function render() {
  // Quotes are read on one site and content is sent on the other.
  const want = data.status === 'accepted' ? 'content' : 'quote';
  const site = siteOf(data.sites);
  if (site && site !== want) return location.replace(`${data.sites[want]}/c/${token}`);
  const from = data.quote?.from || data.from;
  document.title = from?.name ? `${data.client || 'Your project'} and ${from.name}` : 'Your project';
  if (data.status === 'draft') {
    app.replaceChildren(h('main', { class: 'narrow stack' }, h('h1', {}, 'Your quote isn’t ready yet'),
      h('p', {}, from?.name ? `${from.name} is still working on it. This link will show it once it’s ready.` : 'This link will show it once it’s ready.')));
  } else if (data.status === 'sent') {
    app.replaceChildren(h('main', { class: 'narrow stack wide' }, quoteSheet(true), questions()));
  } else {
    app.replaceChildren(checklist());
  }
}

function questions() {
  const { from } = data.quote;
  return from.email && h('p', { class: 'noprint' }, 'Questions? Email ', h('a', { href: `mailto:${from.email}` }, from.email), '.');
}

/* ---------- Quote ---------- */

function quoteSheet(open) {
  const q = data.quote;
  const m = (cents) => money(cents, q.currency);
  const t = totals(q);
  const sub = open ? 'h2' : 'h3';
  const box = (label, value, more = '') => h('div', { class: `cell half ${more}` }, h('dt', {}, label), h('dd', {}, value));
  return h('article', { class: 'pad' },
    h('header', { class: 'stack' }, h(open ? 'h1' : 'h2', {}, `Quote for ${data.client}`), q.intro && h('p', { class: 'pre' }, q.intro)),
    h('dl', { class: 'form' },
      box('Prepared by', q.from.name), box('Prepared for', data.contact || data.client),
      open ? q.validUntil && h('div', { class: 'cell wide' }, h('dt', {}, 'Valid until'), h('dd', {}, day(q.validUntil)))
        : h('div', { class: 'cell wide' }, h('dt', {}, 'Accepted'), h('dd', {}, data.acceptedBy ? `${day(data.acceptedAt)} by ${data.acceptedBy}` : day(data.acceptedAt)))),
    h('section', {},
      h('ul', { class: 'items' }, q.lines.map((l) => h('li', {}, h(sub, {}, l.name), h('span', { class: 'num' }, m(l.price)), l.detail && h('p', { class: 'mute pre' }, l.detail)))),
      h('dl', { class: 'sums' },
        t.tax !== 0 && [h('dt', {}, 'Subtotal'), h('dd', {}, m(t.subtotal)), h('dt', {}, `${q.taxName} (${q.taxRate / 100}%)`), h('dd', {}, m(t.tax))],
        h('dt', { class: 'big' }, 'Total'), h('dd', { class: 'big' }, m(t.total)),
        q.deposit > 0 && [h('dt', {}, `Deposit to start (${q.deposit}%)`), h('dd', {}, m(t.deposit))])),
    q.terms && h('section', { class: 'stack' }, h(sub, {}, 'Terms'), h('p', { class: 'pre' }, q.terms)),
    open && acceptBox());
}

function acceptBox() {
  if (data.expired) {
    return h('section', { class: 'stack' }, h('h2', {}, 'This quote has expired'), h('p', {}, `It was valid until ${day(data.quote.validUntil)}. Ask ${data.quote.from.name} for an updated one.`));
  }
  const name = h('input', { id: 'name', autocomplete: 'name', maxLength: 120, required: true });
  const wrong = problem();
  const button = h('button', { class: 'btn main' }, 'Accept quote');
  const form = h('form', { class: 'stack sign', noValidate: true },
    h('div', {}, h('label', { for: 'name' }, 'Type your full name to accept'), name),
    h('p', { class: 'hint' }, `${data.quote.terms ? 'You’re agreeing to the price and terms above. ' : 'You’re agreeing to the price above. '}We’ll record your name and today’s date.`),
    wrong,
    h('div', { class: 'row' }, button, h('button', { class: 'link', type: 'button', onclick: () => print() }, 'Print or save as PDF')));
  form.addEventListener('submit', act(button, wrong, async () => {
    if (!name.value.trim()) {
      wrong.textContent = 'Type your full name first.';
      return name.focus();
    }
    try {
      data = await api('POST', `${base}/accept`, { name: name.value, version: data.version });
      render();
      scrollTo(0, 0);
    } catch (e) {
      if (!e.data?.latest) throw e;
      const typed = name.value;
      data = e.data.latest;
      render();
      const input = document.getElementById('name');
      if (input) input.value = typed;
      scrollTo(0, 0);
      toast(e.message);
    }
  }));
  return h('section', { class: 'noprint' }, form);
}

/* ---------- Checklist ---------- */

function checklist() {
  const { from } = data.quote;
  const bar = h('i');
  const status = h('p', { role: 'status' });
  const update = () => {
    const needed = data.items.filter((i) => i.required);
    const done = needed.filter(isIn).length;
    bar.style.width = `${needed.length ? (done / needed.length) * 100 : 100}%`;
    const fix = data.items.filter((i) => i.state === 'changes').length;
    status.textContent = !data.items.length ? `There’s nothing to send yet. ${from.name} will add what they need here.`
      : done === needed.length ? `That’s everything we need. ${from.name} will check it and ask here if anything needs to change.`
      : `${done} of ${needed.length} sent.${fix ? ` ${fix} ${fix === 1 ? 'needs' : 'need'} a change.` : ''}`;
  };
  update();
  const sections = [...new Set(data.items.map((i) => i.section))];
  return h('main', { class: 'narrow stack wide' },
    h('header', { class: 'stack' },
      h('h1', {}, `What we need from ${data.client}`),
      h('p', {}, 'Send things in any order and come back whenever you like. Anyone at the practice with this link can help.'),
      h('p', {}, h('strong', {}, 'Please don’t send patient information or passwords.')),
      data.items.length > 0 && h('div', { class: 'progress', 'aria-hidden': 'true' }, bar), status),
    sections.map((s) => h('section', { class: 'stack' }, h('h2', {}, s),
      h('div', { class: 'list' }, data.items.filter((i) => i.section === s).map((i) => itemCard(i, update))))),
    h('details', {}, h('summary', {}, 'Your accepted quote'), h('div', {}, quoteSheet(false))),
    questions());
}

const LABEL = { open: 'Waiting for you', sent: 'Sent', none: 'You don’t have this', changes: 'Needs a change', approved: 'Approved' };

function itemCard(item, changed) {
  const card = h('article', { class: 'item', tabIndex: -1 });
  const draftKey = `intake:${item.id}`;
  let typed = null; // text in the box that isn't saved yet
  let from = item.value; // the saved text it started from
  let uploading = false;
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey));
    if (draft && draft.typed !== item.value && item.state !== 'approved') ({ typed, from } = draft);
  } catch {}

  const remember = (value) => {
    typed = value === item.value ? null : value;
    typed === null ? unsaved.delete(item.id) : unsaved.add(item.id);
    try { typed === null ? localStorage.removeItem(draftKey) : localStorage.setItem(draftKey, JSON.stringify({ typed, from })); } catch {}
  };
  const take = (next) => {
    Object.assign(item, next, { note: next.state === 'changes' ? next.note || item.note : '' });
    if (typed === null) from = item.value;
    changed();
  };

  async function save(value) {
    const send = () => api('PUT', `${base}/items/${item.id}`, { value, version: item.version });
    const check = () => {
      if (item.value === from || item.value === value) return;
      from = item.value;
      throw new ApiError(409, { error: `Someone else saved a different answer since you started: “${item.value || 'nothing'}”. Press Save again to replace it with yours.` });
    };
    check();
    let out;
    try {
      out = await send();
    } catch (e) {
      if (!e.data?.item) throw e;
      Object.assign(item, e.data.item);
      check();
      out = await send(); // only a file or the status changed, so nobody's text is lost
    }
    typed = null;
    take(out.item);
    remember(item.value);
  }

  async function upload(files, drop, wrong) {
    const list = [...files];
    if (!list.length || uploading) return;
    uploading = true;
    drop.classList.add('busy');
    const label = drop.querySelector('strong');
    const failed = [];
    for (const [n, file] of list.entries()) {
      label.textContent = list.length > 1 ? `Sending ${n + 1} of ${list.length}…` : `Sending ${file.name}…`;
      try {
        if (file.size > MAX_FILE) throw new ApiError(413, { error: `${file.name} is over 95 MB. Paste a link to it instead.` });
        if (!file.size) throw new ApiError(400, { error: `${file.name} is empty.` });
        let r;
        try {
          r = await fetch(`${base}/items/${item.id}/files?name=${encodeURIComponent(file.name.slice(-200))}`, { method: 'POST', body: file });
        } catch {
          throw new ApiError(0, { error: `${file.name} didn’t send. Check your connection and try again.` });
        }
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new ApiError(r.status, { error: out.error || `${file.name} didn’t send. Try again.` });
        take(out.item);
      } catch (e) {
        failed.push(e.message);
      }
    }
    uploading = false;
    redraw();
    if (failed.length) card.querySelector('.problem').textContent = failed.join(' ');
    else toast(list.length > 1 ? `${list.length} files sent` : `${list[0].name} sent`);
  }

  /** After someone acts, keeps their place on the card for keyboards and screen readers. */
  const redraw = () => {
    draw();
    card.focus({ preventScroll: true });
  };

  function draw() {
    const { state } = item;
    const locked = state === 'approved';
    const turn = state === 'open' && item.required ? ' yours' : state === 'changes' ? ' changes' : locked ? ' approved' : '';
    card.className = `item${turn}`;
    const wrong = problem();
    const parts = [
      h('div', { class: 'head' }, h('h3', {}, item.label),
        h('p', { class: 'state' }, state === 'open' && !item.required ? 'Optional' : LABEL[state])),
      item.note && h('p', { class: 'note pre' }, item.note),
      !locked && item.help && h('p', { class: 'hint' }, item.help),
    ];
    const files = item.files.length > 0 && h('ul', { class: 'files' }, item.files.map((f) => {
      const cut = h('button', { class: 'link', type: 'button', 'aria-label': `Remove ${f.name}` }, 'Remove');
      cut.addEventListener('click', act(cut, wrong, async () => {
        take((await api('DELETE', `${base}/files/${f.id}`)).item);
        redraw();
      }));
      return h('li', {}, h('a', { href: `${base}/files/${f.id}`, download: f.name }, f.name), h('span', {}, fileSize(f.size)), !locked && cut);
    }));

    if (locked) {
      parts.push(item.value && h('p', { class: 'answer pre' }, item.value), files, wrong);
      return card.replaceChildren(...parts.filter(Boolean));
    }

    const primary = item.kind === 'files';
    const pick = h('input', { type: 'file', multiple: true, 'aria-label': `Add files for ${item.label}` });
    const drop = h('label', { class: `drop${primary ? '' : ' slim'}` }, pick, h('strong', {}, item.files.length ? 'Add more files' : primary ? 'Choose files or drop them here' : 'Attach files instead'));
    pick.addEventListener('change', () => upload(pick.files, drop, wrong));
    for (const on of ['dragover', 'dragenter']) drop.addEventListener(on, (e) => { e.preventDefault(); drop.classList.add('over'); });
    for (const off of ['dragleave', 'drop']) drop.addEventListener(off, () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); upload(e.dataTransfer.files, drop, wrong); });

    const area = grow(h('textarea', { value: typed ?? item.value, maxLength: 20000, 'aria-label': primary ? `Link or note for ${item.label}` : item.label }));
    const button = h('button', { class: 'btn main', type: 'button', hidden: typed === null }, 'Save');
    const hint = h('span', { class: 'hint', hidden: typed === null }, 'Not saved yet');
    area.addEventListener('input', () => {
      remember(area.value);
      button.hidden = hint.hidden = typed === null;
    });
    button.addEventListener('click', act(button, wrong, async () => {
      await save(area.value.trim());
      redraw();
      toast(`${item.label} saved`);
    }));
    const saveRow = h('div', { class: 'row' }, button, hint);
    const text = primary
      ? h('details', { open: Boolean(typed ?? item.value) }, h('summary', {}, 'Add a link or note'), h('div', { class: 'stack' }, area, saveRow))
      : [area, saveRow];
    if (primary) text.addEventListener('toggle', () => area.dispatchEvent(new Event('input')));

    const none = (state === 'open' || state === 'none') && h('button', { class: 'link', type: 'button' }, state === 'none' ? 'We do have this' : 'We don’t have this');
    none && none.addEventListener('click', act(none, wrong, async () => {
      if (typed) throw new ApiError(0, { error: 'Save or clear what you typed first.' });
      take((await api('PUT', `${base}/items/${item.id}`, { none: state !== 'none', version: item.version })).item);
      redraw();
    }));

    if (state === 'none') parts.push(none, wrong);
    else if (primary) parts.push(files, drop, text, none, wrong);
    else parts.push(text, files, h('div', { class: 'row' }, drop, none), wrong);
    card.replaceChildren(...parts.flat().filter(Boolean));
  }
  if (typed !== null) unsaved.add(item.id);
  draw();
  return card;
}

// Last, so everything above is ready before the page is drawn.
try {
  data = await api('GET', base);
  render();
} catch (e) {
  if (!(e instanceof ApiError)) console.error(e);
  app.replaceChildren(h('main', { class: 'narrow stack' }, h('h1', {}, e.status === 404 ? 'This link doesn’t work' : 'This page didn’t load'), h('p', {}, e.status === 404 ? 'Ask whoever sent it to you for a new one.' : e instanceof ApiError ? e.message : 'Reload to try again.')));
}
