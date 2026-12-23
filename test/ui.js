// Plays both sides in a real browser: the studio writes a quote, the client accepts and sends things, the studio reviews.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { start, KEY } from './server.js';
const { chromium } = createRequire(import.meta.url)('playwright');

// localhost and 127.0.0.1 are different origins to a browser, so they stand in for the two sites.
const QUOTE = 'http://localhost:8792';
const CONTENT = 'http://127.0.0.1:8792';
const s = await start(8792, { QUOTE_ORIGIN: QUOTE, CONTENT_ORIGIN: CONTENT });
const out = process.env.SHOTS;
const browser = await chromium.launch();
const errors = [];
const pages = [];
const problems = [];
async function person(viewport, dark) {
  const c = await browser.newContext({ viewport, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: out ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await c.newPage();
  p.setDefaultTimeout(6000);
  pages.push(p);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && !/status of (401|404|409|400)/.test(m.text()) && errors.push(m.text()));
  p.on('dialog', (d) => d.accept());
  return p;
}
const shot = async (p, name) => {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over <= 0, `${name} is ${over}px too wide`);
  const cut = await p.evaluate(async () => { await new Promise((r) => setTimeout(r, 60)); return [...document.querySelectorAll('textarea')].filter((t) => t.offsetParent && t.scrollHeight > t.clientHeight + 3).length; });
  assert.equal(cut, 0, `${name} cuts off text`);
  if (out) { await p.waitForTimeout(450); await p.screenshot({ path: `${out}/${name}.png`, fullPage: true }); }
};
const everyWidth = async (p, name) => {
  const was = p.viewportSize();
  for (const width of [320, 390, 700, 900, 1280]) { await p.setViewportSize({ width, height: 800 }); await shot(p, `${name}-${width}`); }
  await p.setViewportSize(was);
};
const audit = async (p, name) => {
  if (!process.env.AXE) return;
  await p.waitForTimeout(400);
  await p.evaluate(await readFile(process.env.AXE, 'utf8'));
  const { violations } = await p.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
  for (const v of violations) problems.push(`${name}: ${v.id} (${v.nodes.length}) ${v.nodes[0].html.slice(0, 140)} ${v.nodes[0].failureSummary.split('\n')[1] || ''}`);
};
const says = (p, text) => p.getByText(text, { exact: false }).first().waitFor({ timeout: 5000 });

