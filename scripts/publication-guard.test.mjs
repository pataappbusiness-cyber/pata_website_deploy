// node --test scripts/     every refusal condition of the publication guard is proven on a fixture site
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { check, launchTriggers, record, pagesDigest, APP_CHECK, APP_CODE, REQUIRED_ITEMS, REQUIRED_PAGES, PRIVACY_NOTICE, APP_ITEMS, AFTER_ITEMS, BEFORE_OPENING, WAITLIST_FORM, sells } from './publication-guard.mjs';

const owner = () => ({ release_2_in_production: true, launch: Object.fromEntries(REQUIRED_ITEMS.map((n) => [n, true])) });
const prices = () => ({
  founder_cap: 100,
  slots: { agendado: 10.99 },
  plans: [{ price_upfront: null, price_intro_recurring: 7.99, price_steady_recurring: 9.99 }],
  shipping: [{ max_kg: 25, price: 3.9 }],
  derived: {},
  external: { urgencia_noturna: 70.9 },
});

function run(change = () => {}, options = {}, inspect = () => check) {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  const app = mkdtempSync(join(tmpdir(), 'guard-app-'));
  const site = { owner: owner(), prices: prices(), pages: Object.fromEntries(REQUIRED_PAGES.map((p) => [p, '<p>Texto.</p>'])), app: Object.fromEntries(APP_CODE.map((d) => [`${d}/clean.ts`, 'export {};'])) };
  site.pages['index.html'] = '<h2>Os primeiros 100</h2><p>€7,99 nos 3 primeiros pagamentos, depois €9,99. Slot: €10,99. €70,90 fora.</p><script type="application/ld+json">{"price":"10.99"}</script>';
  change(site);
  const put = (rel, body) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  };
  put('legal/owner.json', JSON.stringify(site.owner));
  if (site.prices) put('legal/prices.json', JSON.stringify(site.prices));
  for (const [rel, body] of Object.entries(site.pages)) put(rel, body);
  for (const [rel, body] of Object.entries(site.app)) {
    mkdirSync(dirname(join(app, rel)), { recursive: true });
    writeFileSync(join(app, rel), body);
  }
  try {
    return inspect()(root, { app, ...options }, app);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(app, { recursive: true, force: true });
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
  refuses((s) => { s.pages['termos/index.html'] = '<p>Os primeiros 100.</p>'; }, /founder count is written into legal text/);
  refuses((s) => { s.pages['index.html'] = '<h2>Os primeiros <b>500</b></h2>'; }, /founder count 500/);
  refuses((s) => { s.pages['index.html'] = '<p>enquanto houver lugares (500).</p>'; }, /founder count 500/);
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
  refuses((s) => { delete s.owner.launch; }, /launch items open: 4, 8/);
});

test('the eight items that hold a later step never refuse, every other one does', () => {
  const only = (n) => (s) => { s.owner.launch[n] = false; };
  const refusing = REQUIRED_ITEMS.filter((n) => run(only(n)).length);
  assert.deepEqual(REQUIRED_ITEMS.filter((n) => !refusing.includes(n)), [6, 13, 28, 45, 46, 47, 71, 73]);
});

test('release 2 not in production', () => refuses((s) => { s.owner.release_2_in_production = false; }, /release 2/));

// ---------- the texts are out before the new app ----------
const early = (more = () => {}) => (s) => {
  s.owner.release_2_in_production = false;
  for (const n of APP_ITEMS) s.owner.launch[n] = false;
  for (const [dir, sentence] of Object.entries(BEFORE_OPENING)) s.pages[`${dir}/index.html`] = `<body><p>Em vigor desde hoje.</p>\n<p class="aviso">${sentence}</p></body>`;
  more(s);
};
const held = /launch items open: 10, 11, 12/;

test('before the new app: its 21 points, point 10 and release 2 do not refuse, and every other point still does', () => {
  assert.equal(APP_ITEMS.length, 22);
  assert.deepEqual(run(early()), []);
  const others = REQUIRED_ITEMS.filter((n) => !APP_ITEMS.includes(n) && !AFTER_ITEMS.includes(n));
  assert.deepEqual(others, [4, 8, 17, 27, 72]);
  for (const n of others) assert.deepEqual(run(early((s) => { s.owner.launch[n] = false; })), [`launch items open: ${n}`]);
});

