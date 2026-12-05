// 🖥️ דפדפן מלא: כרום אמיתי (עם JavaScript ועוגיות) שרץ כאן, ומקבל פקודות מהאתר דרך הבוט.
import { chromium } from 'playwright-core';
import fs from 'fs';
import crypto from 'crypto';
import { spawn } from 'child_process';
import path from 'path';

const cp = (() => { try { return JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).client_payload || {}; } catch { return {}; } })();
const GAS = cp.callback || process.env.GAS_URL, KEY = cp.key || process.env.BOT_KEY, UID = String(cp.uid || '');
const RUN_MS = 330 * 60 * 1000, t0 = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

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

// 🎬 וידאו + קול: מקליטים את המסך (Xvfb) ואת הקול (PulseAudio) לקטעי HLS ושולחים דרך הבוט
let vid = null;
function stopVideo() { if (vid) { try { vid.ff.kill('SIGKILL'); } catch {} vid.stop = true; vid = null; } }
function startVideo(rid) {
  stopVideo();
  const dir = fs.mkdtempSync('/tmp/rbv-');
  const args = ['-loglevel', 'error', '-f', 'x11grab', '-framerate', '15', '-i', process.env.DISPLAY || ':99'];
  if (process.env.PULSE_OK === '1') args.push('-f', 'pulse', '-i', 'vs.monitor');
  args.push('-vf', 'scale=960:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '30',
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
  if (r.vrid && (!vid || vid.rid !== r.vrid) && !(globalThis.doneV || new Set()).has(r.vrid)) { (globalThis.doneV = globalThis.doneV || new Set()).add(r.vrid); startVideo(r.vrid); }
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
