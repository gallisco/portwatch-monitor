// Abre o PortWatch, lê a porcentagem de todos os projetos e avisa via ntfy quando algum chegar a 100%.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'https://portwatch-vi.xyz/';
const TARGET = 100;

async function notify(topic, title, message) {
  const res = await fetch(`https://ntfy.sh/${topic}`, {
    method: 'POST',
    headers: { Title: title, Priority: 'high', Tags: 'tada', Click: URL },
    body: message,
  });
  if (!res.ok) throw new Error(`ntfy respondeu ${res.status}`);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForSelector('[id^="effort-"]', { timeout: 30000 });
  const projects = await page.$$eval('[id^="effort-"]', (els) =>
    els.map((e) => {
      const text = e.textContent.replace(/\s+/g, ' ');
      const m = text.match(/(\d+(?:\.\d+)?)%/);
      return { name: e.id.replace(/^effort-/, ''), pct: m ? parseFloat(m[1]) : null };
    })
  );
  await browser.close();

  const valid = projects.filter((p) => p.pct !== null).sort((a, b) => b.pct - a.pct);
  if (valid.length === 0) throw new Error('Nenhum projeto encontrado na página');
  console.log(`${valid.length} projetos encontrados. Top 5:`);
  valid.slice(0, 5).forEach((p) => console.log(`  ${p.name}: ${p.pct}%`));

  const done = valid.filter((p) => p.pct >= TARGET);
  if (done.length > 0) {
    const topic = process.env.NTFY_TOPIC;
    if (!topic) throw new Error('NTFY_TOPIC não configurado');
    const lista = done.map((p) => `${p.name} (${p.pct}%)`).join(', ');
    await notify(topic, 'Projeto de GTA VI chegou a 100%!', `No PortWatch: ${lista}`);
    console.log(`Notificação enviada: ${lista}`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'done=true\n');
  }
})().catch((e) => { console.error(e); process.exit(1); });
