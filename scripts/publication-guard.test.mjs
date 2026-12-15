// node --test scripts/     every refusal condition of the publication guard is proven on a fixture site
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { check, launchTriggers, REQUIRED_ITEMS, REQUIRED_PAGES, PRIVACY_NOTICE } from './publication-guard.mjs';

const owner = () => ({ release_2_in_production: true, launch: Object.fromEntries(REQUIRED_ITEMS.map((n) => [n, true])) });
const prices = () => ({
  founder_cap: 500,
  slots: { agendado: 10.99 },
  plans: [{ price_upfront: null, price_intro_recurring: 7.99, price_steady_recurring: 9.99 }],
  shipping: [{ max_kg: 25, price: 3.9 }],
  derived: {},
  external: { urgencia_noturna: 70.9 },
});

function run(change = () => {}, options = {}, inspect = () => check) {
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
    return inspect()(root, options);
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

// ---------- an interim site: no Terms, no policy, no sign-up form, no checkout ----------
const notice = `<!DOCTYPE html><html><head><title>Política de privacidade | PATA</title></head><body><header><a href="/"><img src="/l.svg" alt="PATA"></a></header><main><p>Política de privacidade em atualização. Contacto: <a href="mailto:ola@pata.care">ola@pata.care</a></p></main></body></html>`;
const interim = (more = () => {}) => (s) => {
  s.owner = { release_2_in_production: false, launch: {}, identity: { phone: null } };
  s.pages = { 'index.html': '<p>Aconselhamento veterinário por vídeo.</p>', 'politica-privacidade/index.html': notice };
  more(s);
};
const add = (rel, body) => interim((s) => { s.pages[rel] = body; });
const triggers = (change) => run(change, {}, () => launchTriggers);
const launchOnly = /launch items open|release 2|is missing/;

test('an interim site is publishable with every launch item open', () => {
  assert.deepEqual(run(interim()), []);
  assert.deepEqual(triggers(interim()), []);
  assert.equal(PRIVACY_NOTICE, 'Política de privacidade em atualização. Contacto: ola@pata.care');
});

test('the Terms, a policy, a sign-up form or a checkout bring the launch checks back', () => {
  const cases = [
    [add('termos/index.html', '<p>Texto.</p>'), 'the Terms'],
    [add('termos.html', '<p>Texto.</p>'), 'the Terms'],
    [add('politica-privacidade/index.html', '<body><p>Política de privacidade em atualização. Contacto: ola@pata.care</p><p>Guardamos o teu email.</p></body>'), 'the privacy policy'],
    [add('politica-privacidade/versoes/2026-01-01/index.html', '<p>Texto.</p>'), 'the privacy policy'],
    [add('index.html', '<form><input type="email"></form>'), 'a sign-up form'],
    [add('index.html', '<iframe src="https://docs.google.com/forms/d/e/x/viewform"></iframe>'), 'a sign-up form'],
    [add('index.html', '<script src="https://js.stripe.com/v3/"></script>'), 'a checkout'],
    [add('index.html', '<a href="/checkout">Comprar</a>'), 'a checkout'],
  ];
  for (const [change, trigger] of cases) {
    assert.ok(triggers(change).includes(trigger), `${trigger}: ${JSON.stringify(triggers(change))}`);
    refuses(change, /launch items open: 4, 6/);
  }
});

test('--launch holds an interim site to the launch checks', () => {
  assert.ok(run(interim(), { launch: true }).some((r) => /launch items open/.test(r)));
});

test('banned words and marks are refused on every publish', () => {
  for (const word of ['consulta', 'Consultas', 'telemedicina', 'SOS', 'dono', 'clientes', '24/7']) refuses(add('index.html', `<p>Texto ${word}.</p>`), /banned word/);
  refuses(add('index.html', '<img src="/x.png" alt="Fala com o dono">'), /banned word/);
  refuses(add('index.html', '<script type="application/ld+json">{"description":"telemedicina"}</script>'), /banned word/);
  refuses(add('index.html', '<p>Vem daí!</p>'), /exclamation mark/);
  refuses(add('index.html', '<p>Um &mdash; dois</p>'), /long dash/);
  refuses(add('index.html', '<a href="/consultas">Ver</a>'), /route/);
  refuses(add('src/x.js', 'const t = "A tua consulta";'), /banned word/);
  // words that only contain one of them, and marks that are code, are not text
  assert.deepEqual(run(add('index.html', '<!DOCTYPE html><!-- ! --><p>Abandono, consultar, Consultório.</p><script>if (!a) {}</script>')), []);
  assert.deepEqual(run(add('src/x.js', 'if (a !== b) {}')), []);
});

test('unsupported claims are refused on every publish, but not inside the legal texts', () => {
  const claims = ['Em 60 segundos', 'Entrega em 24-48h', 'Atendemos em 5 minutos', 'São três da manhã', '87% de resolução', '500+ tutores', 'Clínica €45 - €70',
    'Projeto apoiado pelo IAPMEI', 'Inquérito de Validação PATA', 'Farmácia', 'Encomenda medicação', 'Receita Digital', 'PATA, Lda.', 'Estamos sempre disponíveis'];
  for (const text of claims) refuses(add('index.html', `<p>${text}</p>`), /claim that may not be published|banned word|not in legal/);
  const legal = run((s) => { s.pages['politica-privacidade/index.html'] = '<p>Vendus (Nexperience, Lda.) e medicamentos.</p>'; });
  assert.deepEqual(legal, []);
});

test('a phone number in the structured data must be the configured one', () => {
  refuses(add('index.html', '<script type="application/ld+json">{"telephone":"+351 900 000 000"}</script>'), /phone number/);
});

test('an interim site is still held to placeholders, trackers and prices', () => {
  refuses(add('index.html', '<p>[PENDENTE: NIF]</p>'), /placeholder/);
  refuses(add('index.html', '<script src="https://www.googletagmanager.com/x"></script>'), /tracker/);
  refuses(add('index.html', '<p>Só €12,34.</p>'), /€12,34 is not in/);
  assert.ok(!run(add('index.html', '<p>[PENDENTE: NIF]</p>')).some((r) => launchOnly.test(r)));
});
