// Icon-only buttons must have their icon in the exact middle (the owner,
// 06.12.2026: «всегда центрировать»). Runs against the demo server:
//   (cd backend && python -m crm.server --demo) &
//   node web/scripts/check-icon-centering.cjs [http://localhost:8080]
// Prints every icon-only button / link whose icon is more than 1 px off,
// on a phone and a computer width, in every skin. Exit code 1 if any.
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/opt/node22/lib/node_modules/playwright'));
}
const BASE = process.argv[2] || 'http://localhost:8080';
const pages = ['/', '/orders', '/orders/N6', '/orders/N9', '/shipments', '/balance', '/finance', '/settings', '/notifications', '/showcase'];
(async () => {
  const b = await chromium.launch();
  const found = new Map();
  for (const [w, h, mobile] of [[400, 860, true], [1280, 860, false]]) {
    for (const skin of ['standard', 'minimal', 'sport']) {
      const p = await b.newPage({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
      await p.goto(BASE + '/');
      await p.waitForTimeout(1500);
      if (await p.getByText('Администратор').count()) { await p.getByText('Администратор').click(); await p.waitForTimeout(1200); }
      await p.evaluate((s) => { try { localStorage.setItem('crm-skin', s); } catch {} if (s === 'standard') delete document.documentElement.dataset.skin; else document.documentElement.dataset.skin = s; }, skin);
      for (const path of pages) {
        await p.goto(BASE + '/#' + path);
        await p.evaluate((s) => { if (s === 'standard') delete document.documentElement.dataset.skin; else document.documentElement.dataset.skin = s; }, skin);
        await p.waitForTimeout(1200);
        const bad = await p.evaluate(() => {
          const out = [];
          for (const el of document.querySelectorAll('button, a, [role=button]')) {
            const svgs = el.querySelectorAll(':scope > svg, :scope > span > svg');
            const text = (el.innerText || '').replace(/\s/g, '');
            if (svgs.length !== 1 || text.replace(/\d+\+?/, '').length) continue; // icon only (a badge number allowed)
            const r = el.getBoundingClientRect(), s = svgs[0].getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const dx = (s.left + s.width / 2) - (r.left + r.width / 2), dy = (s.top + s.height / 2) - (r.top + r.height / 2);
            if (Math.abs(dx) > 1 || Math.abs(dy) > 1) out.push(`${el.className || el.tagName} [${el.getAttribute('aria-label') || ''}] dx=${dx.toFixed(1)} dy=${dy.toFixed(1)} box=${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
          }
          return out;
        });
        for (const x of bad) { const k = x.replace(/ dx=.*/, ''); if (!found.has(k)) found.set(k, `${w}px ${skin} ${path}: ${x}`); }
      }
      await p.close();
    }
  }
  console.log([...found.values()].join('\n') || 'all centred');
  await b.close();
  if (found.size) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
