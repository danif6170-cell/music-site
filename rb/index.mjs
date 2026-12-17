// 🖥️ דפדפן מלא: כרום אמיתי (עם JavaScript ועוגיות) שרץ כאן, ומקבל פקודות מהאתר דרך הבוט.
import { chromium } from 'playwright-core';
import { PlaywrightBlocker } from '@ghostery/adblocker-playwright';
import fs from 'fs';
import crypto from 'crypto';
import { spawn } from 'child_process';
import path from 'path';

const cp = (() => { try { return JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).client_payload || {}; } catch { return {}; } })();
const GAS = cp.callback || process.env.GAS_URL, KEY = cp.key || process.env.BOT_KEY, UID = String(cp.uid || '');
const RUN_MS = 330 * 60 * 1000, t0 = Date.now();
// 🔒 המאגר ציבורי – בלוג לא נכתבות כתובות אתרים
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a.map(x => String(x).replace(/https?:\/\/\S+|www\.\S+/g, '<link>')));

async function api(body) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(GAS, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(Object.assign({ key: KEY, uid: UID }, body)) });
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
  ignoreDefaultArgs: ['--mute-audio'],
  args: ['--disable-blink-features=AutomationControlled', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check']
});
// 🚫 חוסם פרסומות (כולל פרסומות וידאו לפני הסרטון)
let blocker = null;
try { blocker = await PlaywrightBlocker.fromPrebuiltAdsAndTracking(fetch); log('adblock on'); } catch (e) { log('adblock', e.message); }
const guard = p => { if (blocker) blocker.enableBlockingInPage(p).catch(() => {}); };
let page = ctx.pages()[0] || await ctx.newPage();
ctx.pages().forEach(guard);
ctx.on('page', p => { guard(p); page = p; });          // חלון חדש (קישור עם target) – עוברים אליו

// 🛡️ סינון: כל מעבר דף נבדק מול הבוט; דף חסום מוחלף מיד בהודעה. ברמה מחמירה – תמונות מטושטשות.
let LVL = 0;
const BLOCK_HTML = r => '<html dir="rtl"><body style="font-family:Arial;background:#fff3f3;display:grid;place-items:center;height:95vh;margin:0"><div style="text-align:center"><div style="font-size:70px">🛡️</div><h2>הדף נחסם</h2><p style="font-size:18px">' + String(r).replace(/[<>&]/g, '') + '</p></div></body></html>';
const BLUR_CSS = 'img,picture,svg image,[style*="background-image"],canvas{filter:blur(28px) grayscale(1)!important}';
async function guardNav(p, f) {
  if (f !== p.mainFrame()) return;
  const u = f.url(); if (!/^https?:/i.test(u)) return;
  const r = await api({ action: 'rbCheck', url: u });
  if (typeof r.lvl === 'number') LVL = r.lvl;
  if (r.block) { log('blocked', u); await p.goto('about:blank').catch(() => {}); await p.setContent(BLOCK_HTML(r.block)).catch(() => {}); return; }
  if (r.safe) { await p.goto(r.safe).catch(() => {}); return; }
}
const hook = p => {
  p.on('framenavigated', f => guardNav(p, f).catch(() => {}));
  p.on('load', () => { if (LVL >= 2) p.addStyleTag({ content: BLUR_CSS }).catch(() => {}); });
};
ctx.pages().forEach(hook); ctx.on('page', hook);
await page.goto('https://www.google.com/', { timeout: 30000 }).catch(() => {});

