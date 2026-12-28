// Refuses to publish pata.care while something on it is false, unsupported or unfinished. The launch checks apply as soon as the
// site carries the Terms, the privacy policy, an open sign-up form or a checkout. No dependencies (Node 20+).
//
//   node scripts/publication-guard.mjs [--launch] [--app <app repository> [--record]] [siteRoot]     exit 1, listing every reason
//
// A launch also reads the app's code (--app, or ../MVP beside the site) and refuses while any text is still marked as
// unapproved. The app is private, so GitHub cannot read it: there the check asks for legal/app-check.json, which --record writes
// on the owner's PC when no text is marked. The file names the commit of the app and a digest of the pages: for any other pages,
// or without it, a launch is refused.
// --launch forces the launch checks (for a publish that ships this site together with something that sells).
// This repository is public: item numbers and flags only, no descriptions.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// each turns true in legal/owner.json only when the change is live and checked
export const REQUIRED_ITEMS = [4, 6, 8, 10, 11, 12, 13, 14, 17, 20, 22, 23, 26, 27, 28, 29, 33, 36, 45, 46, 47, 48, 52, 55, 59, 62, 65, 66, 71, 72, 73, 74, 75, 80, 84];
// of these, the ones that hold a later step and not the texts (the owner, 25, 27 and 28 December 2026): named on every run, never a reason to refuse.
// 45 is one of them for as long as the waitlist form below is on the site, because that form loads reCAPTCHA
export const AFTER_ITEMS = [6, 13, 28, 45, 46, 47, 71, 73];
// The site goes out before the new app (the owner, 28 December 2026). These wait for the app, and 10 for the opening: while the app is not in production they refuse nothing,
// if both texts carry their sentence (render.mjs writes it under the date) and no page sells anything or has a form. Never tick one for that.
export const APP_ITEMS = [10, 11, 12, 14, 20, 22, 23, 26, 29, 33, 36, 48, 52, 55, 59, 62, 65, 66, 74, 75, 80, 84];
export const BEFORE_OPENING = {
  termos: 'Publicámos estes termos antes da abertura da app ao público. O que aqui está sobre a app, os slots e a loja aplica-se a partir da abertura.',
  'politica-privacidade': 'Publicámos esta política antes da abertura da app ao público. O que aqui está sobre a app, os slots e a loja aplica-se a partir da abertura.',
};
export const REQUIRED_PAGES = ['index.html', 'termos/index.html', 'politica-privacidade/index.html', 'precos/index.html', 'requisitos/index.html'];
// the whole text of the privacy page while the policy is not published: anything else there counts as the policy
export const PRIVACY_NOTICE = 'Política de privacidade em atualização. Contacto: ola@pata.care';

// The waitlist form that the site had already (the owner, 28 December 2026): this one, in these files, with these fields, this address and this
// captcha. It stays until the web app is out. Any other form, address or captcha is refused.
export const WAITLIST_FORM = {
  files: ['index.html', 'index.dev.html', 'src/js/dist/scripts-lazy.js', 'src/js/dist/scripts-lazy.min.js', 'src/js/new/reservar.js'],
  fields: 'nome,email,distrito,animal,privacy,marketing',
  sent: 'Formulário enviado com sucesso!', // its own message, the only text on the site with an exclamation mark
  address: 'https://script.google.com/macros/s/AKfycbxKnC4L28gsXZUdb2f8UtZ581uLHKTdPtfHRc7vgtprxvTkw973EFxvR3WVAueuq0VT/exec',
  captcha: 'https://www.google.com/recaptcha/api.js?render=6LdhUGksAAAAAGo00t0qqOVlMKO9qWahRmuto9jX',
};