test('before the new app: each of the two sentences has to be read on its own page', () => {
  for (const [dir, sentence] of Object.entries(BEFORE_OPENING)) {
    for (const text of ['', '<p>Publicámos este texto.</p>', `<!-- ${sentence} -->`, Object.values(BEFORE_OPENING).find((s) => s !== sentence)]) {
      const without = early((s) => { s.pages[`${dir}/index.html`] = `<body>${text}</body>`; });
      refuses(without, held);
      refuses(without, /release 2 is not in production/);
    }
  }
});

test('before the new app: a page that sells or has a form brings the 22 points back', () => {
  for (const html of ['<a href="/checkout">Comprar</a>', '<script src="https://js.stripe.com/v3/"></script>', '<input type="email">', '<form action="/x"><button>Enviar</button></form>']) {
    refuses(early((s) => { s.pages['precos/index.html'] = html; }), held);
  }
  refuses(early((s) => { s.pages['unsubscribe/confirm/index.html'] = '<form></form>'; }), held);
  assert.ok(run(early(), { launch: true }).some((r) => held.test(r)), 'a publish that ships together with something that sells');
  refuses(early((s) => { s.owner.release_2_in_production = true; }), held); // the app is out: each point has to be seen
});

// ---------- the one form that may stand on the site ----------
const listForm = (inside = '') => `<form id="reservarForm" onsubmit="return false">${WAITLIST_FORM.fields.split(',').map((n) => (n === 'distrito' ? `<select name="${n}"></select>` : `<input ${n === 'email' ? 'type="email" ' : ''}name="${n}">`)).join('')}${inside}<p>Este site é protegido pelo reCAPTCHA</p></form>`;
const listScript = `const url='${WAITLIST_FORM.address}';grecaptcha.ready(()=>{this.recaptchaReady=1})`;
const withList = (html = '', script = '') => (s) => {
  s.pages['index.html'] = `${listForm()}<script>let recaptchaLoaded;s.src='${WAITLIST_FORM.captcha}'</script><h2>${WAITLIST_FORM.sent}</h2>${html}`;
  s.pages['src/js/dist/scripts-lazy.min.js'] = listScript + script;
};

test('the known waitlist form passes, before the new app and after it', () => {
  assert.deepEqual(run(early(withList())), []);
  assert.deepEqual(run(withList()), []);
  assert.ok(triggers(withList()).includes('the waitlist form'));
  assert.equal(run(withList(), {}, () => sells), false);
});

test('any other form, address or captcha is refused beside the known one', () => {
  const forms = [
    withList('<form action="/x"></form>'), // a second one
    withList(listForm()), // the same one twice
    (s) => { withList()(s); s.pages['index.html'] = listForm('<input name="nif">'); }, // one field more
    (s) => { withList()(s); s.pages['index.html'] = listForm('<input type="hidden">'); }, // a field without a name
    (s) => { withList()(s); s.pages['index.html'] = listForm().replace('<input name="nome">', ''); }, // one field less
    (s) => { withList()(s); s.pages['index.html'] = listForm().replace('onsubmit', 'action="https://example.com" onsubmit'); }, // sends elsewhere
    (s) => { withList()(s); s.pages['lista/index.html'] = listForm(); }, // on another page
  ];
  for (const change of forms) refuses(early(change), held);
  refuses(withList('', ';fetch("https://script.google.com/macros/s/other/exec")'), /not the known one: src\/js\/dist\/scripts-lazy\.min\.js/);
  refuses((s) => { withList()(s); s.pages['src/js/x.min.js'] = listScript; }, /not the known one: src\/js\/x\.min\.js/);
  refuses(withList('<script src="https://www.google.com/recaptcha/api.js?render=other"></script>'), /tracker is loaded: index\.html/);
  refuses((s) => { s.pages['precos/index.html'] = `<script src="${WAITLIST_FORM.captcha}"></script>`; }, /tracker is loaded: precos/);
  refuses(early(withList('<a href="/checkout">Comprar</a>')), held);
  refuses(withList('<p>Inscreve-te já!</p>'), /exclamation mark.*index\.html/);
  refuses((s) => { s.pages['precos/index.html'] = `<p>${WAITLIST_FORM.sent}</p>`; }, /exclamation mark.*precos/);
});