let lastHash = '', lastShot = 0, size = { w: 1000, h: 700 };
async function shot(force) {
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 10000 });
    const h = crypto.createHash('md5').update(buf).digest('hex');
    if (!force && h === lastHash) return;
    lastHash = h; lastShot = Date.now();
    const rr = await api({ action: 'rbShot', x: xor(buf), url: page.url(), title: await page.title().catch(() => ''), w: size.w, h: size.h });
    if (rr && rr.block) { lastHash = ''; await page.goto('about:blank').catch(() => {}); await page.setContent(BLOCK_HTML(rr.block)).catch(() => {}); }
  } catch (e) { log('shot', e.message); }
}
async function run(c) {
  const X = v => Math.round(v * size.w), Y = v => Math.round(v * size.h);
  switch (c.t) {
    case 'goto': { focused = false;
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
    case 'vfocus': focused = c.on !== false; if (!(await focusVideo(focused))) focused = false; break;
  }
}

// 📺 "רק הסרטון": מוצאים את הסרטון הגדול בכתבה (גם בתוך iframe), מגדילים אותו על כל המסך ומפעילים
const FOCUS_CSS = 'position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;z-index:2147483647!important;background:#000!important;margin:0!important;transform:none!important;border:0!important';
async function focusVideo(on) {
  let best = null;
  for (const f of page.frames()) {
    const a = await f.evaluate(() => {
      let m = 0;
      for (const v of document.querySelectorAll('video')) { const r = v.getBoundingClientRect(); m = Math.max(m, (r.width * r.height) || (v.videoWidth ? 1 : 0)); }
      return m;
    }).catch(() => 0);
    if (a && (!best || a > best.a)) best = { f, a };
  }
  if (!best) return false;
  const apply = ([on, css]) => {
    const vs = [...document.querySelectorAll('video')].sort((a, b) => { const A = a.getBoundingClientRect(), B = b.getBoundingClientRect(); return B.width * B.height - A.width * A.height; });
    const v = vs[0]; if (!v) return;
    if (on) {
      if (!v.dataset.rbOld) v.dataset.rbOld = v.getAttribute('style') || '';
      v.setAttribute('style', css + ';object-fit:contain!important');
      v.muted = false; v.volume = 1; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      document.documentElement.style.overflow = 'hidden';
    } else if (v.dataset.rbOld !== undefined) { v.setAttribute('style', v.dataset.rbOld); delete v.dataset.rbOld; document.documentElement.style.overflow = ''; }
  };
  await best.f.evaluate(apply, [on, FOCUS_CSS]).catch(e => log('focus', e.message));
  // אם הסרטון בתוך iframe – מגדילים גם את ה-iframe בכל השרשרת עד הדף הראשי
  let f = best.f;
  while (f.parentFrame()) {
    const el = await f.frameElement().catch(() => null); if (!el) break;
    await el.evaluate((e, [on, css]) => {
      if (on) { if (e.dataset.rbOld === undefined) e.dataset.rbOld = e.getAttribute('style') || ''; e.setAttribute('style', css); e.ownerDocument.documentElement.style.overflow = 'hidden'; }
      else if (e.dataset.rbOld !== undefined) { e.setAttribute('style', e.dataset.rbOld); delete e.dataset.rbOld; e.ownerDocument.documentElement.style.overflow = ''; }
    }, [on, FOCUS_CSS]).catch(() => {});
    f = f.parentFrame();
  }
  return true;
}
let focused = false;

// 🎬 וידאו + קול: מקליטים את המסך (Xvfb) ואת הקול (PulseAudio) לקטעי HLS ושולחים דרך הבוט
let vid = null, vid0geom = null;
// איפה בדיוק נמצא תוכן הדף על המסך (בלי סרגלי הכרום)
async function pageGeom() {
  // צובעים לרגע את כל הדף בצבע מיוחד, מצלמים את המסך ומוצאים בדיוק איפה הוא
  const W = 1400, H = 1000;
  try {
    await page.evaluate(() => { const d = document.createElement('div'); d.id = '__rbmark'; d.style.cssText = 'position:fixed;inset:0;background:rgb(1,254,2);z-index:2147483647'; document.documentElement.appendChild(d); });
    await page.waitForTimeout(250);
    const { execFileSync } = await import('child_process');
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-video_size', W + 'x' + H, '-i', process.env.DISPLAY || ':99', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 10e6 });
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      if (raw[i] < 12 && raw[i + 1] > 240 && raw[i + 2] < 14) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 > x0 + 100) return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  } catch (e) { log('geom', e.message); }
  finally { await page.evaluate(() => document.getElementById('__rbmark')?.remove()).catch(() => {}); }
  return null;
}
function stopVideo() { if (vid) { try { vid.ff.kill('SIGKILL'); } catch {} vid.stop = true; vid = null; } }
function startVideo(rid) {
  stopVideo();
  const dir = fs.mkdtempSync('/tmp/rbv-');
  const g = vid0geom || { x: 0, y: 0, w: 0, h: 0 };
  const args = ['-loglevel', 'error', '-thread_queue_size', '512', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', '20'];
  if (g.w > 100) args.push('-video_size', (g.w & ~1) + 'x' + (g.h & ~1));
  args.push('-i', (process.env.DISPLAY || ':99') + (g.w > 100 ? '+' + g.x + ',' + g.y : ''));
  if (process.env.PULSE_OK === '1') args.push('-thread_queue_size', '512', '-f', 'pulse', '-i', 'vs.monitor');
  args.push('-vf', 'scale=960:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '40',
            '-b:v', '900k', '-maxrate', '1200k', '-bufsize', '2400k');
  if (process.env.PULSE_OK === '1') args.push('-c:a', 'aac', '-b:a', '96k', '-ac', '2');
  args.push('-f', 'hls', '-hls_time', '2', '-hls_list_size', '8', '-hls_flags', 'delete_segments+independent_segments',
            '-hls_segment_filename', path.join(dir, 's%05d.ts'), path.join(dir, 'v.m3u8'));
  const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'inherit'] });
  const me = { rid, ff, dir, sent: new Set(), stop: false };
  vid = me;
  log('video start', rid);
  (async () => {
    while (!me.stop) {
      await new Promise(r => setTimeout(r, 500));
      let pl = ''; try { pl = fs.readFileSync(path.join(dir, 'v.m3u8'), 'utf8'); } catch { continue; }
      const lines = pl.split('\n'); let dur = 2;
      for (const l of lines) {
        if (l.startsWith('#EXTINF:')) { dur = parseFloat(l.slice(8)) || 2; continue; }
        const m = /^s(\d+)\.ts$/.exec(l.trim()); if (!m || me.sent.has(m[1])) continue;
        me.sent.add(m[1]);
        let buf; try { buf = fs.readFileSync(path.join(dir, l.trim())); } catch { continue; }
        const r = await api({ action: 'relaySeg', rid, n: Number(m[1]), dur, x: xor(buf) });
        if (r.stop) { log('video stop'); if (vid === me) stopVideo(); else me.stop = true; break; }
      }
    }
  })();
}