try {
  const me = await person({ width: 1280, height: 900 });
  await me.goto(s.url);
  await me.getByLabel('Your key').fill('nope'); await me.keyboard.press('Enter');
  await says(me, 'That key isn’t right.');
  await me.getByLabel('Your key').fill(KEY); await me.keyboard.press('Enter');

  // First visit goes to setup
  await says(me, 'Set up your quotes');
  await me.getByLabel('Name on quotes').fill('Example Studio');
  await me.getByLabel('Email for questions').fill('hello@example.com');
  await me.getByLabel('Hourly rate').fill('1x'); await me.getByRole('button', { name: 'Save settings' }).click();
  await says(me, 'Fix the highlighted number first.');
  await me.getByLabel('Hourly rate').fill('120'); await me.getByLabel('Deposit %').fill('50');
  await me.getByLabel('Website').fill('40');
  await me.getByLabel('Added to every new quote').fill('Two rounds of changes are included.\nThe deposit is due before work starts.');
  await everyWidth(me, 'settings'); await audit(me, 'settings');
  await me.getByRole('button', { name: 'Save settings' }).click();
  await says(me, 'Write your first quote'); await shot(me, 'empty');

  // Writing a quote
  await me.getByRole('link', { name: 'New quote' }).click();
  await me.getByLabel('Practice name').fill('Harbour Street Family Practice');
  await me.getByLabel('Contact').fill('Priya'); await me.getByLabel('Their email').fill('priya@example.com');
  await me.getByRole('button', { name: 'Add website' }).click();
  await me.getByRole('button', { name: 'Add brand identity' }).click();
  await me.getByLabel('Hours', { exact: true }).nth(1).fill('22.5');
  await me.getByRole('button', { name: 'Add something else' }).click();
  await me.getByLabel('Service', { exact: true }).nth(2).fill('Returning client discount');
  await me.getByLabel('Price, AUD').nth(2).fill('-500');
  // 40 × 120 + 22.5 × 120 − 500 = 7,000; GST 700; total 7,700; deposit 3,850
  const figures = () => me.locator('.side .sums').innerText();
  assert.match((await figures()).replace(/\s+/g, ' '), /Subtotal \$7,000\.00 GST \(10%\) \$700\.00 Total \$7,700\.00 Deposit \$3,850\.00 Hours 62\.5/);
  await me.getByLabel('Hourly rate, AUD').fill('100');
  assert.match(await figures(), /\$6,325\.00/); // (4000 + 2250 − 500) × 1.1
  await me.getByLabel('Hourly rate, AUD').fill('120');
  await me.getByLabel('Message to the client').fill('Thanks for the call on Tuesday. Here’s the plan for the new website and brand.');
  await everyWidth(me, 'editor'); await audit(me, 'editor');
  await me.getByRole('button', { name: 'Save and get client link' }).click();
  await says(me, 'Quote ready');
  await me.getByRole('button', { name: 'Copy link' }).click();
  const link = await me.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /\/c\/[\w-]{32}$/); assert(link.startsWith(QUOTE), link); await shot(me, 'sent');
  const contentLink = link.replace(QUOTE, CONTENT);

  // The client reads and accepts it
  const them = await person({ width: 390, height: 844 });
  await them.goto(contentLink); await says(them, 'Quote for Harbour Street Family Practice');
  assert.equal(new URL(them.url()).origin, QUOTE, 'a quote not yet accepted is shown on the quote site');
  const seen = await them.innerText('body');
  assert(seen.includes('$7,700.00') && seen.includes('-$500.00')); assert(!/22\.5|120\.00|hours/i.test(seen));
  await everyWidth(them, 'quote'); await audit(them, 'quote');
  if (out) await them.pdf({ path: `${out}/quote.pdf`, format: 'A4' });
  await them.getByRole('button', { name: 'Accept quote' }).click(); await says(them, 'Type your full name first.');
  // The studio changes the price while the quote is open
  await me.reload(); await me.getByLabel('Price, AUD').nth(2).fill('-600'); await me.getByRole('button', { name: 'Save changes' }).click(); await says(me, 'Changes saved');
  await them.getByLabel('Type your full name').fill('Priya Raman'); await them.keyboard.press('Enter');
  await says(them, 'The quote was updated'); await says(them, '$7,590.00');
  assert.equal(await them.getByLabel('Type your full name').inputValue(), 'Priya Raman');
  await them.getByRole('button', { name: 'Accept quote' }).click();
  await says(them, 'What we need from Harbour Street Family Practice');
  assert.equal(them.url(), contentLink, 'accepting moves the client to the content site');

  // Sending things
  const card = (p, label) => p.locator('.item', { has: p.getByRole('heading', { name: label, exact: true }) });
  const nasty = '<img src=x onerror="window.hacked=1">Mon to Fri, 8 am to 6 pm';
  await card(them, 'Opening hours').getByRole('textbox').fill(nasty);
  await card(them, 'Opening hours').getByRole('button', { name: 'Save' }).click(); await says(them, 'Opening hours saved');
  await card(them, 'Logo files').locator('input[type=file]').setInputFiles([
    { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') }, { name: 'logo old.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1_400_000, 1) }]);
  await says(them, '2 files sent');
  await card(them, 'Online booking link').getByRole('button', { name: 'We don’t have this' }).click();
  await card(them, 'Online booking link').getByText('You don’t have this').waitFor();
  assert(await card(them, 'Online booking link').evaluate((e) => e === document.activeElement), 'keeps their place');
  await says(them, '3 of ');
  // Unsaved text survives a reload, and doesn't replace a colleague's answer without asking
  await card(them, 'Fees and billing').getByRole('textbox').fill('My version');
  const colleague = await person({ width: 900, height: 800 });
  await colleague.goto(link);
  await card(colleague, 'Fees and billing').getByRole('textbox').fill('Colleague version'); await card(colleague, 'Fees and billing').getByRole('button', { name: 'Save' }).click();
  await says(colleague, 'Fees and billing saved');
  await them.reload();
  const fees = card(them, 'Fees and billing');
  assert.equal(await fees.getByRole('textbox').inputValue(), 'My version');
  await fees.getByRole('button', { name: 'Save' }).click(); await fees.getByText('Someone else saved a different answer').waitFor();
  await fees.getByRole('button', { name: 'Save' }).click(); await says(them, 'Fees and billing saved');
  await everyWidth(them, 'checklist'); await audit(them, 'checklist');

  // Reviewing
  await me.goto(s.url); await says(me, '4 to check'); await shot(me, 'projects'); await audit(me, 'projects');
  await me.setViewportSize({ width: 390, height: 844 }); await shot(me, 'projects-390'); await me.setViewportSize({ width: 1280, height: 900 });
  await me.getByRole('link', { name: /Harbour Street/ }).click();
  await me.getByLabel('Your key').fill(KEY); await me.keyboard.press('Enter');
  await says(me, 'Priya Raman accepted the $7,590.00 quote');
  assert.equal(new URL(me.url()).origin, CONTENT, 'accepted projects are reviewed on the content site');
  await card(me, 'Opening hours').getByText(nasty).waitFor();
  assert.equal(await me.evaluate(() => window.hacked), undefined);
  await card(me, 'Opening hours').getByRole('button', { name: 'Approve' }).click(); await says(me, 'Opening hours approved');
  await card(me, 'Logo files').getByRole('button', { name: 'Ask for a change' }).click();
  await card(me, 'Logo files').getByRole('textbox').fill('This SVG is blank. Could you send the original?');
  await card(me, 'Logo files').getByRole('button', { name: 'Ask for this change' }).click(); await says(me, 'The client will see this');
  const [dl] = await Promise.all([me.waitForEvent('download'), card(me, 'Logo files').getByRole('link', { name: 'logo old.pdf' }).click()]);
  assert.equal(dl.suggestedFilename(), 'logo old.pdf');
  await me.getByRole('button', { name: 'Copy a reminder' }).click(); await says(me, 'Reminder copied');
  const note = await me.evaluate(() => navigator.clipboard.readText());
  assert(note.startsWith('Hi Priya,') && note.includes('- Logo files (This SVG is blank') && note.includes(contentLink) && !note.includes('Opening hours') && !note.includes('Brands you like'));
  await me.getByText('Ask for something else').click();
  await me.getByLabel('What you need').fill('Parking map'); await me.getByLabel('They’ll send').selectOption('files'); await me.getByRole('button', { name: 'Add to checklist' }).click();
  await says(me, 'Added to the client’s list');
  await everyWidth(me, 'review'); await audit(me, 'review');

  // Back to the client, in dark mode
  await them.emulateMedia({ colorScheme: 'dark' }); await them.reload();
  await says(them, 'This SVG is blank'); await says(them, 'Parking map');
  assert.equal(await card(them, 'Opening hours').getByRole('textbox').count(), 0, 'approved things are locked');
  await shot(them, 'checklist-dark'); await audit(them, 'checklist-dark');
  await me.emulateMedia({ colorScheme: 'dark' }); await me.reload(); await says(me, 'Asked for a change'); await shot(me, 'review-dark'); await audit(me, 'review-dark');

  // Everything done
  await them.evaluate(async () => {
    const base = `/api${location.pathname}`; const { items } = await (await fetch(base)).json();
    for (const i of items) if (i.state === 'open' || i.state === 'changes') await fetch(`${base}/items/${i.id}`, { method: 'PUT', body: JSON.stringify({ value: 'Done', version: i.version }) });
  });
  await them.reload(); await says(them, 'That’s everything we need');

  // Deleting
  await me.goto(`${CONTENT}/#/`); await me.getByRole('heading', { name: 'Content', exact: true }).waitFor(); await says(me, 'Harbour Street');
  assert.equal(await me.getByRole('link', { name: 'New quote' }).count(), 0);
  await shot(me, 'content-home'); await audit(me, 'content-home');
  await me.getByRole('link', { name: /Harbour Street/ }).click();
  await me.getByRole('button', { name: 'Delete this project' }).click(); await says(me, 'Nothing to collect yet');
  await me.goto(`${CONTENT}/#/new`); await me.getByRole('heading', { name: 'New quote' }).waitFor();
  assert.equal(new URL(me.url()).origin, QUOTE);
  await them.reload(); await says(them, 'This link doesn’t work');
  assert.deepEqual(errors, []);
  assert.deepEqual(problems, []);
  console.log('ui ok');
} catch (e) {
  console.error(e, errors);
  for (const [i, p] of pages.entries()) console.error(`--- page ${i}: ${p.url()}\n${(await p.innerText('body').catch(String)).slice(0, 700)}`);
  process.exitCode = 1; } finally { await browser.close(); s.stop(); }
