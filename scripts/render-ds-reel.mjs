// Day & Sound 글을 곡이 흐르는 세로 릴스(MP4)로 만든다
// 대상: card.design === 'DS' 이고 audio(잘라 둔 음원 파일)가 있으며 아직 영상이 없는 글
// 화면은 templates/reel-ds.html을 프레임 단위로 캡처, 소리는 잘라 둔 음원(약 15초)을 그대로 넣음

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const posts = JSON.parse(await fs.readFile('posts.json', 'utf8'));
const template = await fs.readFile('templates/reel-ds.html', 'utf8');
const OUT = 'images';
const FPS = Number(process.env.REEL_FPS || 24);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const todo = posts.filter((p) => p.card?.design === 'DS' && p.video && p.audio && existsSync(p.audio) && !p.result && !existsSync(`${OUT}/${p.video}`));
if (!todo.length) { console.log('새로 만들 Day & Sound 릴스 없음'); process.exit(0); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
const write = (s, b) => new Promise((r) => (s.write(b) ? r() : s.once('drain', r)));

for (const p of todo) {
  const c = p.card, a = p.audio_info || {};
  const html = template
    .replaceAll('{{bg}}', esc(c.bg)).replaceAll('{{bg2}}', esc(c.bg2 || c.bg))
    .replaceAll('{{headline}}', esc(c.headline)).replaceAll('{{sub}}', esc(c.sub))
    .replace('{{clip}}', String(a.clip || 15)).replace('{{start}}', String(a.start || 0)).replace('{{total}}', String(a.total || 0));
  await page.setContent(html, { waitUntil: 'load', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
  const dur = await page.evaluate(() => window.DURATION);
  const file = `${OUT}/${p.video}`;
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-i', p.audio,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-g', String(FPS * 2),
    '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => ff.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg ${code}`)))));
  for (let i = 0; i < Math.round(dur * FPS); i++) {
    await page.evaluate((t) => window.render(t), i / FPS);
    await write(ff.stdin, await page.screenshot({ type: 'jpeg', quality: 90 }));
  }
  ff.stdin.end(); await done;
  console.log(`🎵 ${file} (${dur}초, 곡 ${a.start}초 지점부터)`);
}
await browser.close();
