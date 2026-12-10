// Headless end-to-end check against a local anvil chain + `VITE_CHAIN_ID=31337 vite`.
// Injects a stand-in wallet that forwards to anvil (whose dev accounts are unlocked).
// Usage: node e2e/play.cjs [outDir] [rolls]
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require(process.env.PW || path.join(os.homedir(), 'lamplighter/node_modules/playwright-core'));
const OUT = process.argv[2] || '/tmp/so-e2e';
const ROLLS = +(process.argv[3] || 12);
const ACCT = process.env.ACCT || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
fs.mkdirSync(OUT, { recursive: true });
const exe = () => { const d = path.join(os.homedir(), '.cache/ms-playwright'); const hs = fs.readdirSync(d).filter(x => x.startsWith('chromium_headless_shell')).sort().pop(); const sub = fs.readdirSync(path.join(d, hs)).find(x => x.startsWith('chrome-')); return path.join(d, hs, sub, 'chrome-headless-shell'); };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || exe() });
  const p = await b.newPage({ viewport: { width: 1400, height: 1060 } });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/fonts|favicon|api\/geo/.test(m.text())) errs.push('console: ' + m.text()); });
  await p.addInitScript(acct => {
    const rpc = async (method, params) => { const r = await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; } return j.result; };
    const provider = { request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [acct];
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'eth_sendTransaction') params[0].from = acct;
      return rpc(method, params || []);
    }, on() {} };
    window.ethereum = provider;
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: 'test', name: 'Test Wallet', icon: '', rdns: 'test' }, provider } })));
  }, ACCT);
  await p.goto('http://localhost:5173/');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: OUT + '/01-gate.png' });
  await p.click('[data-m="yes"]');
  await p.waitForTimeout(800);
  await p.screenshot({ path: OUT + '/02-signed-out.png' });
  await p.click('#conn');
  await p.waitForTimeout(1500);
  const click = async sel => { await p.click(sel); await p.waitForTimeout(300); await p.waitForFunction(() => !document.querySelector('#roll') || document.querySelector('#roll').textContent !== '…', null, { timeout: 30000 }); await p.waitForTimeout(500); };
  if (await p.$('[data-act="faucet"]')) await click('[data-act="faucet"]');
  await p.screenshot({ path: OUT + '/03-join.png' });
  await p.click('[data-act="deposit"]');
  await p.waitForTimeout(300);
  await p.fill('#amt', process.env.DEPOSIT || '40');
  await p.screenshot({ path: OUT + '/04-deposit-modal.png' });
  await p.click('[data-m="ok"]');
  await p.waitForTimeout(2500);
  await p.screenshot({ path: OUT + '/05-joined.png' });
  const log = [];
  for (let i = 0; i < ROLLS; i++) {
    // wait until roll is possible or an action is pending
    await p.waitForFunction(() => { const r = document.querySelector('#roll'); return document.querySelector('.card.hot') || (r && !r.disabled); }, null, { timeout: 30000 });
    const hot = await p.$('.card.hot');
    if (hot) {
      const title = await p.textContent('.card.hot .ptitle');
      log.push('pending: ' + title);
      const en = async s => { const h = await p.$(s); return h && !(await h.isDisabled()) ? h : null; };
      const pick = (await en('.card.hot [data-act="payDebt"]')) || (await en('.card.hot [data-act="buy"]')) || (await en('.card.hot [data-act="takeover"]')) || (await p.$('.card.hot [data-act="settleRent"]')) || (await p.$('.card.hot [data-act="settleBank"]')) || (await p.$('.card.hot [data-act="settleNone"]'));
      if (/Fly/.test(title) && !(await p.$('.card.hot .warn'))) { await p.click('.tile[data-i="29"]'); await p.waitForTimeout(200); await p.screenshot({ path: OUT + `/fly-${i}.png` }); await click('[data-act="fly"]'); }
      else if (pick) await click('.card.hot [data-act="' + (await pick.getAttribute('data-act')) + '"]' + ((await pick.getAttribute('data-arg')) ? `[data-arg="${await pick.getAttribute('data-arg')}"]` : ''));
      else await click('[data-act="pass"]');
      await p.screenshot({ path: OUT + `/after-action-${i}.png` });
      continue;
    }
    await p.click('#roll');
    // dismiss any card / wheel modal(s)
    for (let k = 0; k < 40; k++) {
      await p.waitForTimeout(400);
      const m = await p.$('.modal.on [data-m="ok"]');
      if (m && await m.isVisible()) { const t = await p.textContent('.modal.on .mbox'); log.push('modal: ' + t.replace(/\s+/g, ' ').slice(0, 90)); await p.screenshot({ path: OUT + `/modal-${i}-${k}.png` }); await m.click(); continue; }
      const rb = await p.textContent('#roll').catch(() => '');
      if (rb !== '…' && !(await p.$('.modal.on'))) break;
    }
    log.push(`roll ${i}: ` + (await p.textContent('#status')));
    await p.screenshot({ path: OUT + `/roll-${i}.png` });
    await p.waitForTimeout(2100); // cooldown
  }
  await p.screenshot({ path: OUT + '/99-final.png' });
  console.log(log.join('\n'));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
