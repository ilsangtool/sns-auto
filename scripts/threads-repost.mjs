// 스레드 게시물 다시 올리기: 본문에 눌리지 않는 링크 줄이 들어간 기존 이미지 글을
// ① 깨끗한 본문으로 새로 올리고 ② 링크 답글을 단 뒤 ③ 기존 글(과 기존 링크 답글)을 삭제한다.
// 새 글이 성공해야만 옛 글을 지우므로 중간에 실패해도 게시물이 사라지지 않는다. (스레드 API는 수정 기능이 없음)

import fs from 'node:fs/promises';
import { linkReply, labelFor } from './threads-link-reply.mjs';

const env = process.env;
const T = env.THREADS_ACCESS_TOKEN, U = env.THREADS_USER_ID || 'me';
const B = 'https://graph.threads.net/v1.0';
const IMG = (env.IMAGE_BASE_URL || '').replace(/\/$/, '');
const LIMIT = Number(env.LIMIT || 100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, params) {
  const qs = new URLSearchParams(params);
  const res = method === 'GET' || method === 'DELETE' ? await fetch(`${url}?${qs}`, { method }) : await fetch(url, { method, body: qs });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`[${res.status}] ${data.error?.message || JSON.stringify(data)}`);
  return data;
}

const posts = JSON.parse(await fs.readFile('posts.json', 'utf8'));

// 앞서 삭제 권한이 없어 남아 있던 옛 글부터 정리
for (const p of posts.filter((x) => x.result?.threads?.old_deleted === false)) {
  try {
    await call('DELETE', `${B}/${p.result.threads.old_id}`, { access_token: T });
    p.result.threads.old_deleted = true;
    await fs.writeFile('posts.json', JSON.stringify(posts, null, 2) + '\n');
    console.log(`🧹 ${p.id} 남아 있던 옛 글 삭제`);
  } catch (e) { console.log(`❌ ${p.id} 옛 글 삭제 실패: ${e.message}`); process.exitCode = 1; process.exit(); }
}
const todo = posts.filter((p) => p.result?.threads?.status === 'published' && !p.result.threads.reposted && (p.images || []).length && !p.video).slice(0, LIMIT);
console.log(`다시 올릴 대상 ${todo.length}개`);

let fail = false;
for (const p of todo) {
  const th = p.result.threads;
  try {
    // ① 새 글 (본문에 링크 없음)
    const params = { media_type: 'IMAGE', image_url: `${IMG}/${p.images[0]}`, text: p.threads_text, access_token: T };
    if (p.threads_topic) params.topic_tag = String(p.threads_topic).replace(/^#/, '');
    const { id: cid } = await call('POST', `${B}/${U}/threads`, params);
    for (let i = 0; i < 20; i++) {
      const s = await call('GET', `${B}/${cid}`, { fields: 'status', access_token: T });
      if (s.status === 'FINISHED') break;
      if (s.status === 'ERROR') throw new Error('새 글 처리 실패');
      await sleep(3000);
    }
    const newId = (await call('POST', `${B}/${U}/threads_publish`, { creation_id: cid, access_token: T })).id;
    // ② 링크 답글
    let reply = null;
    if (p.link) { await sleep(3000); reply = await linkReply(newId, p.link, labelFor(p)).catch((e) => { console.log(`   (링크 답글 실패: ${e.message})`); return null; }); }
    // ③ 기존 링크 답글·기존 글 삭제
    const old = th.id, oldReply = th.link_reply || p.threads_link_reply;
    if (oldReply) await call('DELETE', `${B}/${oldReply}`, { access_token: T }).catch((e) => console.log(`   (기존 답글 삭제 실패: ${e.message})`));
    let deleted = true;
    await call('DELETE', `${B}/${old}`, { access_token: T }).catch((e) => { deleted = false; console.log(`   ⚠️ 기존 글 삭제 실패: ${e.message}`); });
    p.result.threads = { status: 'published', id: newId, published_at: new Date().toISOString(), reposted: true, link_reply: reply, old_id: old, old_deleted: deleted };
    delete p.threads_link_reply;
    await fs.writeFile('posts.json', JSON.stringify(posts, null, 2) + '\n');
    console.log(`✅ ${p.id} 다시 올림${deleted ? ' · 기존 글 삭제' : ' · 기존 글은 남아 있음(삭제 권한 확인 필요)'}`);
    if (!deleted) { fail = true; break; }   // 삭제 권한이 없으면 중복이 생기지 않게 멈춤
    await sleep(8000);
  } catch (e) { console.log(`❌ ${p.id}: ${e.message}`); fail = true; break; }
}
if (fail) process.exitCode = 1;
