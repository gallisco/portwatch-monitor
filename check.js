// Confere o PortWatch e avisa via ntfy quando:
//  - o 1º lugar do ranking muda;
//  - a porcentagem do 1º lugar muda;
//  - algum projeto chega a 100% (avisa uma vez por projeto).
//
// Proteções contra avisos repetidos:
//  - a página é lida duas vezes; se as leituras não baterem, nada é feito;
//  - o state.json é salvo no repositório ANTES de enviar qualquer aviso.
//    Se o salvamento falhar, nenhum aviso sai, e a próxima execução tenta de novo.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const URL = 'https://portwatch-vi.xyz/';
const TARGET = 100;
const STATE_FILE = 'state.json';
const IN_GITHUB = !!process.env.GITHUB_ACTIONS;

async function readPage(browser) {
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
    const all = [...document.querySelectorAll('[id^="effort-"]')]
      .map((e) => ({ id: e.id, name: nameOf(e), pct: pctOf(e) }))
      .filter((p) => p.pct !== null);
    const ranked = [...document.querySelectorAll('li.effort')]
      .map((e) => ({ id: e.id, name: nameOf(e), pct: pctOf(e), rank: e.querySelector('.e-rank')?.textContent.trim() }))
      .filter((e) => /^\d+$/.test(e.rank || ''));
    const leader = ranked.find((e) => e.rank === '1') || null;
    return { all, leader };
  });
  await page.close();
  if (data.all.length === 0) throw new Error('Nenhum projeto encontrado na página');
  if (!data.leader || data.leader.pct === null) throw new Error('Não encontrei o 1º lugar do ranking');
  return data;
}

function sameReading(a, b) {
  const key = (d) => JSON.stringify([d.leader.id, d.leader.pct, d.all.filter((p) => p.pct >= TARGET).map((p) => p.id).sort()]);
  return key(a) === key(b);
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  if (!IN_GITHUB) return;
  const sh = (c) => execSync(c, { stdio: 'inherit' });
  sh('git config user.name "github-actions[bot]"');
  sh('git config user.email "41898283+github-actions[bot]@users.noreply.github.com"');
  sh(`git add ${STATE_FILE}`);
  sh('git commit -m "Atualiza state.json"');
  for (let i = 1; i <= 3; i++) {
    try { sh('git pull --rebase'); sh('git push'); return; }
    catch (e) { if (i === 3) throw new Error('Não consegui salvar o state.json; nenhum aviso foi enviado.'); }
  }
}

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
  if (!process.env.NTFY_TOPIC) throw new Error('NTFY_TOPIC não configurado');

  const browser = await chromium.launch();
  const r1 = await readPage(browser);
  await new Promise((r) => setTimeout(r, 15000));
  const r2 = await readPage(browser);
  await browser.close();

  if (!sameReading(r1, r2)) {
    console.log('As duas leituras da página não bateram (o site pode estar atualizando). Nada foi feito; tento na próxima execução.');
    return;
  }
  const { all: projects, leader } = r2;
  console.log(`${projects.length} projetos encontrados. 1º lugar: ${leader.name} (${leader.pct}%)`);

  const first = !fs.existsSync(STATE_FILE);
  const prev = first ? { leader: null, done100: [] } : JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  const next = { leader: { id: leader.id, name: leader.name, pct: leader.pct }, done100: [...(prev.done100 || [])] };

  // 1) Decide quais avisos mandar (ainda sem mandar).
  const avisos = [];
  if (first) {
    avisos.push(['Monitor do PortWatch ligado', `1º lugar agora: ${leader.name} (${leader.pct}%)`, 'eyes']);
  } else if (prev.leader.id !== leader.id) {
    avisos.push(['Novo 1º lugar no PortWatch!',
      `${leader.name} (${leader.pct}%) passou ${prev.leader.name} (antes ${prev.leader.pct}%)`, 'trophy']);
  } else if (prev.leader.pct !== leader.pct) {
    const sinal = leader.pct > prev.leader.pct ? '⬆️' : '⬇️';
    avisos.push(['1º lugar mudou de porcentagem', `${leader.name}: ${prev.leader.pct}% → ${leader.pct}% ${sinal}`,
      'chart_with_upwards_trend']);
  }
  const novos100 = projects.filter((p) => p.pct >= TARGET && !next.done100.includes(p.id));
  if (novos100.length > 0) {
    avisos.push(['Projeto de GTA VI chegou a 100%!',
      `No PortWatch: ${novos100.map((p) => `${p.name} (${p.pct}%)`).join(', ')}`, 'tada']);
    next.done100.push(...novos100.map((p) => p.id));
  }

  if (JSON.stringify(prev) === JSON.stringify(next)) {
    console.log('Nada mudou.');
    return;
  }

  // 2) Salva o estado novo primeiro...
  saveState(next);

  // 3) ...e só então manda os avisos. Uma falha aqui não causa repetição.
  for (const a of avisos) {
    try { await notify(...a); } catch (e) { console.error(`Falha ao enviar "${a[0]}": ${e.message}`); }
  }
})().catch((e) => { console.error(e); process.exit(1); });
