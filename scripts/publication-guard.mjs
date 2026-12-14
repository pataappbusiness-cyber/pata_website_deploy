// Refuses to publish pata.care while something on it is false, unsupported or unfinished. The launch checks apply as soon as the
// site carries the Terms, the privacy policy, an open sign-up form or a checkout. No dependencies (Node 20+).
//
//   node scripts/publication-guard.mjs [--launch] [siteRoot]     exit 1, listing every reason
//
// --launch forces the launch checks (for a publish that ships this site together with something that sells).
// This repository is public: item numbers and flags only, no descriptions.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// each turns true in legal/owner.json only when the change is live and checked
export const REQUIRED_ITEMS = [4, 6, 8, 10, 11, 12, 13, 14, 17, 20, 22, 23, 26, 27, 28, 29, 33, 36, 45, 46, 47, 48, 52, 55, 59, 62, 65, 66, 71, 72, 73, 74, 75, 80, 84];
export const REQUIRED_PAGES = ['index.html', 'termos/index.html', 'politica-privacidade/index.html', 'precos/index.html', 'horario/index.html', 'requisitos/index.html'];
// the whole text of the privacy page while the policy is not published: anything else there counts as the policy
export const PRIVACY_NOTICE = 'Política de privacidade em atualização. Contacto: ola@pata.care';

const LEGAL_TEXT = /^(termos|politica-privacidade)\//;
const NOT_PAGES = new Set(['.git', '.github', 'node_modules', 'legal', 'scripts']);

// ---------- every publish ----------
const CHECKS = [
  [/\[PENDENTE|\[A CONFIRMAR/, 'a placeholder is still on the page'],
  [/Rascunho, não publicar/, 'the draft banner is still on the page (render again)'],
  [/googletagmanager\.com|google-analytics\.com|consentmanager\.net|recaptcha|partytown/i, 'a third party tracker is loaded'],
  [/(?:href|src)=["'][^"']*\/consultas?(?![\p{L}\p{N}_])/u, 'a route says «consultas»'],
];
const WAITLIST = /script\.google(usercontent)?\.com/;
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
    if (!file.startsWith('unsubscribe/') && SIGNUP.test(raw)) found.add('a sign-up form');
  }
  return [...found];
}

export function check(root, { launch = false } = {}) {
  const reasons = new Set();
  const owner = json(root, 'legal/owner.json', reasons);
  const prices = json(root, 'legal/prices.json', reasons);

  if (launch || launchTriggers(root).length) {
    const open = REQUIRED_ITEMS.filter((n) => owner.launch?.[n] !== true);
    if (open.length) reasons.add(`launch items open: ${open.join(', ')}`);
    if (owner.release_2_in_production !== true) reasons.add('release 2 is not in production');
    for (const p of REQUIRED_PAGES) if (!existsSync(join(root, p))) reasons.add(`${p} is missing`);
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
    for (const [pattern, why] of CHECKS) if (pattern.test(raw)) reasons.add(`${why}: ${file}`);
    // the unsubscribe pages keep working against the old list until the waitlist moves (item 46)
    if (!file.startsWith('unsubscribe/') && WAITLIST.test(raw)) reasons.add(`the waitlist still posts to Apps Script: ${file}`);

    // punctuation is judged on what is read; a script is full of «!»
    const read = html ? readText(raw) : raw;
    const word = BANNED_WORDS.exec(read);
    if (word) reasons.add(`a banned word («${word[1]}»): ${file}`);
    if (html && BANNED_MARKS.test(read)) reasons.add(`an exclamation mark or a long dash in the text: ${file}`);
    if (!legal) {
      for (const pattern of CLAIMS) {
        const claim = pattern.exec(read);
        if (claim) reasons.add(`a claim that may not be published («${claim[0]}»): ${file}`);
      }
    }
    if (!html) continue;

    for (const [, phone] of raw.matchAll(/"telephone"\s*:\s*"([^"]*)"/g)) {
      if (phone !== owner.identity?.phone) reasons.add(`a phone number that is not the one in legal/owner.json: ${file}`);
    }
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const launch = args.includes('--launch');
  const root = resolve(args.find((a) => a !== '--launch') ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const triggers = launchTriggers(root);
  console.log(launch || triggers.length ? `launch publish (${[...(launch ? ['--launch'] : []), ...triggers].join(', ')}): launch checks apply` : 'interim publish: no Terms, policy, sign-up form or checkout');
  const reasons = check(root, { launch });
  if (reasons.length) {
    console.error(`NOT PUBLISHABLE (${reasons.length} reasons):\n${reasons.map((r) => `  - ${r}`).join('\n')}`);
    process.exit(1);
  }
  console.log('publication guard: ok');
}
