// 🖥️ דפדפן מלא: כרום אמיתי (עם JavaScript ועוגיות) שרץ כאן, ומקבל פקודות מהאתר דרך הבוט.
import { chromium } from 'playwright-core';
import fs from 'fs';
import crypto from 'crypto';

const cp = (() => { try { return JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).client_payload || {}; } catch { return {}; } })();
const GAS = cp.callback || process.env.GAS_URL, KEY = cp.key || process.env.BOT_KEY;
const RUN_MS = 330 * 60 * 1000, t0 = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function api(body) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(GAS, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(Object.assign({ key: KEY }, body)) });
      return JSON.parse(await r.text());
    } catch (e) { await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
  return {};
}
const xor = buf => { const b = Buffer.from(buf); for (let i = 0; i < b.length; i++) b[i] ^= 0x5A; return b.toString('base64'); };

const ctx = await chromium.launchPersistentContext('profile', {
  channel: process.env.RB_CHANNEL === undefined ? 'chrome' : (process.env.RB_CHANNEL || undefined), headless: !!process.env.RB_HEADLESS, viewport: { width: 1000, height: 700 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem',
  executablePath: process.env.RB_EXEC || undefined,
  proxy: process.env.WARP === '1' ? { server: 'socks5://127.0.0.1:40000' } : undefined,
  args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check']
});
let page = ctx.pages()[0] || await ctx.newPage();
ctx.on('page', p => { page = p; });          // חלון חדש (קישור עם target) – עוברים אליו
await page.goto('https://www.google.com/', { timeout: 30000 }).catch(() => {});

let lastHash = '', lastShot = 0, size = { w: 1000, h: 700 };
async function shot(force) {
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 10000 });
    const h = crypto.createHash('md5').update(buf).digest('hex');
    if (!force && h === lastHash) return;
    lastHash = h; lastShot = Date.now();
    await api({ action: 'rbShot', x: xor(buf), url: page.url(), title: await page.title().catch(() => ''), w: size.w, h: size.h });
  } catch (e) { log('shot', e.message); }
}
async function run(c) {
  const X = v => Math.round(v * size.w), Y = v => Math.round(v * size.h);
  switch (c.t) {
    case 'goto': {
      let u = String(c.url || '').trim(); if (!u) return;
      if (!/^https?:\/\//i.test(u)) u = /\s/.test(u) || !/\./.test(u) ? 'https://www.google.com/search?q=' + encodeURIComponent(u) : 'https://' + u;
      await page.goto(u, { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(e => log('goto', e.message)); break;
    }
    case 'click': await page.mouse.click(X(c.x), Y(c.y)); break;
    case 'dbl': await page.mouse.dblclick(X(c.x), Y(c.y)); break;
    case 'type': await page.keyboard.type(String(c.text || ''), { delay: 10 }); break;
    case 'key': await page.keyboard.press(String(c.key || 'Enter')).catch(() => {}); break;
    case 'scroll': await page.mouse.move(X(c.x ?? 0.5), Y(c.y ?? 0.5)); await page.mouse.wheel(0, Number(c.dy) || 400); break;
    case 'back': await page.goBack({ timeout: 15000 }).catch(() => {}); break;
    case 'fwd': await page.goForward({ timeout: 15000 }).catch(() => {}); break;
    case 'reload': await page.reload({ timeout: 20000 }).catch(() => {}); break;
  }
}

log('ready');
while (Date.now() - t0 < RUN_MS) {
  const r = await api({ action: 'rbPoll' });
  if (r.stop) { log('stop'); break; }
  if (r.size && (r.size.w !== size.w || r.size.h !== size.h)) { size = r.size; await page.setViewportSize({ width: size.w, height: size.h }).catch(() => {}); }
  for (const c of r.cmds || []) { try { await run(c); } catch (e) { log('cmd', c.t, e.message); } }
  if ((r.cmds || []).length) { await page.waitForTimeout(400); await shot(true); }
  else if (r.active && Date.now() - lastShot > 1200) await shot(false);
  else if (!r.active && Date.now() - lastShot > 15000) await shot(false);
  await new Promise(res => setTimeout(res, r.active ? 350 : 2000));
}
await ctx.close().catch(() => {});
log('bye');
process.exit(0);
