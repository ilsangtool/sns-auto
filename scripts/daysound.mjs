// Day & Sound 유튜브 채널의 '공개된' 새 영상을 찾아 같은 인스타·스레드 계정에 올릴 글을 만든다.
// - 유튜브 공개 피드(RSS)를 읽으므로 비공개 영상은 나오지 않는다 → 직접 공개 전환한 뒤에만 홍보됨
// - 글은 영상 제목·설명에서 만든다 (Claude API 사용 안 함)
// - 한 번 실행에 1개만, 같은 영상은 한 번만 (youtube_id로 중복 방지)

import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const env = process.env;
const config = JSON.parse(await fs.readFile('config.json', 'utf8'));
const DS = config.daysound || {};
if (DS.enabled === false) { console.log('Day & Sound 홍보 꺼짐'); process.exit(0); }

const posts = JSON.parse(await fs.readFile('posts.json', 'utf8'));
const DAY = 86400e3, KST = 9 * 3600e3;
const out = (k, v) => env.GITHUB_OUTPUT && fs.appendFile(env.GITHUB_OUTPUT, `${k}=${v}\n`);

// ───────── 1. 채널 ID ─────────
async function channelId() {
  if (DS.channel_id) return DS.channel_id;
  const html = await (await fetch(`https://www.youtube.com/${DS.handle || '@Mellow_rm'}`, { headers: { 'accept-language': 'ko' } })).text();
  const m = html.match(/"(?:channelId|externalId)":"(UC[\w-]{22})"/) || html.match(/channel\/(UC[\w-]{22})/);
  if (!m) throw new Error('유튜브 채널 ID를 찾지 못했습니다 (config.json daysound.channel_id에 직접 입력 가능)');
  return m[1];
}

// ───────── 2. 공개 영상 목록 ─────────
const dec = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const tag = (x, t) => dec((x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '').trim();

const cid = await channelId();
const xml = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${cid}`)).text();
const videos = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
  id: tag(e, 'yt:videoId'), title: tag(e, 'title'), published: tag(e, 'published'), desc: tag(e, 'media:description'),
})).filter((v) => v.id && !/점검|test/i.test(v.title));
console.log(`공개 영상 ${videos.length}개 확인`);

const done = new Set(posts.map((p) => p.youtube_id).filter(Boolean));
// 이미 홍보한 영상 중 가장 최근 업로드 시각 → 그 이후에 올라온 영상만 대상 (지난 영상은 다시 꺼내지 않음)
const since = Math.max(0, ...posts.map((p) => Date.parse(p.youtube_published || 0) || 0));
const fresh = videos
  .filter((v) => !done.has(v.id) && Date.parse(v.published) > since && Date.now() - Date.parse(v.published) < (DS.max_age_days || 30) * DAY)
  .sort((a, b) => Date.parse(a.published) - Date.parse(b.published));
// 처음 연결할 때는 가장 최근 영상 1개만, 이후엔 새 영상을 올라온 순서대로 하나씩
let pick = done.size === 0 ? fresh.slice(-1) : fresh.slice(0, 1);
// BACKFILL=true: 아직 안 올린 공개 영상 중 가장 최근 것 1개 (지난 영상 수동 게시용)
if (env.BACKFILL === 'true') pick = videos.filter((x) => !done.has(x.id)).sort((a, b) => Date.parse(b.published) - Date.parse(a.published)).slice(0, 1);
if (!pick.length) { console.log('새로 홍보할 영상 없음'); await out('new', 'false'); process.exit(0); }
const v = pick[0];

// ───────── 3. 제목·설명에서 문구 뽑기 ─────────
const EMOJI = /\p{Extended_Pictographic}️?/gu;
const hangul = (s) => (s.match(/[가-힣]/g) || []).length;
const durM = v.title.match(/\d+\s*(?:시간|분)|\d+\s*(?:Hours?|Min)/i);
const pieces = v.title
  .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
  .split(/\s*\|\s*|\s*\p{Extended_Pictographic}️?\s*/u)
  .map((s) => s.replace(EMOJI, '').replace(/\d+\s*(?:시간|분|Hours?|Min)\b/gi, '').replace(/\s+/g, ' ').trim())
  .map((s) => s.replace(/^[\s·,\-–]+|[\s·,\-–]+$/g, ''))
  .filter((s) => /[0-9A-Za-z가-힣]/.test(s));
const ranked = [...pieces].sort((a, b) => hangul(b) - hangul(a));   // 한글이 가장 많은 부분을 큰 제목으로
const head = (ranked[0] && hangul(ranked[0]) > 0 ? ranked[0] : pieces[0]) || v.title;
// 부제: 나머지 부분을 통째로 이어 붙이되 40자를 넘기지 않음 (단어 중간에서 자르지 않음)
const sub = pieces.filter((s) => s !== head).reduce((acc, s) => (acc && [...`${acc} · ${s}`].length > 40 ? acc : acc ? `${acc} · ${s}` : s), '');

const lines = v.desc.split('\n').map((s) => s.trim());
// 감성 문구: 설명에서 제목 다음 첫 한글 문단을 이어 붙여 첫 문장만 (줄바꿈으로 끊긴 문장도 이어짐)
const start = lines.findIndex((s) => s && s !== v.title && hangul(s) > 4 && !s.startsWith('#') && !s.startsWith('['));
const para = [];
for (let i = start; start >= 0 && i < lines.length && lines[i]; i++) para.push(lines[i]);
const mood = (para.join(' ').replace(EMOJI, '').replace(/\s+/g, ' ').trim().match(/^.*?[.!?요다](?=\s|$)/)?.[0]
  || para.join(' ').replace(EMOJI, '').trim() || '오늘 날씨에 어울리는 음악을 모았어요.').slice(0, 70);
const tagLine = lines.find((s) => s.startsWith('#')) || '';
const tags = [...new Set(tagLine.split(/\s+/).filter((t) => /^#[0-9A-Za-z가-힣]+$/.test(t)))].slice(0, 7);
if (!tags.some((t) => /dayandsound/i.test(t))) tags.push('#DayAndSound');


// ───────── 곡 미리듣기: Music 저장소가 보관한 음원에서 약 15초를 잘라 릴스로 ─────────
// Music 저장소는 업로드할 때 음원(audio.m4a)을 릴리스에 보관한다. 보관본이 없으면 이미지 글로 올린다.
async function previewAudio(videoId, outFile) {
  const token = env.MUSIC_TOKEN || env.GH_PAT;
  if (!token) return null;
  const gh = (u, accept = 'application/vnd.github+json') => fetch(`https://api.github.com${u}`, { headers: { Authorization: `Bearer ${token}`, Accept: accept } });
  const hist = await gh('/repos/ilsangtool/music/contents/state/history.json', 'application/vnd.github.raw');
  if (!hist.ok) { console.log(`(음원: Music 기록을 읽지 못함 ${hist.status} — 토큰에 music 저장소 읽기 권한 필요)`); return null; }
  const rec = (await hist.json()).find((r) => r.video_id === videoId && r.release);
  if (!rec) { console.log('(음원: 이 영상은 보관된 음원이 없음 → 이미지 글)'); return null; }
  const rel = await (await gh(`/repos/ilsangtool/music/releases/tags/${rec.release}`)).json();
  const asset = (rel.assets || []).find((a) => a.name === 'audio.m4a');
  if (!asset) return null;
  const res = await gh(`/repos/ilsangtool/music/releases/assets/${asset.id}`, 'application/octet-stream');
  if (!res.ok) return null;
  await fs.mkdir('work', { recursive: true });
  const full = 'work/full-audio.m4a';
  await fs.writeFile(full, Buffer.from(await res.arrayBuffer()));
  const total = Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', full]).toString()) || 0);
  const clip = 15, start = total > 180 ? 60 : Math.max(0, Math.floor(total / 4));   // 도입부를 지나 곡이 자리 잡은 지점
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(start), '-t', String(clip), '-i', full,
    '-af', `afade=t=in:d=1,afade=t=out:st=${clip - 2}:d=2`, '-c:a', 'aac', '-b:a', '160k', outFile]);
  await fs.rm(full, { force: true });
  console.log(`🎵 음원 미리듣기: ${start}초부터 ${clip}초`);
  return { clip, start, total };
}

