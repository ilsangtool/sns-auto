// 스레드 이미지·영상 게시물은 본문 링크가 눌리지 않음 → 게시물에 '링크 답글'(글만 있는 답글 + 링크 카드)을 단다
// 이미 올라간 게시물 중 아직 링크 답글이 없는 것에 단다. LIMIT로 개수 제한 가능. 결과는 posts.json의 result.threads.link_reply에 기록.

import fs from 'node:fs/promises';

const env = process.env;
const TOKEN = env.THREADS_ACCESS_TOKEN, USER = env.THREADS_USER_ID || 'me';
const BASE = 'https://graph.threads.net/v1.0';
const LIMIT = Number(env.LIMIT || 100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, params) {
  const qs = new URLSearchParams(params);
  const res = method === 'GET' ? await fetch(`${url}?${qs}`) : await fetch(url, { method, body: qs });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`[${res.status}] ${data.error?.message || JSON.stringify(data)}`);
  return data;
}

export async function linkReply(parentId, link, label) {
  const { id } = await call('POST', `${BASE}/${USER}/threads`, {
    media_type: 'TEXT', text: `${label}\n${link}`, link_attachment: link, reply_to_id: parentId, access_token: TOKEN,
  });
  for (let i = 0; i < 12; i++) {
    const s = await call('GET', `${BASE}/${id}`, { fields: 'status', access_token: TOKEN });
    if (s.status === 'FINISHED') break;
    if (s.status === 'ERROR') throw new Error('답글 처리 실패');
    await sleep(3000);
  }
  return (await call('POST', `${BASE}/${USER}/threads_publish`, { creation_id: id, access_token: TOKEN })).id;
}

export const labelFor = (p) => (p.youtube_id ? '🎧 유튜브에서 전곡 듣기' : `🔗 ${p.app} 바로 쓰기`);

if (import.meta.url === `file://${process.argv[1]}`) {
  const posts = JSON.parse(await fs.readFile('posts.json', 'utf8'));
  const todo = posts.filter((p) => p.link && p.result?.threads?.status === 'published' && p.result.threads.id && !p.result.threads.link_reply && !p.threads_link_reply
    && ((p.images || []).length || p.video)).slice(0, LIMIT);
  console.log(`링크 답글 대상 ${todo.length}개`);
  let fail = false;
  for (const p of todo) {
    try {
      p.result.threads.link_reply = await linkReply(p.result.threads.id, p.link, labelFor(p));
      console.log(`✅ ${p.id} 링크 답글 완료`);
      await fs.writeFile('posts.json', JSON.stringify(posts, null, 2) + '\n');
      await sleep(5000);
    } catch (e) { console.log(`❌ ${p.id}: ${e.message}`); fail = true; if (/permission|권한|scope/i.test(e.message)) break; }
  }
  if (fail) process.exitCode = 1;
}