log('ready');
while (Date.now() - t0 < RUN_MS) {
  const r = await api({ action: 'rbPoll' });
  if (r.stop) { log('stop'); break; }
  if (typeof r.lvl === 'number' && r.lvl !== LVL) { LVL = r.lvl; if (LVL >= 2) page.addStyleTag({ content: BLUR_CSS }).catch(() => {}); }
  if (r.vrid && (!vid || vid.rid !== r.vrid) && !(globalThis.doneV || new Set()).has(r.vrid)) { (globalThis.doneV = globalThis.doneV || new Set()).add(r.vrid); vid0geom = await pageGeom(); log('geom', JSON.stringify(vid0geom)); if (!focused) focused = await focusVideo(true); startVideo(r.vrid); }
  if (r.size && (r.size.w !== size.w || r.size.h !== size.h)) { size = r.size; await page.setViewportSize({ width: size.w, height: size.h }).catch(() => {}); }
  for (const c of r.cmds || []) { try { await run(c); } catch (e) { log('cmd', c.t, e.message); } }
  if ((r.cmds || []).length) { await page.waitForTimeout(400); await shot(true); }
  else if (r.active && Date.now() - lastShot > 1200) await shot(false);
  else if (!r.active && Date.now() - lastShot > 15000) await shot(false);
  await new Promise(res => setTimeout(res, r.active ? 350 : 2000));
}
stopVideo();
await ctx.close().catch(() => {});
log('bye');
process.exit(0);
