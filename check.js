// Abre a página do PortWatch, lê a porcentagem do Belobug e avisa via ntfy ao chegar a 100%.
const { chromium } = require('playwright');

const URL = 'https://portwatch-vi.xyz/#effort-belobug';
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
  await page.waitForSelector('#effort-belobug', { timeout: 30000 });
  const text = await page.$eval('#effort-belobug', (e) => e.innerText);
  await browser.close();

  const m = text.match(/(\d+(?:\.\d+)?)%/);
  if (!m) throw new Error('Porcentagem não encontrada na página');
  const pct = parseFloat(m[1]);
  console.log(`Belobug: ${pct}%`);

  const fs = require('fs');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `percent=${pct}\n`);

  if (pct >= TARGET) {
    const topic = process.env.NTFY_TOPIC;
    if (!topic) throw new Error('NTFY_TOPIC não configurado');
    await notify(topic, 'Belobug chegou a 100%!', `O Belobug está em ${pct}% no PortWatch.`);
    console.log('Notificação enviada.');
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'done=true\n');
  }
})().catch((e) => { console.error(e); process.exit(1); });
