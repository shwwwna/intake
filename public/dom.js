/** Builds an element. Text is always set as text, so nothing a client types can turn into markup. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class' || k.includes('-') || k === 'for' || k === 'role') el.setAttribute(k, v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

/** Which of the two addresses this page is on. Null when running somewhere else, where one site does both jobs. */
export const siteOf = (sites) => (sites?.quote === location.origin ? 'quote' : sites?.content === location.origin ? 'content' : null);

export class ApiError extends Error {
  constructor(status, data) {
    super(data.error || 'That didn’t work. Try again.');
    this.status = status;
    this.data = data;
  }
}
export async function api(method, path, data) {
  let r;
  try {
    r = await fetch(path, { method, body: data === undefined ? undefined : JSON.stringify(data) });
  } catch {
    throw new ApiError(0, { error: 'You’re offline, or the connection dropped. Try again.' });
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, out);
  return out;
}

let timer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('show'), 4500);
}

/** Runs a button's action once at a time and shows any problem next to it. */
export function act(button, problem, work) {
  return async (event) => {
    event?.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    problem.textContent = '';
    try {
      await work();
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      problem.textContent = e instanceof ApiError ? e.message : 'Something went wrong. Reload the page and try again.';
    } finally {
      button.disabled = false;
    }
  };
}

export async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
    return true;
  } catch {
    toast('Your browser blocked copying. Select the text and copy it instead.');
    return false;
  }
}

let ids = 0;
/** One cell of the form: a label above its input. */
export function cell(label, input, { hint, wide, half } = {}) {
  input.id ||= `f${++ids}`;
  const note = hint && h('p', { class: 'hint', id: `${input.id}-h` }, hint);
  if (note) input.setAttribute('aria-describedby', note.id);
  return h('div', { class: `cell${wide ? ' wide' : ''}${half ? ' half' : ''}` }, h('label', { for: input.id }, label), input, note);
}
export const problem = () => h('p', { class: 'problem', role: 'alert' });

/** Lets a text box grow with what's in it. */
export function grow(area) {
  const fit = () => {
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + 3}px`;
  };
  area.addEventListener('input', fit);
  let width = 0;
  new ResizeObserver(() => {
    if (area.clientWidth === width) return;
    width = area.clientWidth;
    requestAnimationFrame(fit);
  }).observe(area);
  return area;
}

export const day = (value) =>
  new Date(typeof value === 'string' ? `${value}T12:00` : value).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
