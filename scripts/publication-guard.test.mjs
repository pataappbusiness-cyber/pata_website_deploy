// node --test scripts/     every refusal condition of the publication guard is proven on a fixture site
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { check, REQUIRED_ITEMS, REQUIRED_PAGES } from './publication-guard.mjs';

const owner = () => ({ release_2_in_production: true, launch: Object.fromEntries(REQUIRED_ITEMS.map((n) => [n, true])) });
const prices = () => ({
  founder_cap: 500,
  slots: { agendado: 10.99 },
  plans: [{ price_upfront: null, price_intro_recurring: 7.99, price_steady_recurring: 9.99 }],
  shipping: [{ max_kg: 25, price: 3.9 }],
  derived: {},
  external: { urgencia_noturna: 70.9 },
});

function run(change = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  const site = { owner: owner(), prices: prices(), pages: Object.fromEntries(REQUIRED_PAGES.map((p) => [p, '<p>Texto.</p>'])) };
  site.pages['index.html'] = '<h2>Os primeiros 500</h2><p>€7,99 nos 3 primeiros pagamentos, depois €9,99. Slot: €10,99. €70,90 fora.</p><script type="application/ld+json">{"price":"10.99"}</script>';
  change(site);
  const put = (rel, body) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  };
  put('legal/owner.json', JSON.stringify(site.owner));
  if (site.prices) put('legal/prices.json', JSON.stringify(site.prices));
  for (const [rel, body] of Object.entries(site.pages)) put(rel, body);
  try {
    return check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const refuses = (change, expected) => {
  const reasons = run(change);
  assert.ok(reasons.some((r) => expected.test(r)), `expected ${expected} in ${JSON.stringify(reasons)}`);
};

test('a complete site passes', () => assert.deepEqual(run(), []));

test('day counts and neighbouring cells are not founder counts', () => {
  assert.deepEqual(run((s) => { s.pages['termos/index.html'] = '<p>Se cancelares nos primeiros 14 dias.</p><table><tr><td>No dia 1</td></tr></table><h2>Lugares de fundador</h2>'; }), []);
});

test('placeholders', () => {
  refuses((s) => { s.pages['termos/index.html'] = '<p>[PENDENTE: NIF]</p>'; }, /placeholder.*termos/);
  refuses((s) => { s.pages['precos/index.html'] = '<p>[A CONFIRMAR: decisão]</p>'; }, /placeholder.*precos/);
});

test('founder count: never in legal text, elsewhere only the configured one', () => {
  refuses((s) => { s.pages['termos/index.html'] = '<p>Os primeiros 500.</p>'; }, /founder count is written into legal text/);
  refuses((s) => { s.pages['index.html'] = '<h2>Os primeiros <b>100</b></h2>'; }, /founder count 100/);
  refuses((s) => { s.pages['index.html'] = '<p>enquanto houver lugares (100).</p>'; }, /founder count 100/);
});

test('prices: none in legal text, elsewhere only the snapshot', () => {
  refuses((s) => { s.pages['politica-privacidade/index.html'] = '<p>Custa €10,99.</p>'; }, /price is written into legal text/);
  refuses((s) => { s.pages['index.html'] = '<p>Só €12,34.</p>'; }, /€12,34 is not in/);
  refuses((s) => { s.pages['index.html'] = '<script type="application/ld+json">{"price": "14.99"}</script>'; }, /€14.99 is not in/);
  refuses((s) => { s.pages['index.html'] = '<p>25 € de portes</p>'; }, /€25 is not in/);
});

test('launch checklist: a false flag and a removed flag both refuse', () => {
  refuses((s) => { s.owner.launch[17] = false; }, /launch items open: 17$/);
  refuses((s) => { delete s.owner.launch[84]; }, /launch items open: 84$/);
  refuses((s) => { delete s.owner.launch; }, /launch items open: 4, 6/);
});

test('release 2 not in production', () => refuses((s) => { s.owner.release_2_in_production = false; }, /release 2/));

test('the waitlist posting to Apps Script, except from the unsubscribe pages', () => {
  refuses((s) => { s.pages['src/js/x.min.js'] = 'fetch("https://script.google.com/macros/s/a/exec")'; }, /waitlist still posts/);
  assert.deepEqual(run((s) => { s.pages['unsubscribe/confirm/index.html'] = '<script>fetch("https://script.google.com/x")</script>'; }), []);
});

test('trackers and the draft banner', () => {
  refuses((s) => { s.pages['index.html'] = '<script src="https://www.googletagmanager.com/gtag/js"></script>'; }, /tracker/);
  refuses((s) => { s.pages['horario/index.html'] = '<p>Rascunho, não publicar</p>'; }, /draft banner/);
});

test('a missing page or config', () => {
  refuses((s) => { delete s.pages['horario/index.html']; }, /horario\/index\.html is missing/);
  refuses((s) => { s.prices = undefined; }, /prices\.json is missing or not valid/);
});
