// Headless end-to-end play-through against a local chain (./dev.sh running).
// Injects a stand-in wallet (anvil dev accounts are unlocked) and counts how many times the wallet is asked to sign.
// Usage: ACCT=<anvil address> node e2e/play.cjs [outDir] [turns]
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require(process.env.PW || path.join(os.homedir(), 'lamplighter/node_modules/playwright-core'));
const OUT = process.argv[2] || '/tmp/so-e2e';
const TURNS = +(process.argv[3] || 20);
const ACCT = process.env.ACCT || '0x976EA74026E726554dB657fA54763abd0C3a0aa9';
fs.mkdirSync(OUT, { recursive: true });
const exe = () => { const d = path.join(os.homedir(), '.cache/ms-playwright'); const hs = fs.readdirSync(d).filter(x => x.startsWith('chromium_headless_shell')).sort().pop(); const sub = fs.readdirSync(path.join(d, hs)).find(x => x.startsWith('chrome-')); return path.join(d, hs, sub, 'chrome-headless-shell'); };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || exe(), args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: +(process.env.VW || 1440), height: +(process.env.VH || 1000) }, isMobile: !!process.env.MOBILE, hasTouch: !!process.env.MOBILE });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/fonts|favicon|api\/geo|404/.test(m.text())) errs.push('console: ' + m.text()); });
  await p.addInitScript(acct => {
    window.__walletSigns = [];
    const rpc = async (method, params) => { const r = await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; } return j.result; };
    const provider = { request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [acct];
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'eth_sendTransaction') { params[0].from = acct; window.__walletSigns.push(params[0].data?.slice(0, 10)); }
      return rpc(method, params || []);
    }, on() {} };
    window.ethereum = provider;
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: 'test', name: 'Test Wallet', icon: '', rdns: 'test' }, provider } })));
  }, ACCT);
  await p.goto('http://localhost:5173/');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: OUT + '/01-gate.png' });
  await p.click('[data-m="yes"]');
  await p.waitForTimeout(600);
  await p.click('[data-h="connect"]');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: OUT + '/02-onboard.png' });
  const log = [];
  let shots = 0, quickOnAt = -1;
  const visible = async s => { const h = await p.$(s); return h && (await h.isVisible()) && !(await h.isDisabled()) ? h : null; };
  for (let i = 0; i < TURNS * 6 && shots < 400; i++) {
    await p.waitForTimeout(500);
    if (await p.$('.modal.on')) {
      const title = ((await p.textContent('.modal.on .mbox').catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 70);
      if (await p.$('#pname')) await p.fill('#pname', 'tester');
      const order = ['ok', 'faucet', 'on', 'buy', 'takeover', 'payDebt', 'pick', 'fly', 'settleNone', 'pass'];
      let clicked = false;
      for (const k of order) {
        const h = await visible(`.modal.on [data-m="${k}"]`);
        if (h) { log.push(`popup "${title}" -> ${k}`); await p.screenshot({ path: `${OUT}/pop-${String(++shots).padStart(3, '0')}-${k}.png` }); await h.click({ timeout: 3000 }).catch(() => {}); clicked = true; if (k === 'on') quickOnAt = (await p.evaluate(() => window.__walletSigns.length)); break; }
      }
      if (!clicked) { const s = await visible('.modal.on [data-m^="settle:"]'); if (s) { log.push(`popup "${title}" -> settle`); await s.click(); } }
      continue;
    }
    if (await p.$('.tile.pick')) { await p.click('.tile[data-i="29"]', { force: true }); continue; }
    const roll = await visible('#roll');
    if (roll) {
      const label = await roll.textContent();
      if (/ROLL|JOIN|DECIDE|PAY/.test(label)) {
        if (!(await roll.click({ timeout: 3000 }).then(() => true, () => false))) continue;
        if (/ROLL/.test(label)) {
          await p.waitForTimeout(700);
          await p.screenshot({ path: `${OUT}/roll-${String(++shots).padStart(3, '0')}-rolling.png` });
          await p.waitForFunction(() => !/ROLLING|…/.test(document.querySelector('#roll').textContent) || document.querySelector('.modal.on'), null, { timeout: 30000 });
          log.push('rolled: ' + (await p.textContent('#status')));
        }
      }
    }
  }
  await p.screenshot({ path: OUT + '/99-final.png' });
  const signs = await p.evaluate(() => window.__walletSigns);
  console.log(log.join('\n'));
  console.log(`WALLET SIGNATURES: ${signs.length} total, ${quickOnAt >= 0 ? signs.length - quickOnAt : 'n/a'} after Quick Play was turned on`);
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
