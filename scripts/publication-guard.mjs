// Refuses to publish pata.care while the legal launch items are open. No dependencies (Node 20+).
//
//   node scripts/publication-guard.mjs [siteRoot]     exit 1, listing every reason
//
// This repository is public: item numbers and flags only, no descriptions.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// each turns true in legal/owner.json only when the change is live and checked
export const REQUIRED_ITEMS = [4, 6, 8, 10, 11, 12, 13, 14, 17, 20, 22, 23, 26, 27, 28, 29, 33, 36, 45, 46, 47, 48, 52, 55, 59, 62, 65, 66, 71, 72, 73, 74, 75, 80, 84];
export const REQUIRED_PAGES = ['index.html', 'termos/index.html', 'politica-privacidade/index.html', 'precos/index.html', 'horario/index.html', 'requisitos/index.html'];

const LEGAL_TEXT = /^(termos|politica-privacidade)\//;
const NOT_PAGES = new Set(['.git', '.github', 'node_modules', 'legal', 'scripts']);
const CHECKS = [
  [/\[PENDENTE|\[A CONFIRMAR/, 'a placeholder is still on the page'],
  [/Rascunho, não publicar/, 'the draft banner is still on the page (render again)'],
  [/googletagmanager\.com|consentmanager\.net|google\.com\/recaptcha/, 'a third party tracker is loaded'],
];
const WAITLIST = /script\.google(usercontent)?\.com/;
// "nos primeiros 14 dias" and "nos 3 primeiros pagamentos" are not founder counts
const FOUNDERS = [/primeiros\s+(\d+)\b(?!\s*(?:dias|meses|minutos|horas|pagamentos|slots))/gi, /(\d+)\s+(?:primeiros(?!\s+pagamentos)|fundadores|lugares)/gi, /lugares(?:\s+de\s+fundador)?\s*\((\d+)\)/gi, /depois\s+dos\s+(\d+)/gi];
const MONEY = /€\s?(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s?€|"price"\s*:\s*"(\d+(?:\.\d+)?)"/g;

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

export function check(root) {
  const reasons = new Set();
  const owner = json(root, 'legal/owner.json', reasons);
  const prices = json(root, 'legal/prices.json', reasons);

  const open = REQUIRED_ITEMS.filter((n) => owner.launch?.[n] !== true);
  if (open.length) reasons.add(`launch items open: ${open.join(', ')}`);
  if (owner.release_2_in_production !== true) reasons.add('release 2 is not in production');
  for (const p of REQUIRED_PAGES) if (!existsSync(join(root, p))) reasons.add(`${p} is missing`);

  const allowed = new Set([
    ...Object.values(prices.slots ?? {}),
    ...Object.values(prices.derived ?? {}),
    ...Object.values(prices.external ?? {}),
    ...(prices.plans ?? []).flatMap((p) => [p.price_upfront, p.price_intro_recurring, p.price_steady_recurring]),
    ...(prices.shipping ?? []).map((t) => t.price),
  ]);

  for (const file of files(root)) {
    const raw = readFileSync(join(root, file), 'utf8');
    for (const [pattern, why] of CHECKS) if (pattern.test(raw)) reasons.add(`${why}: ${file}`);
    // the unsubscribe pages keep working against the old list until the waitlist moves (item 46)
    if (!file.startsWith('unsubscribe/') && WAITLIST.test(raw)) reasons.add(`the waitlist still posts to Apps Script: ${file}`);
    if (!file.endsWith('.html')) continue;

    // the end of a block separates its text from the next one, so "No dia 1" + heading "Lugares" is not "1 lugares"
    const text = `${raw}\n${raw.replace(/<\/(?:td|th|tr|p|li|h\d|div|section)>/g, ' | ').replace(/<[^>]+>/g, ' ')}`;
    const legal = LEGAL_TEXT.test(file);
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
  const reasons = check(resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..')));
  if (reasons.length) {
    console.error(`NOT PUBLISHABLE (${reasons.length} reasons):\n${reasons.map((r) => `  - ${r}`).join('\n')}`);
    process.exit(1);
  }
  console.log('publication guard: ok');
}