// ───────── 4. 게시 시각 ─────────
// time: "now" → 영상이 공개되면 바로 게시 / "20:00" 같은 시각 → 다음 그 시각에 게시
let at;
if ((DS.time || 'now') === 'now') {
  const n = new Date(Date.now() + KST);
  at = () => `${n.toISOString().slice(0, 16)}:00+09:00`;
} else {
  const [hh, mm] = DS.time.split(':').map(Number);
  const taken = new Set(posts.map((p) => p.scheduled_at));
  let t = new Date(Date.now() + KST); t.setUTCHours(hh, mm, 0, 0);
  at = () => `${t.toISOString().slice(0, 10)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+09:00`;
  while (Date.parse(at()) < Date.now() + 30 * 60e3 || taken.has(at())) t = new Date(t.getTime() + DAY);
}

// ───────── 5. 글 만들기 ─────────
const id = `${at().slice(0, 10)}-daysound-${v.id}`;
const url = `https://youtu.be/${v.id}`;
const threads = `${mood}\n\n🎧 ${head}${sub ? `\n${sub}` : ''}\n\n전곡은 유튜브 Day & Sound 채널에서 들을 수 있어요.\n${url}`;
const post = {
  id,
  scheduled_at: at(),
  app: 'Day & Sound',
  type: '플레이리스트',
  youtube_id: v.id,
  youtube_published: v.published,
  platforms: ['threads', 'instagram'],
  threads_text: [...threads].slice(0, 500).join(''),
  instagram_caption: `${mood}\n\n🎧 ${head}${sub ? `\n${sub}` : ''}\n\n▶ 유튜브에서 'Day & Sound'를 검색해 전곡을 들어보세요\n\n${tags.join(' ')}`,
  link: url,
  images: [`${id}.jpg`],
  card: {
    design: 'DS', app: '오늘의 플레이리스트', cat: durM ? durM[0] : 'Playlist',
    headline: head, sub, mood,
    bg: `https://i.ytimg.com/vi/${v.id}/maxresdefault.jpg`, bg2: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
  },
};
const audioFile = `work/${id}.m4a`;
const info = await previewAudio(v.id, audioFile).catch((e) => { console.log(`(음원 처리 실패: ${e.message} → 이미지 글)`); return null; });
if (info) { post.video = `${id}.mp4`; post.audio = audioFile; post.audio_info = info; }
if (config.auto_approve === false) post.paused = true;

if (env.DRY_RUN === 'true') { console.log(JSON.stringify(post, null, 2)); process.exit(0); }
await fs.writeFile('posts.json', JSON.stringify([...posts, post], null, 2) + '\n');
console.log(`✅ Day & Sound 글 추가: ${post.scheduled_at}  ${head}`);
await out('new', 'true');
