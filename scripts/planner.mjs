// 일상툴 게시 계획 (매일 1회 실행). 우선순위:
//  ① 앱 개선: 일상툴 홈의 도구 설명이 바뀌거나 새 도구가 생기면 → 그 도구 글
//  ② 특별한 달: data/calendar.json 날짜가 되면 → 해당 도구 글 (종합소득세의 달 등)
//  ③ 월 1회: 그달에 ①·②로 올라간 일상툴 글이 없으면 20일에 → "{m}월의 ○○" 글 (가장 오래 안 올린 도구부터)
// 글은 홈 설명·일정표에 적힌 사실만으로 만든다 (AI 호출 없음). Day & Sound 글은 따로(daysound.mjs).

import fs from 'node:fs/promises';
import { fetchHome, loadMeta, makeToolPost, kstNow } from './toolpost.mjs';

const env = process.env;
const STATE = 'data/state.json';
const posts = JSON.parse(await fs.readFile('posts.json', 'utf8'));
const meta = await loadMeta();
const cal = JSON.parse(await fs.readFile('data/calendar.json', 'utf8')).events;
const state = JSON.parse(await fs.readFile(STATE, 'utf8').catch(() => '{}'));
state.snapshot ??= {}; state.done ??= [];

const now = kstNow();
const today = now.toISOString().slice(0, 10);
const month = today.slice(0, 7);
const m = Number(today.slice(5, 7));
// 게시 시각: 오늘 12:30 (이미 지났으면 1시간 뒤)
const at = (() => {
  const noon = `${today}T12:30:00+09:00`;
  if (Date.parse(noon) > Date.now() + 20 * 60e3) return noon;
  const t = new Date(Date.now() + 9 * 3600e3 + 60 * 60e3);
  return `${t.toISOString().slice(0, 16)}:00+09:00`;
})();

const tools = await fetchHome();
const bySlug = Object.fromEntries(tools.map((t) => [t.slug, t]));
const firstSentence = (s, n = 40) => (s.split(/(?<=[.다요])\s/)[0] || s).slice(0, n);
const out = [];

// 메타가 없는 새 도구용 기본값 (색은 이름으로 정해 늘 같은 색)
const fallbackMeta = (t) => {
  const pal = [['#1c2a3a', '#f2efe8', '#c9a96e'], ['#26302b', '#eae6dc', '#b8c4a0'], ['#4a1f2d', '#f5ece6', '#e3b7a0'], ['#10343b', '#e8f1f0', '#7fc6bd']];
  const [bg, ink, acc] = pal[[...t.slug].reduce((a, c) => a + c.charCodeAt(0), 0) % pal.length];
  return { colors: { bg, ink, acc }, fig: '무료', figl: '회원가입 없이', hashtags: ['#일상툴', '#무료툴', '#생활꿀팁', '#업무꿀팁', '#자영업자'], topic: '생활꿀팁', monthly: '{m}월에 써 보세요', launch: { points: [t.cat, '회원가입 없이', '무료'] } };
};

// ① 앱 개선 감지
const first = Object.keys(state.snapshot).length === 0;
for (const t of tools) {
  const prev = state.snapshot[t.slug];
  state.snapshot[t.slug] = t.desc;
  if (first || prev === t.desc) continue;
  const mt = meta[t.slug] || fallbackMeta(t);
  const isNew = prev === undefined;
  const headline = isNew ? `새 도구: ${t.name}` : `${t.name}, 새 기준 반영`;
  out.push(makeToolPost({
    tool: t, meta: mt, at, kind: isNew ? 'new' : 'update', posts: [...posts, ...out],
    c: {
      headline, sub: firstSentence(t.desc), points: mt.launch.points,
      threads: `${isNew ? '일상툴에 새 도구가 생겼어요' : `일상툴 「${t.name}」이 업데이트됐어요`}.\n\n${t.desc}\n\n${isNew ? '회원가입 없이 무료로 써 보세요.' : '바뀐 기준으로 바로 계산해 보세요.'}`,
      caption: `${headline}\n\n${t.desc}\n\n👉 프로필 링크에서 무료로 써보세요`,
    },
  }));
  console.log(`① 앱 개선: ${t.slug} (${isNew ? '새 도구' : '설명 변경'})`);
}

// ② 특별한 달 (지난 3일 이내 놓친 것까지)
for (const e of cal) {
  if (state.done.includes(e.id) || e.date > today) continue;
  if ((Date.parse(today) - Date.parse(e.date)) / 864e5 > 3) { state.done.push(e.id); continue; }
  const t = bySlug[e.slug]; if (!t) continue;
  out.push(makeToolPost({ tool: t, meta: meta[e.slug] || fallbackMeta(t), at, kind: 'special', posts: [...posts, ...out], c: e }));
  state.done.push(e.id);
  console.log(`② 특별한 달: ${e.id}`);
}

// ③ 월 1회 (20일 이후, 그달 일상툴 글이 없을 때)
const toolPostThisMonth = [...posts, ...out].some((p) => p.tool && p.type !== 'launch' && String(p.scheduled_at).startsWith(month));
if (!toolPostThisMonth && Number(today.slice(8, 10)) >= 20 && state.monthly !== month) {
  const last = (slug) => Math.max(0, ...posts.filter((p) => p.tool === slug).map((p) => Date.parse(p.scheduled_at)));
  const t = [...tools].filter((x) => meta[x.slug]).sort((a, b) => last(a.slug) - last(b.slug))[0];
  if (t) {
    const mt = meta[t.slug];
    const headline = mt.monthly.replace('{m}', m);
    out.push(makeToolPost({
      tool: t, meta: mt, at, kind: 'monthly', posts: [...posts, ...out],
      c: {
        headline, sub: firstSentence(t.desc), points: mt.launch.points,
        threads: `${headline}\n\n${t.desc}\n\n회원가입 없이 무료로 쓸 수 있어요.`,
        caption: `${headline}\n\n${mt.launch.points.map((x) => `✔ ${x}`).join('\n')}\n\n👉 프로필 링크에서 무료로 써보세요`,
      },
    }));
    state.monthly = month;
    console.log(`③ 월 1회: ${t.slug}`);
  }
}

if (env.DRY_RUN === 'true') { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
await fs.writeFile(STATE, JSON.stringify(state, null, 2) + '\n');
if (out.length) await fs.writeFile('posts.json', JSON.stringify([...posts, ...out], null, 2) + '\n');
console.log(out.length ? `✅ 새 글 ${out.length}개 (${at})` : '오늘 올릴 일상툴 글 없음');
if (env.GITHUB_OUTPUT) await fs.appendFile(env.GITHUB_OUTPUT, `new=${out.length ? 'true' : 'false'}\n`);
