// 일상툴 도구 게시글 공통 모듈: 홈 화면 읽기 + 도구 게시글(카드 X) 만들기
import fs from 'node:fs/promises';

export const HOME = 'https://ilsangtool.github.io/tools/';
export const LAYOUTS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'];

const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/⁠/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

// 일상툴 홈 화면(index.html)에서 도구 목록을 화면 순서대로 읽는다
export function parseHome(html) {
  const tools = [];
  for (const g of html.matchAll(/<section class="grp" data-g="([^"]+)">([\s\S]*?)<\/section>/g)) {
    for (const a of g[2].matchAll(/<a class="tool" href="([^"]+)"[^>]*>[\s\S]*?<span class="tx"><b>([\s\S]*?)<\/b><span>([\s\S]*?)<\/span><\/span>/g)) {
      const slug = a[1].replace(/\/$/, '');
      tools.push({ slug, url: HOME + a[1], name: clean(a[2]), desc: clean(a[3]), cat: clean(g[1]) });
    }
  }
  return tools;
}

export async function fetchHome() {
  const res = await fetch(HOME, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`일상툴 홈을 읽지 못했습니다 (${res.status})`);
  return parseHome(await res.text());
}

export async function loadMeta() {
  return JSON.parse(await fs.readFile('data/tools.json', 'utf8')).tools;
}

// 같은 도구라도 게시물마다 디자인이 겹치지 않게: 그 도구가 아직 안 쓴 (레이아웃, 반전) 조합을 고름
export function pickDesign(posts, slug, preferred) {
  const used = new Set(posts.filter((p) => p.tool === slug && p.card?.design === 'X')
    .map((p) => `${p.card.layout}${p.card.invert ? '-i' : ''}`));
  const order = preferred ? [preferred, ...LAYOUTS.filter((l) => l !== preferred)] : LAYOUTS;
  for (const inv of [false, true]) for (const l of order) if (!used.has(`${l}${inv ? '-i' : ''}`)) return { layout: l, invert: inv };
  const n = used.size; return { layout: LAYOUTS[n % 6], invert: Math.floor(n / 6) % 2 === 1 };
}

// 게시글 만들기: tool = 홈에서 읽은 도구, meta = data/tools.json 항목, c = 문구
export function makeToolPost({ tool, meta, c, at, kind, posts }) {
  const d = pickDesign(posts, tool.slug, c.layout);
  const colors = d.invert ? { bg: meta.colors.ink, ink: meta.colors.bg, acc: meta.colors.acc } : meta.colors;
  const id = `${at.slice(0, 10)}-${tool.slug}-${kind}`;
  const tags = (c.hashtags || meta.hashtags || []).slice(0, 5);   // 인스타 해시태그 한도 5개
  return {
    id,
    scheduled_at: at,
    app: tool.name,
    tool: tool.slug,
    type: kind,
    platforms: ['threads', 'instagram'],
    threads_text: c.threads,
    threads_topic: c.topic || meta.topic,
    instagram_caption: `${c.caption}\n\n${tags.join(' ')}`,
    link: tool.url,
    images: [`${id}.jpg`],
    card: {
      design: 'X', layout: d.layout, invert: d.invert, serif: !!meta.serif, colors,
      fig: c.fig || meta.fig, figl: c.figl || meta.figl,
      headline: c.headline, sub: c.sub, points: c.points, app: tool.name, cat: tool.cat,
    },
  };
}

export const kstNow = () => new Date(Date.now() + 9 * 3600e3);
export const kstStamp = (d = kstNow()) => `${d.toISOString().slice(0, 16)}:00+09:00`;
