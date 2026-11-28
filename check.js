// Confere o PortWatch e avisa via ntfy quando:
//  - o 1º lugar do ranking muda;
//  - a porcentagem do 1º lugar muda;
//  - algum projeto chega a 100% (avisa uma vez por projeto).
// O que foi visto na última checagem fica salvo em state.json.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'https://portwatch-vi.xyz/';
const TARGET = 100;
const STATE_FILE = 'state.json';

async function notify(title, message, tags) {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) throw new Error('NTFY_TOPIC não configurado');
  const res = await fetch(`https://ntfy.sh/${topic}`, {
    method: 'POST',
    headers: { Title: title, Priority: 'high', Tags: tags, Click: URL },
    body: message,
  });
  if (!res.ok) throw new Error(`ntfy respondeu ${res.status}`);
  console.log(`Notificação enviada: ${title} - ${message}`);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForSelector('li.effort', { timeout: 30000 });
  const data = await page.evaluate(() => {
    const pctOf = (e) => {
      const m = e.textContent.match(/(\d+(?:\.\d+)?)%/);
      return m ? parseFloat(m[1]) : null;
    };
    const nameOf = (e) => {
      const el = e.querySelector('h3, .w-name a');
      return (el ? el.textContent : e.id.replace(/^effort-/, '')).trim();
    };
    const all = [...document.querySelectorAll('[id^="effort-"]')].map((e) => ({
      id: e.id, name: nameOf(e), pct: pctOf(e),
    }));
    const ranked = [...document.querySelectorAll('li.effort')]
      .map((e) => ({ id: e.id, name: nameOf(e), pct: pctOf(e), rank: e.querySelector('.e-rank')?.textContent.trim() }))
      .filter((e) => /^\d+$/.test(e.rank || ''));
    const leader = ranked.find((e) => e.rank === '1') || null;
    return { all, leader };
  });
  await browser.close();

  const projects = data.all.filter((p) => p.pct !== null);
  if (projects.length === 0) throw new Error('Nenhum projeto encontrado na página');
  if (!data.leader) throw new Error('Não encontrei o 1º lugar do ranking');
  const leader = data.leader;
  console.log(`${projects.length} projetos encontrados. 1º lugar: ${leader.name} (${leader.pct}%)`);

  const first = !fs.existsSync(STATE_FILE);
  const prev = first ? { leader: null, done100: [] } : JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  const next = { leader: { id: leader.id, name: leader.name, pct: leader.pct }, done100: [...prev.done100] };

  if (first) {
    await notify('Monitor do PortWatch ligado', `1º lugar agora: ${leader.name} (${leader.pct}%)`, 'eyes');
  } else if (prev.leader.id !== leader.id) {
    await notify('Novo 1º lugar no PortWatch!',
      `${leader.name} (${leader.pct}%) passou ${prev.leader.name} (antes ${prev.leader.pct}%)`, 'trophy');
  } else if (prev.leader.pct !== leader.pct) {
    const sinal = leader.pct > prev.leader.pct ? '⬆️' : '⬇️';
    await notify('1º lugar mudou de porcentagem',
      `${leader.name}: ${prev.leader.pct}% → ${leader.pct}% ${sinal}`, 'chart_with_upwards_trend');
  }

  const novos100 = projects.filter((p) => p.pct >= TARGET && !next.done100.includes(p.id));
  if (novos100.length > 0) {
    const lista = novos100.map((p) => `${p.name} (${p.pct}%)`).join(', ');
    await notify('Projeto de GTA VI chegou a 100%!', `No PortWatch: ${lista}`, 'tada');
    next.done100.push(...novos100.map((p) => p.id));
  }

  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2) + '\n');
})().catch((e) => { console.error(e); process.exit(1); });
