// Busca os últimos posts da conta profissional do Instagram e salva:
//   - instagram.json (dados dos posts)
//   - instagram-img/<id>.jpg (imagens, porque os links do Instagram expiram)
// Requer Node 20+ e a variável de ambiente IG_TOKEN.

import { mkdir, readdir, rm, writeFile, access } from 'node:fs/promises';

const TOKEN = process.env.IG_TOKEN;
const LIMIT = 12;
// Login unificado (token de usuário do sistema): defina IG_USER_ID e o host é graph.facebook.com.
// Login do Instagram (token de 60 dias): deixe IG_USER_ID vazio e o host é graph.instagram.com.
const IG_USER_ID = process.env.IG_USER_ID;
const API = IG_USER_ID ? 'https://graph.facebook.com' : 'https://graph.instagram.com';
const IMG_DIR = 'instagram-img';

if (!TOKEN) {
  console.error('Falta o segredo IG_TOKEN. Veja o PASSO-A-PASSO.md.');
  process.exit(1);
}

async function getJson(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const msg = body.error ? `${body.error.message} (código ${body.error.code})` : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return body;
}

const exists = (p) => access(p).then(() => true, () => false);

// 1) Tenta renovar o token (vale +60 dias). Se falhar, segue com o token atual.
if (!IG_USER_ID) {
  try {
    const r = await getJson(`${API}/refresh_access_token?grant_type=ig_refresh_token&access_token=${TOKEN}`);
    console.log(`Token renovado. Validade informada: ${Math.round(r.expires_in / 86400)} dias.`);
  } catch (e) {
    console.warn(`Aviso: não foi possível renovar o token agora (${e.message}).`);
  }
}

// 2) Busca os posts
const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,username';
let media;
try {
  media = await getJson(`${API}/v26.0/${IG_USER_ID || 'me'}/media?fields=${fields}&limit=${LIMIT}&access_token=${TOKEN}`);
} catch (e) {
  console.error(`Erro ao buscar posts: ${e.message}`);
  console.error('Se o token expirou, gere outro no painel da Meta e atualize o segredo IG_TOKEN.');
  process.exit(1);
}

await mkdir(IMG_DIR, { recursive: true });

// 3) Baixa as imagens e monta a lista
const posts = [];
for (const m of media.data ?? []) {
  const src = m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url;
  if (!src) continue;
  const file = `${IMG_DIR}/${m.id}.jpg`;
  if (!(await exists(file))) {
    const img = await fetch(src);
    if (!img.ok) { console.warn(`Imagem do post ${m.id} não baixou (HTTP ${img.status}).`); continue; }
    await writeFile(file, Buffer.from(await img.arrayBuffer()));
  }
  posts.push({
    id: m.id,
    caption: (m.caption ?? '').trim(),
    type: m.media_type,
    image: file,
    permalink: m.permalink,
    timestamp: m.timestamp,
  });
}

if (!posts.length) {
  console.error('Nenhum post encontrado. Mantendo o instagram.json anterior.');
  process.exit(1);
}

// 4) Remove imagens de posts que saíram da lista
const keep = new Set(posts.map((p) => `${p.id}.jpg`));
for (const f of await readdir(IMG_DIR)) {
  if (f.endsWith('.jpg') && !keep.has(f)) await rm(`${IMG_DIR}/${f}`);
}

await writeFile(
  'instagram.json',
  JSON.stringify({ updated: new Date().toISOString(), username: media.data?.[0]?.username ?? '', posts }, null, 2) + '\n'
);
console.log(`Pronto: ${posts.length} posts salvos.`);
