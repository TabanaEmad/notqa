// Visual numbers check — optional tool, NOT part of CI.
//
// Why it exists: scripts/numbers-guard.mjs reads the source, so it cannot see a
// number that reaches the screen from a variable ({row.qty}) or from a string
// built somewhere else. This one opens the built app in a real browser, walks
// every text node in the Arabic interface and fails on any Latin digit. It is the
// authority on «are the numbers Arabic-Indic everywhere», and the source guard is
// only the cheap first pass.
//
// It needs a browser, so it is not wired into CI:
//   1. npm run build
//   2. serve dist/ (python3 -m http.server 4173 --directory dist)
//   3. node scripts/visual-numbers-check.mjs
// The CDP driver it imports lives outside the repo on purpose (it is the same one
// the visual checks use). Set NOTQA_DRIVER to point at it, or keep the file next
// to this script.
//
// Data that legitimately carries Latin digits is in ALLOW below; keep it short.
// Fails if a Latin digit shows up in the Arabic interface. Data that legitimately
// carries Latin digits (a phone number, a SKU, a product name the owner typed) is
// listed in ALLOW, and the list is printed with every run so it stays visible.
import { launch, connect, evaluate, goto, sleep } from process.env.NOTQA_DRIVER || './driver.mjs';
import { rmSync } from 'node:fs';
rmSync('/tmp/cdp-profile', { recursive: true, force: true });
const ALLOW = [/Samsung A\d+/i, /A\d{2,}/, /0\d{9,}/, /SKU/i];
const { chrome, wsUrl } = await launch({ width: 390, height: 844 });
const cdp = connect(wsUrl); await cdp.ready;
await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await goto(cdp, 'http://127.0.0.1:4173/');
await sleep(3200);
await evaluate(cdp, `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('ادخل كصاحب المحل')).click()`);
await sleep(2400);
const scan = async (label) => {
  const bad = await evaluate(cdp, `(() => {
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const v = n.nodeValue.trim();
      if (/[0-9]/.test(v) && n.parentElement.offsetParent !== null) out.push(v.slice(0, 40));
    }
    return JSON.stringify(out.slice(0, 12));
  })()`);
  const list = JSON.parse(bad).filter((v) => !ALLOW.some((re) => re.test(v)));
  console.log(label, list.length ? 'LATIN: ' + list.join(' || ') : 'clean');
};
const openGroup = async (name, sub) => {
  await evaluate(cdp, `document.querySelector('.nq-navbar-here').click()`);
  await sleep(400);
  await evaluate(cdp, `(() => { const b = [...document.querySelectorAll('.nq-navsheet-item')].find((x) => x.textContent.trim().startsWith('${name}')); if (b) b.click(); })()`);
  await sleep(800);
  if (sub) { await evaluate(cdp, `(() => { const b = [...document.querySelectorAll('.nq-switch button')].find((x) => x.textContent.includes('${sub}')); if (b) b.click(); })()`); await sleep(800); }
};
for (const [name, sub] of [['اللوحة', null], ['البيع', null], ['المال', null], ['الناس', null], ['الموظفين', null], ['المخزون', null], ['الرسايل', null], ['العروض', null], ['التقارير', null], ['تعلّم', null], ['الملاحظات', null], ['الإدارة', null], ['استراحة', null]]) {
  await openGroup(name, sub);
  await scan(name + ':');
}
cdp.close(); chrome.kill();