/** A file without that form: what is left is held to the same rules as any other file. */
export function withoutWaitlistForm(file, raw) {
  if (!WAITLIST_FORM.files.includes(file)) return raw;
  const names = (form) => [...form.matchAll(/<(?:input|select|textarea)\b[^>]*>/gi)].map(([tag]) => /\sname=["']?([\w-]+)/.exec(tag)?.[1] ?? '?').join();
  return raw
    .replace(/<form\b[^>]*\sid=["']?reservarForm\b[^>]*>[\s\S]*?<\/form>/i, (form) => (names(form) === WAITLIST_FORM.fields && !/\s(?:form)?action=/i.test(form) ? ' ' : form))
    .replaceAll(WAITLIST_FORM.address, ' ')
    .replaceAll(WAITLIST_FORM.captcha, ' ')
    .replace(/recaptcha(?!\/|\.net)/gi, ' '); // the word, never an address
}

const LEGAL_TEXT = /^(termos|politica-privacidade)\//;
const NOT_PAGES = new Set(['.git', '.github', 'node_modules']);

// ---------- every publish ----------
const CHECKS = [
  [/\[PENDENTE|\[A CONFIRMAR/, 'a placeholder is still on the page'],
  [/Rascunho, não publicar/, 'the draft banner is still on the page (render again)'],
  [/googletagmanager\.com|google-analytics\.com|consentmanager\.net|recaptcha|partytown/i, 'a third party tracker is loaded'],
  [/(?:href|src)=["'][^"']*\/consultas?(?![\p{L}\p{N}_])/u, 'a route says «consultas»'],
];
const WAITLIST = /script\.google(usercontent)?\.com/;
// a sentence nobody approved carries this mark, on the site and in the app; tests may carry it freely
const UNAPPROVED = /COPY-PLACEHOLDER/g;
// applied migrations are never edited, so the marks they were applied with stay: known by the number of the file, and one more stops the site
const APPLIED_MARKS = { 254: 2, 298: 4, 300: 5, 302: 7, 310: 1 };
const applied = (name) => APPLIED_MARKS[/^supabase\/migrations\/(\d+)_/.exec(name)?.[1]] ?? 0;
export const APP_CODE = ['pata_app/lib', 'pata_app/packages/pata_core/lib', 'vet_dashboard/lib', 'supabase/functions', 'supabase/migrations'];
export const APP_CHECK = 'legal/app-check.json';
const BANNED_WORDS = /(?<![\p{L}\p{N}_])(consultas?|telemedicina|SOS|donos?|clientes?|24\/7)(?![\p{L}\p{N}_])/iu;
const BANNED_MARKS = /!|—|–/;
// claims the pages may not make; the legal texts state the rules themselves, so they are not held to this list
const CLAIMS = [
  /24\.7\b/, /\b(?:47|60)\s*segundos\b/i, /24\s*(?:-|a)\s*48\s*h/i, /\b(?:em|menos de|aproximadamente)\s+\d+\s*(?:segundos|minutos)\b/i,
  /a qualquer hora|dia e noite|sempre disponíve/i, /s[ãa]o tr[êe]s da manh[ãa]/i, /\b(?:87|70)\s*%/, /500\s*\+|\+\s*500\b/,
  /€\s?45\s*(?:-|a)\s*€?\s?70|\b45\s?€?\s*(?:-|a)\s*70\s?€/, /\bIAPMEI\b/i, /Inquérito de Validação|testemunhos?/i,
  /farm[áa]cia/i, /medica[çc][ãa]o|medicamentos?/i, /receita (?:digital|eletrónica)/i, /\bLda\b/,
];
// "nos primeiros 14 dias" and "nos 3 primeiros pagamentos" are not founder counts
const FOUNDERS = [/primeiros\s+(\d+)\b(?!\s*(?:dias|meses|minutos|horas|pagamentos|slots))/gi, /(\d+)\s+(?:primeiros(?!\s+pagamentos)|fundadores|lugares)/gi, /lugares(?:\s+de\s+fundador)?\s*\((\d+)\)/gi, /depois\s+dos\s+(\d+)/gi];
const MONEY = /€\s?(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s?€|"price"\s*:\s*"(\d+(?:\.\d+)?)"/g;

// ---------- what makes a publish a launch ----------
const CHECKOUT = /js\.stripe\.com|checkout\.stripe\.com|buy\.stripe\.com|checkout\.shopify\.com|myshopify\.com\/cart|sdks\.shopifycdn\.com|(?:href|action)=["'][^"']*\/checkouts?(?![\p{L}-])/iu;
const SIGNUP = /type=["']?email\b|forms\.gle|docs\.google\.com\/forms|tally\.so\/|typeform\.com|list-manage\.com/i;

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", mdash: '—', ndash: '–', excl: '!', euro: '€' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
const collapse = (s) => decode(s).replace(/\s+/g, ' ').trim();
const withoutCode = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

// everything a person or a search engine reads: text, the attributes that are read out or shown, and the structured data
export function readText(html) {
  const data = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const markup = withoutCode(html);
  const attributes = [...markup.matchAll(/\s(?:alt|title|aria-label|placeholder|content|value)=(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]);
  return collapse([...attributes, markup.replace(/<[^>]+>/g, ' '), ...data].join(' | '));
}

const bodyText = (html) => collapse((/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(withoutCode(html))?.[1] ?? html).replace(/<[^>]+>/g, ''));

function files(root, dir = '') {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return NOT_PAGES.has(e.name) ? [] : files(root, rel);
    return /\.(html|js)$/.test(e.name) ? [rel] : [];
  });
}

const json = (root, rel, reasons) => {
  try {
    return JSON.parse(readFileSync(join(root, rel), 'utf8'));
  } catch {
    reasons.add(`${rel} is missing or not valid JSON`);
    return {};
  }
};

export function launchTriggers(root) {
  const found = new Set();
  for (const file of files(root)) {
    const raw = readFileSync(join(root, file), 'utf8');
    if (/^termos(\/|\.html$)/.test(file)) found.add('the Terms');
    if (/^politica-privacidade(\/|\.html$)/.test(file) && file.endsWith('.html') && bodyText(raw) !== PRIVACY_NOTICE) found.add('the privacy policy');
    if (CHECKOUT.test(raw)) found.add('a checkout');
    // the unsubscribe pages ask for nothing new
    if (!file.startsWith('unsubscribe/') && SIGNUP.test(raw)) found.add(SIGNUP.test(withoutWaitlistForm(file, raw)) ? 'a sign-up form' : 'the waitlist form');
  }
  return [...found];
}

/** Does a page sell something, or have a form of any kind that is not the waitlist form? */
export const sells = (root) =>
  launchTriggers(root).some((t) => t === 'a checkout' || t === 'a sign-up form') ||
  files(root).some((f) => f.endsWith('.html') && /<form\b/i.test(withoutCode(withoutWaitlistForm(f, readFileSync(join(root, f), 'utf8')))));

/** The texts are out before the new app, and say so. */
export const beforeOpening = (root, owner) =>
  owner.release_2_in_production !== true &&
  Object.entries(BEFORE_OPENING).every(([dir, sentence]) => {
    const page = join(root, dir, 'index.html');
    return existsSync(page) && bodyText(readFileSync(page, 'utf8')).includes(sentence);
  }) &&
  !sells(root);

/** sha256 of the names and the text of every page and script the guard reads, the same with Windows and Unix line ends */
export function pagesDigest(root) {
  const hash = createHash('sha256');
  for (const file of files(root).sort()) hash.update(`${file}\0${readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')}\0`);
  return hash.digest('hex');
}

/** What --record wrote, or null. */
function appCheck(root) {
  try {
    const { app_commit, pages } = JSON.parse(readFileSync(join(root, APP_CHECK), 'utf8'));
    return /^[0-9a-f]{40}$/.test(app_commit) ? { app_commit, pages } : null;
  } catch {
    return null;
  }
}

const unreadCode = (app) => (app ? APP_CODE.filter((d) => !existsSync(join(app, d))) : APP_CODE);

function unapprovedCopy(root, app) {
  const unread = unreadCode(app);
  if (unread.length) {
    const recorded = appCheck(root);
    if (!recorded) return `the app's copy was not checked (--app <app repository> --record): ${unread.join(', ')} not read, and no ${APP_CHECK}`;
    return recorded.pages === pagesDigest(root) ? null : `the app's copy was checked for other pages than these: write ${APP_CHECK} again (--app <app repository> --record)`;
  }
  const code = APP_CODE.flatMap((d) =>
    readdirSync(join(app, d), { recursive: true })
      .map((f) => `${d}/${String(f).replaceAll('\\', '/')}`)
      .filter((f) => /\.(dart|ts|sql)$/.test(f) && !f.endsWith('.test.ts'))
      .map((f) => [f, join(app, f)]));
  const marked = [...files(root).map((f) => [f, join(root, f)]), ...code]
    .map(([name, path]) => [name, readFileSync(path, 'utf8').match(UNAPPROVED)?.length ?? 0])
    .filter(([name, n]) => n > applied(name));
  if (!marked.length) return null;
  const total = marked.reduce((sum, [, n]) => sum + n, 0);
  return `${total} COPY-PLACEHOLDER marks (text nobody approved) in ${marked.length} files: ${marked.slice(0, 5).map(([name]) => name).join(', ')}${marked.length > 5 ? ', …' : ''}`;
}

export function check(root, { launch = false, app } = {}) {
  const reasons = new Set();
  const owner = json(root, 'legal/owner.json', reasons);
  const prices = json(root, 'legal/prices.json', reasons);

  if (launch || launchTriggers(root).length) {
    const early = !launch && beforeOpening(root, owner);
    const open = REQUIRED_ITEMS.filter((n) => owner.launch?.[n] !== true && !AFTER_ITEMS.includes(n) && !(early && APP_ITEMS.includes(n)));
    if (open.length) reasons.add(`launch items open: ${open.join(', ')}`);
    if (owner.release_2_in_production !== true && !early) reasons.add('release 2 is not in production');
    for (const p of REQUIRED_PAGES) if (!existsSync(join(root, p))) reasons.add(`${p} is missing`);
    const unapproved = unapprovedCopy(root, app);
    if (unapproved) reasons.add(unapproved);
  }

  const allowed = new Set([
    ...Object.values(prices.slots ?? {}),
    ...Object.values(prices.derived ?? {}),
    ...Object.values(prices.external ?? {}),
    ...(prices.plans ?? []).flatMap((p) => [p.price_upfront, p.price_intro_recurring, p.price_steady_recurring]),
    ...(prices.shipping ?? []).map((t) => t.price),
  ]);

  for (const file of files(root)) {
    const raw = readFileSync(join(root, file), 'utf8');
    const html = file.endsWith('.html');
    const legal = LEGAL_TEXT.test(file);
    const rest = withoutWaitlistForm(file, raw);
    for (const [pattern, why] of CHECKS) if (pattern.test(rest)) reasons.add(`${why}: ${file}`);
    // the unsubscribe pages keep working against the old list until the waitlist moves (item 46)
    if (!file.startsWith('unsubscribe/') && WAITLIST.test(rest)) reasons.add(`the waitlist posts to an Apps Script that is not the known one: ${file}`);

    // punctuation is judged on what is read; a script is full of «!»
    const read = html ? readText(raw) : raw;
    const word = BANNED_WORDS.exec(read);
    if (word) reasons.add(`a banned word («${word[1]}»): ${file}`);
    if (html && BANNED_MARKS.test(WAITLIST_FORM.files.includes(file) ? read.replace(WAITLIST_FORM.sent, ' ') : read)) reasons.add(`an exclamation mark or a long dash in the text: ${file}`);
    if (!legal) {
      for (const pattern of CLAIMS) {
        const claim = pattern.exec(read);
        if (claim) reasons.add(`a claim that may not be published («${claim[0]}»): ${file}`);
      }
    }
    if (!html) continue;

    if (/"telephone"\s*:/.test(raw)) reasons.add(`a phone number in the structured data: ${file}`);
    // the end of a block separates its text from the next one, so "No dia 1" + heading "Lugares" is not "1 lugares"
    const text = `${raw}\n${raw.replace(/<\/(?:td|th|tr|p|li|h\d|div|section)>/g, ' | ').replace(/<[^>]+>/g, ' ')}`;
    for (const pattern of FOUNDERS) {
      for (const [, n] of text.matchAll(pattern)) {
        if (legal) reasons.add(`a founder count is written into legal text: ${file}`);
        else if (Number(n) !== prices.founder_cap) reasons.add(`founder count ${n} is not the configured ${prices.founder_cap}: ${file}`);
      }
    }
    for (const m of text.matchAll(MONEY)) {
      const value = m[1] ?? m[2] ?? m[3];
      if (legal) reasons.add(`a price is written into legal text (€${value}): ${file}`);
      else if (!allowed.has(Number(value.replace(',', '.')))) reasons.add(`€${value} is not in legal/prices.json: ${file}`);
    }
  }
  return [...reasons];
}

/** Writes legal/app-check.json: only for app code that is exactly one commit and carries no marked text. */
export function record(root, app) {
  if (unreadCode(app).length) throw new Error('nothing recorded: the code of the app was not found');
  const git = (...args) => execFileSync('git', ['-C', app, ...args], { encoding: 'utf8', maxBuffer: 1e8 }).trim();
  if (git('status', '--porcelain', '--', ...APP_CODE)) throw new Error('nothing recorded: the code of the app has changes that are in no commit');
  // git status says nothing about files that a partial copy (sparse checkout) leaves out, or that somebody told git to ignore
  if (/^[a-zS] /m.test(git('ls-files', '-v', '--', ...APP_CODE))) throw new Error('nothing recorded: a part of the code of the app is not in this copy');
  const unapproved = unapprovedCopy(root, app);
  if (unapproved) throw new Error(`nothing recorded: ${unapproved}`);
  const result = { app_commit: git('rev-parse', 'HEAD'), pages: pagesDigest(root) };
  writeFileSync(join(root, APP_CHECK), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const launch = args.includes('--launch');
  const at = args.indexOf('--app');
  const appArg = at > -1 ? args.splice(at, 2)[1] : undefined;
  const root = resolve(args.find((a) => !a.startsWith('--')) ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const app = appArg ? resolve(appArg) : join(root, '..', 'MVP');
  const triggers = launchTriggers(root);
  console.log(launch || triggers.length ? `launch publish (${[...(launch ? ['--launch'] : []), ...triggers].join(', ')}): launch checks apply` : 'interim publish: no Terms, policy, sign-up form or checkout');
  if (args.includes('--record')) {
    try {
      console.log(`${APP_CHECK} written: app commit ${record(root, app).app_commit}`);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  }
  if (launch || triggers.length) {
    const owner = json(root, 'legal/owner.json', new Set());
    const flags = owner.launch;
    if (!launch && beforeOpening(root, owner)) console.log(`waiting for the new app and the opening: ${APP_ITEMS.filter((n) => flags?.[n] !== true).join(', ')}`);
    const after = AFTER_ITEMS.filter((n) => flags?.[n] !== true);
    if (after.length) console.log(`still open, each held by a later step: ${after.join(', ')}`);
    if (unreadCode(app).length && appCheck(root)) console.log(`the app's copy: as recorded in ${APP_CHECK}, commit ${appCheck(root).app_commit}`);
  }
  const reasons = check(root, { launch, app });
  if (reasons.length) {
    console.error(`NOT PUBLISHABLE (${reasons.length} reasons):\n${reasons.map((r) => `  - ${r}`).join('\n')}`);
    process.exit(1);
  }
  console.log('publication guard: ok');
}