test('the waitlist posting to Apps Script, except from the unsubscribe pages', () => {
  refuses((s) => { s.pages['src/js/x.min.js'] = 'fetch("https://script.google.com/macros/s/a/exec")'; }, /not the known one/);
  assert.deepEqual(run((s) => { s.pages['unsubscribe/confirm/index.html'] = '<script>fetch("https://script.google.com/x")</script>'; }), []);
});

test('trackers and the draft banner', () => {
  refuses((s) => { s.pages['index.html'] = '<script src="https://www.googletagmanager.com/gtag/js"></script>'; }, /tracker/);
  refuses((s) => { s.pages['precos/index.html'] = '<p>Rascunho, não publicar</p>'; }, /draft banner/);
});

test('a missing page or config', () => {
  refuses((s) => { delete s.pages['requisitos/index.html']; }, /requisitos\/index\.html is missing/);
  refuses((s) => { s.prices = undefined; }, /prices\.json is missing or not valid/);
});

// ---------- an interim site: no Terms, no policy, no sign-up form, no checkout ----------
const notice = `<!DOCTYPE html><html><head><title>Política de privacidade | PATA</title></head><body><header><a href="/"><img src="/l.svg" alt="PATA"></a></header><main><p>Política de privacidade em atualização. Contacto: <a href="mailto:ola@pata.care">ola@pata.care</a></p></main></body></html>`;
const interim = (more = () => {}) => (s) => {
  s.owner = { release_2_in_production: false, launch: {} };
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
    refuses(change, /launch items open: 4, 8/);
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

test('a phone number in the structured data is refused', () => {
  refuses(add('index.html', '<script type="application/ld+json">{"telephone":"+351 900 000 000"}</script>'), /phone number/);
});

test('no folder of the site hides a page from the checks', () => {
  for (const rel of ['legal/nota.html', 'scripts/nota.js']) refuses(add(rel, '[PENDENTE: x]'), new RegExp(`placeholder is still on the page: ${rel}`));
});

test('an interim site is still held to placeholders, trackers and prices', () => {
  refuses(add('index.html', '<p>[PENDENTE: NIF]</p>'), /placeholder/);
  refuses(add('index.html', '<script src="https://www.googletagmanager.com/x"></script>'), /tracker/);
  refuses(add('index.html', '<p>Só €12,34.</p>'), /€12,34 is not in/);
  assert.ok(!run(add('index.html', '<p>[PENDENTE: NIF]</p>')).some((r) => launchOnly.test(r)));
});

test('a launch ships no text still marked as unapproved, on the site or in the app', () => {
  refuses((s) => { s.app['pata_app/lib/a.dart'] = "const a = 'x'; // COPY-PLACEHOLDER"; }, /^1 COPY-PLACEHOLDER marks.*pata_app\/lib\/a\.dart/);
  refuses((s) => { s.app['supabase/functions/f/index.ts'] = '// COPY-PLACEHOLDER: x\n// COPY-PLACEHOLDER: y'; }, /^2 COPY-PLACEHOLDER marks/);
  refuses((s) => { s.pages['index.html'] += '<script>// COPY-PLACEHOLDER</script>'; }, /COPY-PLACEHOLDER.*index\.html/);
  // applied migrations keep the marks they were applied with, by file and by number: one more, or one in another file, refuses
  const marked = (n) => '-- COPY-PLACEHOLDER\n'.repeat(n);
  assert.deepEqual(run((s) => { for (const [f, n] of [['254_a', 2], ['298_b', 4], ['300_c', 5], ['302_d', 7], ['310_e', 1]]) s.app[`supabase/migrations/${f}.sql`] = marked(n); }), []);
  refuses((s) => { s.app['supabase/migrations/300_c.sql'] = marked(6); }, /^6 COPY-PLACEHOLDER marks.*300_c/);
  refuses((s) => { s.app['supabase/migrations/301_c.sql'] = marked(1); }, /^1 COPY-PLACEHOLDER marks.*301_c/);
  refuses((s) => { s.app['supabase/functions/300_c.sql'] = marked(1); }, /^1 COPY-PLACEHOLDER marks.*functions/);
  // tests carry the mark freely
  assert.deepEqual(run((s) => { s.app['supabase/functions/f/index.test.ts'] = '// COPY-PLACEHOLDER'; }), []);
  // a launch that cannot read the app is refused
  assert.ok(run(() => {}, { app: undefined }).some((r) => /copy was not checked/.test(r)));
  assert.ok(run(() => {}, { app: join(tmpdir(), 'no-such-app') }).some((r) => /copy was not checked/.test(r)));
  // an interim site ships no app
  assert.deepEqual(run(interim(), { app: undefined }), []);
});

test('without the app at hand, only a check recorded for exactly these pages lets a launch through', () => {
  const COMMIT = 'a'.repeat(40);
  const github = (written, change = () => {}) =>
    run(() => {}, {}, () => (root) => {
      const put = (rel, text) => writeFileSync(join(root, rel), text);
      const result = written(pagesDigest(root));
      if (result !== undefined) put(APP_CHECK, typeof result === 'string' ? result : JSON.stringify(result));
      change(put);
      return check(root, { app: undefined });
    });
  assert.deepEqual(github((pages) => ({ app_commit: COMMIT, pages })), []);
  const refused = [
    [github(() => undefined), /not checked/],
    [github(() => 'not json'), /not checked/],
    [github((pages) => ({ pages })), /not checked/],
    [github((pages) => ({ app_commit: 'main', pages })), /not checked/],
    [github(() => ({ app_commit: COMMIT })), /other pages/],
    // one word, one more page: an old result does not pass for new pages
    [github((pages) => ({ app_commit: COMMIT, pages }), (put) => put('termos/index.html', '<p>Texto novo.</p>')), /other pages/],
    [github((pages) => ({ app_commit: COMMIT, pages }), (put) => put('precos/outra.html', '<p>Texto.</p>')), /other pages/],
  ];
  for (const [reasons, expected] of refused) assert.ok(reasons.length === 1 && expected.test(reasons[0]), `${expected}: ${JSON.stringify(reasons)}`);
  // the same pages with Windows line ends are the same pages
  assert.deepEqual(github((pages) => ({ app_commit: COMMIT, pages }), (put) => put('termos/index.html', '<p>Texto.</p>')), []);
  const ends = (text) => run((s) => { s.pages['termos/index.html'] = text; }, {}, () => pagesDigest);
  assert.equal(ends('<p>Um.</p>\r\n<p>Dois.</p>\r\n'), ends('<p>Um.</p>\n<p>Dois.</p>\n'));
});

test('a check is recorded only for one commit of the app without a marked text', () => {
  const recorded = (change, dirty) =>
    run(change, {}, () => (root, _, app) => {
      const git = (...args) => execFileSync('git', ['-C', app, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
      git('init', '-q');
      git('add', '.');
      git('commit', '-q', '-m', 'app');
      if (dirty === 'partial') {
        git('update-index', '--skip-worktree', 'pata_app/lib/clean.ts');
        rmSync(join(app, 'pata_app/lib/clean.ts'));
      } else if (dirty) writeFileSync(join(app, 'pata_app/lib/new.dart'), "const a = 'x';");
      record(root, app);
      return [JSON.parse(readFileSync(join(root, APP_CHECK), 'utf8')), git('rev-parse', 'HEAD'), pagesDigest(root), check(root, { app: undefined })];
    });
  const [written, commit, pages, reasons] = recorded(() => {});
  assert.deepEqual([written, reasons], [{ app_commit: commit, pages }, []]);
  assert.throws(() => recorded(() => {}, true), /in no commit/);
  assert.throws(() => recorded(() => {}, 'partial'), /not in this copy/);
  assert.throws(() => recorded((s) => { s.app['pata_app/lib/a.dart'] = "const a = 'x'; // COPY-PLACEHOLDER"; }), /1 COPY-PLACEHOLDER marks/);
  assert.throws(() => run(() => {}, {}, () => (root) => record(root, join(tmpdir(), 'no-such-app'))), /was not found/);
});
