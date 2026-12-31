/**
 * SoundCloud-подобный плеер: локальный сервер.
 * Отдаёт статику и проксирует SoundCloud API (у него нет CORS для браузера).
 * Зависимостей нет — только встроенные модули Node.js 18+.
 */
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// В некоторых сетях (в том числе российских провайдеров) IPv6 до SoundCloud
// не работает, и запросы сначала пытаются идти по нему — это лишние секунды.
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  /* старые версии Node */
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SC_HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
  Referer: 'https://soundcloud.com/',
  Origin: 'https://soundcloud.com',
};

/* ------------------------------------------------------------------ */
/* Ошибки                                                              */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Client ID: скрейпим публичный идентификатор из бандлов soundcloud.com */
/* ------------------------------------------------------------------ */

let clientId = process.env.SC_CLIENT_ID || null;
let clientIdFresh = Date.now();
const CLIENT_ID_TTL = 12 * 60 * 60 * 1000;
let refreshing = null;

const DATA_DIR = process.env.SC_DATA_DIR
  ? path.resolve(process.env.SC_DATA_DIR)
  : path.join(__dirname, 'data');
const CLIENT_ID_FILE = path.join(DATA_DIR, 'client-id.json');

/* ------------------------------------------------------------------ */
/* Мост в YouCord: состояние плеера для Discord Rich Presence          */
/* ------------------------------------------------------------------ */

// YouCord (демон) читает этот файл и показывает трек в статусе Discord.
// Путь общий и не зависит от папки установки приложения.
const NOW_PLAYING_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'YouCord',
);
const NOW_PLAYING_FILE = path.join(NOW_PLAYING_DIR, 'soundcloud-now.json');

let lastNowPlaying = { playing: false, updatedAt: Date.now() };

function writeNowPlayingFile(state) {
  // Атомарная запись: демон может читать файл в любой момент.
  return mkdir(NOW_PLAYING_DIR, { recursive: true })
    .then(() => {
      const tmp = `${NOW_PLAYING_FILE}.${process.pid}.tmp`;
      return writeFile(tmp, JSON.stringify(state), 'utf8').then(() => rename(tmp, NOW_PLAYING_FILE));
    })
    .catch(() => {
      /* мост не критичен для воспроизведения */
    });
}

function nowPlayingStopped() {
  lastNowPlaying = { playing: false, updatedAt: Date.now() };
  return writeNowPlayingFile(lastNowPlaying);
}

function clip(value, max) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
    : '';
}

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Приводит состояние от плеера к тому, что готов принять YouCord. */
function sanitizeNowPlaying(raw) {
  if (!raw || typeof raw !== 'object') return { playing: false, updatedAt: Date.now() };
  const title = clip(raw.title, 300);
  if (raw.playing !== true || !title) {
    return { playing: false, updatedAt: Date.now() };
  }
  return {
    app: 'soundcloud',
    playing: true,
    title,
    artist: clip(raw.artist, 200),
    album: clip(raw.album, 200),
    artwork: clip(raw.artwork, 2048),
    url: clip(raw.url, 2048),
    position: Math.max(0, Math.min(num(raw.position), 24 * 60 * 60)),
    duration: Math.max(0, Math.min(num(raw.duration), 24 * 60 * 60)),
    paused: raw.paused === true,
    updatedAt: Date.now(),
  };
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new HttpError(400, 'Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

// Если приложение закрыли, демон не должен держать трек вечно: пишем стоп.
process.on('exit', () => {
  try {
    mkdirSync(NOW_PLAYING_DIR, { recursive: true });
    writeFileSync(
      NOW_PLAYING_FILE,
      JSON.stringify({ playing: false, updatedAt: Date.now() }),
      'utf8',
    );
  } catch {
    /* не критично */
  }
});

const CLIENT_ID_TXT_CANDIDATES = [
  path.join(DATA_DIR, 'client_id.txt'),
  path.join(__dirname, 'client_id.txt'),
  path.join(process.cwd(), 'client_id.txt'),
];

// Если SoundCloud временно не отдаёт страницу — пробуем известные ключи.
const FALLBACK_CLIENT_IDS = (
  process.env.SC_CLIENT_ID_FALLBACKS ||
  'wxLlZcas4jKNLlZmdZi1Ujsn5eqAoikV'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function extractClientId(js) {
  const re = /client_id\s*[:=]\s*["']([0-9a-zA-Z]{20,40})["']/g;
  const m = re.exec(js);
  return m ? m[1] : null;
}

async function scrapeClientId() {
  const pages = ['https://soundcloud.com/', 'https://soundcloud.com/discover'];
  const scriptUrls = new Set();

  const pageResults = await Promise.allSettled(
    pages.map(async (page) => {
      const res = await fetch(page, {
        headers: { 'User-Agent': UA, 'Accept-Language': SC_HEADERS['Accept-Language'] },
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) return null;
      return res.text();
    }),
  );

  for (const result of pageResults) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const html = result.value;
    for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
      if (/a-v2\.sndcdn\.com\/assets\//.test(m[1])) scriptUrls.add(m[1]);
    }
    const inline = extractClientId(html);
    if (inline) return inline;
  }

  const urls = [...scriptUrls];
  // в конце бандлов обычно лежит конфиг приложения
  const batches = [];
  for (let i = urls.length - 1; i >= 0; i -= 6) batches.push(urls.slice(Math.max(0, i - 5), i + 1));

  for (const batch of batches) {
    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
          if (!r.ok) return null;
          return extractClientId(await r.text());
        } catch {
          return null;
        }
      }),
    );
    const found = results.find(Boolean);
    if (found) return found;
  }
  return null;
}

async function validateClientId(id) {
  if (!/^[0-9a-zA-Z]{20,40}$/.test(id)) return false;
  try {
    const res = await fetch(
      `https://api-v2.soundcloud.com/search/tracks?q=music&limit=1&client_id=${encodeURIComponent(id)}`,
      { headers: SC_HEADERS, signal: AbortSignal.timeout(10000) },
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function loadClientIdFromDisk() {
  try {
    const raw = await readFile(CLIENT_ID_FILE, 'utf8');
    const data = JSON.parse(raw);
    const age = Date.now() - Number(data?.at || 0);
    if (typeof data?.id === 'string' && age >= 0 && age < 14 * 24 * 60 * 60 * 1000) return data.id;
  } catch {
    /* файла нет — это нормально */
  }
  for (const file of CLIENT_ID_TXT_CANDIDATES) {
    try {
      const raw = await readFile(file, 'utf8');
      const id = raw.trim().split(/\s+/)[0];
      if (/^[0-9a-zA-Z]{20,40}$/.test(id)) return id;
    } catch {
      /* необязательный файл */
    }
  }
  return null;
}

async function saveClientId(id) {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(CLIENT_ID_FILE, JSON.stringify({ id, at: Date.now() }, null, 2));
  } catch {
    /* без прав на запись тоже работаем */
  }
}

async function getClientId(force = false) {
  if (!force && clientId && Date.now() - clientIdFresh < CLIENT_ID_TTL) return clientId;
  if (refreshing) return refreshing;

  refreshing = (async () => {
    // 1. страница soundcloud.com (обычно работает)
    try {
      const found = await scrapeClientId();
      if (found && (await validateClientId(found))) {
        clientId = found;
        clientIdFresh = Date.now();
        await saveClientId(found);
        return clientId;
      }
    } catch {
      /* переходим к резервным вариантам */
    }

    // 2. сохранённый ранее ключ
    const fromDisk = await loadClientIdFromDisk();
    if (fromDisk && (fromDisk === clientId || (await validateClientId(fromDisk)))) {
      clientId = fromDisk;
      clientIdFresh = Date.now();
      return clientId;
    }

    // 3. известные ключи
    for (const id of FALLBACK_CLIENT_IDS) {
      if (await validateClientId(id)) {
        clientId = id;
        clientIdFresh = Date.now();
        await saveClientId(id);
        return id;
      }
    }

    // 4. пусть хотя бы старое значение попробует scApi (вдруг 401 был случайным)
    if (clientId) {
      clientIdFresh = Date.now();
      return clientId;
    }

    throw new HttpError(
      502,
      'Не удалось получить ключ доступа SoundCloud. Проверьте интернет или укажите свой client_id в файле client_id.txt.',
    );
  })().finally(() => {
    refreshing = null;
  });

  return refreshing;
}

/* ------------------------------------------------------------------ */
/* Запросы к api-v2.soundcloud.com                                     */
/* ------------------------------------------------------------------ */

async function scApi(pathAndQuery) {
  let force = false;
  let lastStatus = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    const cid = await getClientId(force);
    const sep = pathAndQuery.includes('?') ? '&' : '?';
    const url = `https://api-v2.soundcloud.com${pathAndQuery}${sep}client_id=${encodeURIComponent(cid)}`;

    const res = await fetch(url, { headers: SC_HEADERS, signal: AbortSignal.timeout(20000) });
    lastStatus = res.status;

    if (res.status === 401 || res.status === 403) {
      force = true;
      await getClientId(true);
      continue;
    }
    if (!res.ok) {
      let text = '';
      try {
        text = await res.text();
      } catch {}
      throw new HttpError(res.status === 404 ? 404 : 502, `SoundCloud API ${res.status} ${text.slice(0, 160)}`);
    }
    return res.json();
  }
  throw new HttpError(502, `SoundCloud API не отвечает (${lastStatus})`);
}

/* ------------------------------------------------------------------ */
/* Нормализация треков                                                 */
/* ------------------------------------------------------------------ */

function artworkUrl(t, size = 't500x500') {
  const src = t.artwork_url || t.user?.avatar_url || null;
  if (!src) return null;
  return src.replace('-large', `-${size}`).replace('-t50x50', `-${size}`);
}

function hasPlayableStream(t) {
  const tcs = t?.media?.transcodings || [];
  return tcs.some((tr) => {
    const proto = tr?.format?.protocol;
    return proto === 'hls' || proto === 'progressive';
  });
}

function normalizeTrack(t) {
  if (!t || t.kind !== 'track') return null;
  return {
    id: t.id,
    title: t.title || 'Без названия',
    artist: t.user?.username || 'Неизвестный',
    artistUrl: t.user?.permalink_url || null,
    artwork: artworkUrl(t),
    duration: t.full_duration || t.duration || 0,
    plays: t.playback_count || 0,
    likes: t.likes_count || 0,
    genre: t.genre || '',
    permalink: t.permalink_url || null,
    playable: hasPlayableStream(t) && t.policy !== 'BLOCK',
  };
}

function normalizeCollection(collection) {
  const seen = new Set();
  const tracks = [];
  for (const item of collection || []) {
    const raw = item?.track || item;
    if (!raw || seen.has(raw.id)) continue;
    seen.add(raw.id);
    rememberTrack(raw);
    const track = normalizeTrack(raw);
    if (track && track.playable) tracks.push(track);
  }
  return tracks;
}

/* ------------------------------------------------------------------ */
/* Плейлисты                                                            */
/* ------------------------------------------------------------------ */

const MAX_PLAYLIST_TRACKS = 200;
const TRACKS_BATCH = 50;

function normalizePlaylist(p) {
  if (!p || p.kind !== 'playlist') return null;
  const tracks = Array.isArray(p.tracks) ? p.tracks : [];
  return {
    id: p.id,
    title: p.title || 'Без названия',
    author: p.user?.username || 'Неизвестный',
    authorUrl: p.user?.permalink_url || null,
    artwork: artworkUrl(p, 't300x300'),
    trackCount: p.track_count || tracks.length || 0,
    permalink: p.permalink_url || null,
  };
}

async function hydrateTracks(ids) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += TRACKS_BATCH) chunks.push(ids.slice(i, i + TRACKS_BATCH));
  const results = await Promise.all(
    chunks.map((chunk) => scApi(`/tracks?ids=${chunk.join(',')}`).catch(() => [])),
  );
  return results.flatMap((r) => (Array.isArray(r) ? r : []));
}

/* ------------------------------------------------------------------ */
/* Кэш треков и потоков                                                */
/* ------------------------------------------------------------------ */

const TRACK_TTL = 15 * 60 * 1000;
const trackCache = new Map(); // id → { track, at }

/**
 * Запоминает полный объект трека из ленты/поиска. В нём уже есть
 * transcodings — значит для запуска не нужен отдельный запрос /tracks/:id.
 */
function rememberTrack(raw) {
  if (!raw || raw.kind !== 'track' || !raw.id) return;
  trackCache.set(String(raw.id), { track: raw, at: Date.now() });
  if (trackCache.size > 500) {
    const now = Date.now();
    for (const [id, entry] of trackCache) {
      if (now - entry.at > TRACK_TTL) trackCache.delete(id);
    }
    while (trackCache.size > 500) {
      trackCache.delete(trackCache.keys().next().value);
    }
  }
}

function cachedTrack(id) {
  const hit = trackCache.get(String(id));
  if (!hit) return null;
  if (Date.now() - hit.at > TRACK_TTL) {
    trackCache.delete(String(id));
    return null;
  }
  return hit.track;
}

/* ------------------------------------------------------------------ */
/* Кэш ответов API                                                     */
/* ------------------------------------------------------------------ */

const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

async function cached(key, producer) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;
  const value = await producer();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 300) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
    for (const [k] of oldest) cache.delete(k);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* Проксирование медиа                                                 */
/* ------------------------------------------------------------------ */

const ALLOWED_HOSTS = ['sndcdn.com', 'soundcloud.cloud', 'soundcloud.com'];

function isAllowed(u) {
  try {
    const { protocol, hostname } = new URL(u);
    if (protocol !== 'https:') return false;
    return ALLOWED_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function proxyUrl(remote) {
  return `/hls?u=${encodeURIComponent(remote)}`;
}

function rewritePlaylist(text, baseUrl) {
  const proxied = (uri) => {
    try {
      return proxyUrl(new URL(uri, baseUrl).href);
    } catch {
      return uri;
    }
  };

  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${proxied(uri)}"`);
      }
      return proxied(trimmed);
    })
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* Кэш медиа: плейлисты и сегменты HLS                                 */
/* ------------------------------------------------------------------ */

const MEDIA_TTL = 10 * 60 * 1000;
const MEDIA_MAX_BYTES = 48 * 1024 * 1024;
const MEDIA_MAX_ITEM = 12 * 1024 * 1024;
const MEDIA_FETCH_TIMEOUT = 45000;

const mediaCache = new Map(); // url → { at, status, type, buf }
const mediaInflight = new Map(); // url → { controller, pinned, promise }
let mediaBytes = 0;

function mediaGet(url) {
  const hit = mediaCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > MEDIA_TTL) {
    mediaBytes -= hit.buf.length;
    mediaCache.delete(url);
    return null;
  }
  return hit;
}

function mediaPut(url, entry) {
  const existing = mediaCache.get(url);
  if (existing) mediaBytes -= existing.buf.length;
  entry.at = Date.now();
  mediaCache.set(url, entry);
  mediaBytes += entry.buf.length;
  while (mediaBytes > MEDIA_MAX_BYTES && mediaCache.size > 1) {
    const [key, value] = mediaCache.entries().next().value;
    mediaBytes -= value.buf.length;
    mediaCache.delete(key);
  }
}

/**
 * Скачивает медиафайл целиком (сегменты SoundCloud — около 200 КБ)
 * и кладёт в память. Повторные запросы (перемотка, повтор трека)
 * отдаются мгновенно, а параллельные запросы делят одно скачивание.
 *
 * options.prefetch — фоновая догрузка: её можно отменить, если она
 * перестала быть нужной (перемотка, переход на другой трек).
 */
function fetchMedia(remoteUrl, { prefetch: isPrefetch = false } = {}) {
  const hit = mediaGet(remoteUrl);
  if (hit) return Promise.resolve(hit);

  const existing = mediaInflight.get(remoteUrl);
  if (existing) {
    // Клиент ждёт эту загрузку — обрывать её нельзя.
    if (!isPrefetch) existing.pinned = true;
    return existing.promise;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MEDIA_FETCH_TIMEOUT);
  const own = { controller, pinned: !isPrefetch, promise: null };

  own.promise = (async () => {
    const upstream = await fetch(remoteUrl, {
      headers: { 'User-Agent': UA, Referer: 'https://soundcloud.com/' },
      signal: controller.signal,
    });
    if (!upstream.ok && upstream.status !== 206) {
      const err = new Error(`Upstream ${upstream.status}`);
      err.status = upstream.status;
      throw err;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    const entry = {
      status: 200,
      type: upstream.headers.get('content-type') || 'application/octet-stream',
      buf,
    };
    if (buf.length <= MEDIA_MAX_ITEM) mediaPut(remoteUrl, entry);
    return entry;
  })().finally(() => {
    clearTimeout(timer);
    if (mediaInflight.get(remoteUrl) === own) mediaInflight.delete(remoteUrl);
  });

  mediaInflight.set(remoteUrl, own);
  return own.promise;
}

function serveMedia(req, res, entry) {
  const total = entry.buf.length;
  const range = req.headers.range;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      let start = m[1] === '' ? 0 : Number(m[1]);
      let end = m[2] === '' ? total - 1 : Number(m[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
        end = Math.min(end, total - 1);
        res.writeHead(206, {
          'Content-Type': entry.type,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': end - start + 1,
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(entry.buf.subarray(start, end + 1));
        return;
      }
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
  }

  res.writeHead(200, {
    'Content-Type': entry.type,
    'Accept-Ranges': 'bytes',
    'Content-Length': total,
    'Cache-Control': 'public, max-age=3600',
  });
  res.end(entry.buf);
}

/* ------------------------------------------------------------------ */
/* Параллельная догрузка HLS-сегментов                                 */
/*                                                                     */
/* Одно соединение до CDN SoundCloud отдаёт ~50–80 КБ/с, а hls.js      */
/* качает сегменты строго по очереди. Поэтому, как только клиент       */
/* запросил сегмент, сервер в фоне скачивает в кэш несколько следующих */
/* (каждый — отдельным соединением). К моменту, когда hls.js до них    */
/* доходит, они уже в памяти и отдаются мгновенно.                     */
/* ------------------------------------------------------------------ */

const PREFETCH_AHEAD = 6;
const PREFETCH_CONCURRENCY = 4;
const PREFETCH_MAX_PLAYLISTS = 40;

const playlists = new Map(); // url плейлиста → { key, urls, index, requestedUpTo, enqueuedUpTo }
const segmentOwner = new Map(); // url сегмента → url плейлиста
const prefetch = {
  queue: [], // { url, playlistUrl, idx }
  queued: new Set(),
  running: new Set(), // url фоновых загрузок в работе
  active: 0,
  activePlaylist: '',
};

/** Упорядоченный список init-сегмента и сегментов из media-плейлиста. */
function parsePlaylistUrls(text, baseUrl) {
  const urls = [];
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let uri = null;
    if (trimmed.startsWith('#EXT-X-MAP')) {
      const m = trimmed.match(/URI="([^"]+)"/);
      if (m) uri = m[1];
    } else if (!trimmed.startsWith('#')) {
      uri = trimmed;
    }
    if (!uri) continue;
    try {
      const abs = new URL(uri, baseUrl).href;
      if (!seen.has(abs)) {
        seen.add(abs);
        urls.push(abs);
      }
    } catch {
      /* некорректная строка — пропускаем */
    }
  }
  return urls;
}

function registerPlaylist(playlistUrl, text) {
  // Master-плейлисты (если встретятся) не индексируем.
  if (/^#EXT-X-STREAM-INF/m.test(text)) return;
  const urls = parsePlaylistUrls(text, playlistUrl);
  if (!urls.length) return;

  const index = new Map();
  urls.forEach((u, i) => index.set(u, i));

  const prev = playlists.get(playlistUrl);
  playlists.delete(playlistUrl);
  playlists.set(playlistUrl, {
    key: playlistUrl,
    urls,
    index,
    requestedUpTo: prev ? prev.requestedUpTo : -1,
    enqueuedUpTo: prev ? prev.enqueuedUpTo : -1,
  });

  for (const u of urls) segmentOwner.set(u, playlistUrl);

  while (playlists.size > PREFETCH_MAX_PLAYLISTS) {
    const [oldKey, old] = playlists.entries().next().value;
    playlists.delete(oldKey);
    for (const u of old.urls) {
      if (segmentOwner.get(u) === oldKey) segmentOwner.delete(u);
    }
  }
}

function enqueuePrefetch(pl, from, to) {
  for (let i = from; i <= to; i++) {
    const url = pl.urls[i];
    if (!url || prefetch.queued.has(url) || mediaCache.has(url) || mediaInflight.has(url)) continue;
    prefetch.queued.add(url);
    prefetch.queue.push({ url, playlistUrl: pl.key, idx: i });
  }
}

function pumpPrefetch() {
  while (prefetch.active < PREFETCH_CONCURRENCY && prefetch.queue.length) {
    const task = prefetch.queue.shift();
    prefetch.queued.delete(task.url);
    const pl = playlists.get(task.playlistUrl);
    if (!pl) continue;
    // Задача устарела: сегмент уже позади или окно уехало вперёд (перемотка).
    if (task.idx <= pl.requestedUpTo) continue;
    if (task.idx > pl.requestedUpTo + PREFETCH_AHEAD) continue;
    if (mediaCache.has(task.url) || mediaInflight.has(task.url)) continue;

    prefetch.active += 1;
    prefetch.running.add(task.url);
    fetchMedia(task.url, { prefetch: true })
      .catch(() => {
        /* не критично: клиент запросит сегмент сам */
      })
      .finally(() => {
        prefetch.running.delete(task.url);
        prefetch.active -= 1;
        pumpPrefetch();
      });
  }
}

/** Обрывает фоновые загрузки, которые уже не понадобятся. */
function cancelPrefetch(urls) {
  for (const url of urls) {
    const entry = mediaInflight.get(url);
    if (entry && !entry.pinned) entry.controller.abort();
  }
}

/** Отменяет фоновые загрузки плейлиста вне окна [from, to]. */
function cancelOutOfWindow(pl, from, to) {
  const stale = [];
  for (const url of prefetch.running) {
    if (segmentOwner.get(url) !== pl.key) continue;
    const idx = pl.index.get(url);
    if (idx == null || idx < from || idx > to) stale.push(url);
  }
  cancelPrefetch(stale);
}

/** Вызывается при запросе сегмента: планирует загрузку следующих. */
function noteSegmentRequest(remoteUrl) {
  const playlistUrl = segmentOwner.get(remoteUrl);
  if (!playlistUrl) return;
  const pl = playlists.get(playlistUrl);
  if (!pl) return;
  const idx = pl.index.get(remoteUrl);
  if (idx == null) return;

  let windowStart;
  if (prefetch.activePlaylist !== playlistUrl) {
    // Начался другой трек: чужие задачи из очереди убираем, чтобы
    // не тратить канал впустую, и заново открываем окно от текущего места.
    prefetch.activePlaylist = playlistUrl;
    prefetch.queue = prefetch.queue.filter((t) => t.playlistUrl === playlistUrl);
    prefetch.queued = new Set(prefetch.queue.map((t) => t.url));
    for (const [key, other] of playlists) {
      if (key !== playlistUrl) other.enqueuedUpTo = other.requestedUpTo;
    }
    // Фоновые загрузки старого трека больше не нужны — освобождаем канал.
    const foreign = [];
    for (const url of prefetch.running) {
      if (segmentOwner.get(url) !== playlistUrl) foreign.push(url);
    }
    cancelPrefetch(foreign);
    pl.requestedUpTo = idx;
    pl.enqueuedUpTo = idx;
    windowStart = idx + 1;
  } else {
    // Большая перемотка назад — считаем окно от новой позиции.
    if (idx < pl.requestedUpTo - PREFETCH_AHEAD) {
      pl.requestedUpTo = idx;
      pl.enqueuedUpTo = idx;
    }
    if (idx > pl.requestedUpTo) pl.requestedUpTo = idx;
    windowStart = pl.enqueuedUpTo + 1;
  }

  if (windowStart <= idx) windowStart = idx + 1;
  const windowEnd = Math.min(pl.urls.length - 1, idx + PREFETCH_AHEAD);
  if (windowEnd >= windowStart) {
    enqueuePrefetch(pl, windowStart, windowEnd);
    pl.enqueuedUpTo = windowEnd;
  } else if (pl.enqueuedUpTo < idx) {
    pl.enqueuedUpTo = idx;
  }

  // Перемотка могла сдвинуть окно: лишние фоновые загрузки обрываем.
  cancelOutOfWindow(pl, pl.requestedUpTo + 1, pl.requestedUpTo + PREFETCH_AHEAD);
  pumpPrefetch();
}

/* ------------------------------------------------------------------ */
/* Прогрев HLS: пока пользователь наводит мышь, скачиваем плейлист,    */
/* init-сегмент и первый фрагмент — запуск становится почти мгновенным */
/* ------------------------------------------------------------------ */

const warmedPlaylists = new Set();
let prewarmActive = 0;

function prewarmHls(proxyPath) {
  let remote;
  try {
    remote = new URL(proxyPath, 'http://localhost').searchParams.get('u');
  } catch {
    return;
  }
  if (!remote || warmedPlaylists.has(remote)) return;
  // Не качаем прогревы пачкой: канал и так узкий, важнее не мешать текущему треку.
  if (prewarmActive >= 2) return;

  warmedPlaylists.add(remote);
  if (warmedPlaylists.size > 120) warmedPlaylists.clear();
  prewarmActive += 1;

  (async () => {
    const playlist = await fetchMedia(remote);
    const text = playlist.buf.toString('utf8');
    if (!text.trimStart().startsWith('#EXTM3U')) return;

    // Индексируем сегменты: по запросу первого из них сервер начнёт
    // параллельно догружать следующие.
    registerPlaylist(remote, text);

    // init-сегмент и первый фрагмент — именно они задерживают старт
    const first = parsePlaylistUrls(text, remote).slice(0, 2);
    await Promise.allSettled(first.map((u) => fetchMedia(u)));
  })()
    .catch(() => {
      /* прогрев не критичен */
    })
    .finally(() => {
      prewarmActive -= 1;
    });
}

async function handleMediaProxy(req, res, remoteUrl) {
  if (!isAllowed(remoteUrl)) throw new HttpError(400, 'Недопустимый адрес медиа');

  // Обычный mp3 (progressive) браузер запрашивает через Range и играет
  // по мере скачивания — его нельзя буферизовать целиком, иначе старт
  // задержится на весь файл. HLS-сегменты Range не используют и кэшируются.
  const cached = mediaGet(remoteUrl);
  if (!cached && req.headers.range) {
    if (/\.m3u8($|\?)/i.test(remoteUrl)) {
      /* плейлисты всегда без Range */
    } else {
      await streamUpstream(req, res, remoteUrl);
      return;
    }
  }

  let entry;
  try {
    entry = cached || (await fetchMedia(remoteUrl));
  } catch (err) {
    const status = err.status || 502;
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Upstream ${status}`);
    return;
  }

  if (entry.type.includes('mpegurl') || /\.m3u8($|\?)/i.test(remoteUrl)) {
    const text = entry.buf.toString('utf8');
    registerPlaylist(remoteUrl, text);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-store',
    });
    res.end(rewritePlaylist(text, remoteUrl));
    return;
  }

  // Запрос сегмента: параллельно догружаем в кэш следующие сегменты.
  noteSegmentRequest(remoteUrl);
  serveMedia(req, res, entry);
}

/** Прямая передача потока (для progressive mp3 и запросов с Range). */
async function streamUpstream(req, res, remoteUrl) {
  const headers = { 'User-Agent': UA, Referer: 'https://soundcloud.com/' };
  if (req.headers.range) headers.Range = req.headers.range;

  const upstream = await fetch(remoteUrl, { headers, signal: AbortSignal.timeout(45000) });
  if (!upstream.ok && upstream.status !== 206) {
    res.writeHead(upstream.status, { 'Content-Type': 'text/plain' });
    res.end(`Upstream ${upstream.status}`);
    return;
  }

  const outHeaders = {
    'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
    'Cache-Control': 'public, max-age=3600',
    'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
  };
  for (const h of ['content-length', 'content-range']) {
    const v = upstream.headers.get(h);
    if (v) outHeaders[h.replace(/(^|-)\w/g, (s) => s.toUpperCase())] = v;
  }

  res.writeHead(upstream.status, outHeaders);
  if (!upstream.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
  req.on('close', () => stream.destroy());
}

const STREAM_TTL = 15 * 60 * 1000;
const streamCache = new Map(); // id → { value, at }
const streamInflight = new Map(); // id → { promise, fresh }

/**
 * fresh=true — игнорировать кэш и запросить у SoundCloud новую ссылку
 * (старая могла истечь или перестать работать).
 */
async function resolveStream(trackId, { fresh = false } = {}) {
  if (fresh) streamCache.delete(trackId);

  const pending = streamInflight.get(trackId);
  if (pending) {
    // Свежий запрос, уже идущий сейчас, подходит и нам; старый — ждём,
    // чтобы не плодить лишние обращения, но его результат не используем.
    if (!fresh || pending.fresh) return pending.promise;
    try {
      await pending.promise;
    } catch {
      /* всё равно пробуем заново */
    }
  }

  if (!fresh) {
    const hit = streamCache.get(trackId);
    if (hit && Date.now() - hit.at < STREAM_TTL) return hit.value;
  }

  const own = { promise: null, fresh };
  own.promise = (async () => {
    try {
      const value = await resolveStreamUncached(trackId);
      streamCache.set(trackId, { value, at: Date.now() });
      if (streamCache.size > 400) {
        const now = Date.now();
        for (const [id, entry] of streamCache) {
          if (now - entry.at > STREAM_TTL) streamCache.delete(id);
        }
        while (streamCache.size > 400) {
          streamCache.delete(streamCache.keys().next().value);
        }
      }
      // Сразу начинаем качать плейлист и первый фрагмент: к моменту клика
      // они уже будут в памяти.
      if (value.kind === 'hls') prewarmHls(value.url);
      return value;
    } finally {
      if (streamInflight.get(trackId) === own) streamInflight.delete(trackId);
    }
  })();

  streamInflight.set(trackId, own);
  return own.promise;
}

async function resolveStreamUncached(trackId) {
  const track = cachedTrack(trackId) || (await scApi(`/tracks/${encodeURIComponent(trackId)}`));
  const transcodings = (track.media?.transcodings || []).filter((t) => {
    const proto = t?.format?.protocol;
    return proto === 'hls' || proto === 'progressive';
  });

  if (!transcodings.length) throw new HttpError(404, 'У трека нет доступного аудиопотока');

  // Приоритет: обычный mp3 (progressive), затем HLS с реальными сегментами,
  // ABR-плейлисты (audio/mpegurl) — в последнюю очередь, часто отдают 404.
  const qualityRank = { sq: 3, hq: 2, lq: 1 };
  const score = (t) => {
    const proto = t.format.protocol;
    if (proto === 'progressive') return 100;
    if (proto !== 'hls') return -1;
    const mime = t.format.mime_type || '';
    let s = 40 + (qualityRank[t.quality] || 0);
    if (mime.includes('mp4')) s += 10;
    if (mime.includes('mpegurl')) s -= 20;
    return s;
  };

  const candidates = [...transcodings].sort((a, b) => score(b) - score(a));
  const cid = await getClientId();
  let lastError = 'SoundCloud не вернул адрес потока';

  for (const candidate of candidates.slice(0, 4)) {
    try {
      const res = await fetch(`${candidate.url}?client_id=${encodeURIComponent(cid)}`, {
        headers: SC_HEADERS,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        lastError = `Не удалось получить поток (${res.status})`;
        continue;
      }
      const data = await res.json();
      if (!data?.url) continue;

      return {
        kind: candidate.format.protocol === 'progressive' ? 'progressive' : 'hls',
        url: proxyUrl(data.url),
        duration: track.full_duration || track.duration || 0,
      };
    } catch (err) {
      lastError =
        err?.name === 'TimeoutError' || err?.name === 'AbortError'
          ? 'SoundCloud не ответил вовремя — попробуйте ещё раз'
          : 'Не удалось получить поток SoundCloud';
      console.error('[stream]', trackId, err?.message || err);
    }
  }

  throw new HttpError(502, lastError);
}

/* ------------------------------------------------------------------ */
/* Статика                                                             */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': rel === 'index.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не найдено');
  }
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

const GENRES = {
  all: { label: 'Все', query: '' },
  electronic: { label: 'Электроника', query: 'electronic' },
  hiphop: { label: 'Хип-хоп', query: 'hip hop' },
  chill: { label: 'Чилл', query: 'chill' },
  phonk: { label: 'Фонк', query: 'phonk' },
  rock: { label: 'Рок', query: 'rock' },
  pop: { label: 'Поп', query: 'pop' },
  jazz: { label: 'Джаз', query: 'jazz' },
  russian: { label: 'Русское', query: 'русский' },
  lofi: { label: 'Lo-Fi', query: 'lofi' },
};

async function apiFeed(params) {
  const genreKey = GENRES[params.get('genre')] ? params.get('genre') : 'all';
  const limit = Math.min(Math.max(Number(params.get('limit')) || 40, 1), 100);
  const genre = GENRES[genreKey];

  return cached(`feed:${genreKey}:${limit}`, async () => {
    const q = genre.query ? encodeURIComponent(genre.query) : '';
    const data = await scApi(`/search/tracks?q=${q}&sort=hotness&limit=${limit}`);
    return { genre: genreKey, tracks: normalizeCollection(data.collection), total: data.total_results || 0 };
  });
}

/**
 * Поиск треков SoundCloud. sort: 'hotness' — популярные, '' — по релевантности.
 */
async function searchTracks(q, limit = 30, offset = 0, sort = 'hotness') {
  const key = `search:${sort}:${q}:${limit}:${offset}`;
  return cached(key, async () => {
    const sortPart = sort ? `&sort=${encodeURIComponent(sort)}` : '';
    const data = await scApi(
      `/search/tracks?q=${encodeURIComponent(q)}${sortPart}&limit=${limit}&offset=${offset}`,
    );
    const tracks = normalizeCollection(data.collection);
    return { tracks, total: data.total_results || 0, hasMore: Boolean(data.next_href) };
  });
}

async function apiSearch(params) {
  const q = (params.get('q') || '').trim();
  if (!q) throw new HttpError(400, 'Введите поисковый запрос');
  const limit = Math.min(Math.max(Number(params.get('limit')) || 30, 1), 100);
  const offset = Math.min(Math.max(Number(params.get('offset')) || 0, 0), 5000);
  return searchTracks(q, limit, offset, 'hotness');
}

async function apiPlaylists(params) {
  const q = (params.get('q') || '').trim().slice(0, 120);
  const limit = Math.min(Math.max(Number(params.get('limit')) || 18, 1), 30);
  const offset = Math.min(Math.max(Number(params.get('offset')) || 0, 0), 5000);

  if (q) {
    return cached(`playlists:search:${q}:${limit}:${offset}`, async () => {
      const data = await scApi(
        `/search/playlists?q=${encodeURIComponent(q)}&sort=hotness&limit=${limit}&offset=${offset}`,
      );
      const playlists = (data.collection || []).map(normalizePlaylist).filter(Boolean);
      return {
        query: q,
        playlists,
        total: data.total_results || playlists.length,
        hasMore: Boolean(data.next_href),
      };
    });
  }

  const genreKey = GENRES[params.get('genre')] ? params.get('genre') : 'all';
  const genre = GENRES[genreKey];

  return cached(`playlists:${genreKey}:${limit}`, async () => {
    const gq = genre.query ? encodeURIComponent(genre.query) : '';
    const data = await scApi(`/search/playlists?q=${gq}&sort=hotness&limit=${limit}`);
    const playlists = (data.collection || []).map(normalizePlaylist).filter(Boolean);
    return { genre: genreKey, playlists, total: data.total_results || playlists.length };
  });
}

async function apiPlaylist(params) {
  const id = String(params.get('id') || '').trim();
  if (!/^\d+$/.test(id)) throw new HttpError(400, 'Неверный id плейлиста');

  return cached(`playlist:${id}`, async () => {
    const raw = await scApi(`/playlists/${id}`);
    const info = normalizePlaylist(raw);
    if (!info) throw new HttpError(404, 'Плейлист не найден');

    const items = (Array.isArray(raw.tracks) ? raw.tracks : []).filter(
      (t) => t && t.kind === 'track' && t.id,
    );

    // Большинство треков в ответе плейлиста — «заглушки» без метаданных.
    // Догружаем их пачками через /tracks?ids=…, сохраняя порядок плейлиста.
    const resolved = new Map();
    const missing = [];
    for (const t of items) {
      if (t.title) resolved.set(String(t.id), t);
      else if (resolved.size + missing.length < MAX_PLAYLIST_TRACKS) missing.push(t.id);
    }
    if (missing.length) {
      const fetched = await hydrateTracks(missing);
      for (const t of fetched) {
        if (t?.kind === 'track' && t.id) resolved.set(String(t.id), t);
      }
    }

    const ordered = [];
    const seen = new Set();
    for (const t of items) {
      const key = String(t.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const full = resolved.get(key);
      if (full) ordered.push(full);
    }

    return {
      playlist: { ...info, trackCount: info.trackCount || items.length },
      tracks: normalizeCollection(ordered),
      total: items.length,
    };
  });
}

/* ------------------------------------------------------------------ */
/* ИИ-рекомендации для «Моей музыки»                                   */
/* ------------------------------------------------------------------ */

// Ключ и настройки провайдера хранятся только локально: в файле
// DATA_DIR/ai-config.json (в упакованном приложении — папка профиля
// пользователя) или в переменных окружения SC_AI_*. В интерфейс и
// логи ключ никогда не возвращается.
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');
const AI_TIMEOUT_MS = 45000;
const AI_CACHE_TTL = 30 * 60 * 1000;
const AI_MAX_LIKED_IN_PROMPT = 40;
const AI_DEFAULT_LIMIT = 12;

const AI_PROVIDERS = {
  openai: {
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  openrouter: {
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
  },
  deepseek: {
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  groq: {
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
  },
  anthropic: {
    label: 'Anthropic Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-haiku-4-5',
  },
  // Ключ из Google AI Studio (aistudio.google.com) — это тот же Gemini API.
  // id «gemini» оставлен для совместимости с уже сохранёнными настройками.
  gemini: {
    label: 'Google AI Studio (Gemini)',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
  },
  custom: {
    label: 'Другой (OpenAI-совместимый)',
    kind: 'openai',
    baseUrl: '',
    model: '',
    custom: true,
  },
};

const aiSuggestCache = new Map(); // ключ → { at, value }

function sanitizeAiFile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const provider = typeof raw.provider === 'string' && Object.hasOwn(AI_PROVIDERS, raw.provider)
    ? raw.provider
    : null;
  if (!provider) return null;
  const preset = AI_PROVIDERS[provider];
  return {
    provider,
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    model: clip(raw.model, 120) || preset.model,
    baseUrl: provider === 'custom' ? clip(raw.baseUrl, 300).replace(/\/+$/, '') : preset.baseUrl,
  };
}

async function readAiFile() {
  try {
    return sanitizeAiFile(JSON.parse(await readFile(AI_CONFIG_FILE, 'utf8')));
  } catch {
    return null;
  }
}

/** Итоговые настройки: файл важнее переменных окружения. */
async function loadAiConfig() {
  const file = await readAiFile();
  const envKey = (process.env.SC_AI_API_KEY || '').trim();
  const envProviderRaw = (process.env.SC_AI_PROVIDER || '').trim();
  const envProvider = Object.hasOwn(AI_PROVIDERS, envProviderRaw) ? envProviderRaw : '';
  const envBase = clip(process.env.SC_AI_BASE_URL, 300).replace(/\/+$/, '');
  const envModel = clip(process.env.SC_AI_MODEL, 120);

  const provider = file?.provider || envProvider || 'openai';
  const preset = AI_PROVIDERS[provider];
  const model = (file ? file.model : envModel) || preset.model;
  const baseUrl = provider === 'custom' ? (file ? file.baseUrl : envBase) || '' : preset.baseUrl;
  const fileKey = file?.apiKey || '';
  const apiKey = fileKey || envKey;

  return {
    provider,
    model,
    baseUrl,
    apiKey,
    source: fileKey ? 'file' : envKey ? 'env' : 'none',
  };
}

/** Настройки для интерфейса — без самого ключа, только его хвост. */
function publicAiConfig(cfg) {
  const preset = AI_PROVIDERS[cfg.provider];
  const custom = Boolean(preset.custom);
  return {
    provider: cfg.provider,
    providerLabel: preset.label,
    model: cfg.model,
    baseUrl: custom ? cfg.baseUrl : '',
    hasKey: Boolean(cfg.apiKey),
    keyHint: cfg.apiKey ? cfg.apiKey.slice(-4) : '',
    source: cfg.source,
    ready: Boolean(cfg.apiKey) && (!custom || Boolean(cfg.baseUrl)),
    providers: Object.entries(AI_PROVIDERS).map(([id, p]) => ({
      id,
      label: p.label,
      model: p.model,
      baseUrl: p.baseUrl,
      custom: Boolean(p.custom),
    })),
  };
}

function normalizeAiBaseUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) throw new HttpError(400, 'Укажите базовый URL API');
  if (value.length > 300) throw new HttpError(400, 'Слишком длинный URL API');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new HttpError(400, 'Некорректный URL API');
  }
  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'URL API не должен содержать логин и пароль');
  }
  if (parsed.search || parsed.hash) {
    throw new HttpError(400, 'URL API не должен содержать параметры и якорь');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new HttpError(400, 'URL API должен начинаться с https:// (http:// — только для localhost)');
  }
  return value;
}

async function apiAiConfig() {
  return publicAiConfig(await loadAiConfig());
}

async function apiAiSaveConfig(body) {
  const current = await loadAiConfig();
  const file = await readAiFile();
  const payload = body && typeof body === 'object' ? body : {};
  const clearKey = payload.clearKey === true;

  let provider = current.provider;
  let providerGiven = false;
  if (payload.provider !== undefined) {
    if (typeof payload.provider !== 'string' || !Object.hasOwn(AI_PROVIDERS, payload.provider)) {
      throw new HttpError(400, 'Неизвестный провайдер ИИ');
    }
    provider = payload.provider;
    providerGiven = true;
  }
  const preset = AI_PROVIDERS[provider];

  const modelInput = clip(payload.model, 120);
  let model = modelInput || (providerGiven ? preset.model : current.model) || preset.model;
  if (provider === 'gemini') model = model.replace(/^models\//i, '');
  if (!model) throw new HttpError(400, 'Укажите название модели');

  let baseUrl = preset.baseUrl;
  if (preset.custom) {
    const baseInput = typeof payload.baseUrl === 'string' ? payload.baseUrl : '';
    baseUrl = normalizeAiBaseUrl(baseInput || current.baseUrl || '');
  }

  let apiKey;
  if (clearKey) {
    apiKey = '';
  } else if (typeof payload.apiKey === 'string' && payload.apiKey.trim()) {
    apiKey = payload.apiKey.trim();
    if (apiKey.length > 500) throw new HttpError(400, 'Слишком длинный API-ключ');
    if (/[\s\u0000-\u001f\u007f]/.test(apiKey)) {
      throw new HttpError(400, 'API-ключ содержит недопустимые символы');
    }
  } else {
    apiKey = file?.apiKey || '';
  }

  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${AI_CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
  const text = JSON.stringify({ provider, apiKey, model, baseUrl }, null, 2);
  await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, AI_CONFIG_FILE);

  return publicAiConfig(await loadAiConfig());
}

const AI_SYSTEM_PROMPT = [
  'Ты — музыкальный эксперт и рекомендательный алгоритм.',
  'По списку треков, которые нравятся пользователю, подбери новые треки, которых нет в этом списке.',
  'Ориентируйся на жанры, настроение, темп, эпоху и похожих исполнителей.',
  'Предлагай реально существующие треки, которые с большой вероятностью есть в SoundCloud:',
  'известные треки и треки похожих исполнителей. Не повторяй треки из списка пользователя.',
  'Отвечай ТОЛЬКО валидным JSON без пояснений и без Markdown.',
  'Формат: {"recommendations":[{"title":"Название трека","artist":"Исполнитель",',
  '"query":"исполнитель название","reason":"почему подходит, до 70 символов, по-русски"}]}',
].join(' ');

function buildAiUserPrompt(liked, count, blocked = []) {
  const lines = liked.map((t, i) => {
    const genre = t.genre ? ` [${t.genre}]` : '';
    return `${i + 1}. ${t.artist} — ${t.title}${genre}`;
  });
  const out = [
    'Мои любимые треки:',
    ...lines,
    '',
    `Подбери ${count} новых треков (recommendations). Поле query — поисковый запрос для SoundCloud: исполнитель и название.`,
  ];
  if (blocked.length) {
    out.push(
      `Не предлагай треки этих исполнителей: ${blocked.slice(0, 40).join(', ')}.`,
    );
  }
  return out.join('\n');
}

function aiErrorText(data) {
  if (!data) return '';
  const err = data.error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    return (
      err.message ||
      err.msg ||
      (Array.isArray(err.errors) ? err.errors.map((e) => e?.message).filter(Boolean).join('; ') : '')
    );
  }
  return data.message || '';
}

function cleanAiDetail(text, apiKey) {
  let s = String(text || '');
  if (apiKey) s = s.split(apiKey).join('***');
  return s.replace(/\s+/g, ' ').trim().slice(0, 180);
}

/** Один запрос к выбранному провайдеру. Возвращает текст ответа модели. */
async function callAiProvider(cfg, system, user) {
  const preset = AI_PROVIDERS[cfg.provider];
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  let url;
  let body;

  if (preset.kind === 'anthropic') {
    url = `${base}/messages`;
    headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    body = {
      model: cfg.model,
      max_tokens: 1600,
      system,
      messages: [{ role: 'user', content: user }],
    };
  } else if (preset.kind === 'gemini') {
    url = `${base}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    headers['x-goog-api-key'] = cfg.apiKey;
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
    };
  } else {
    url = `${base}/chat/completions`;
    headers.Authorization = `Bearer ${cfg.apiKey}`;
    if (cfg.provider === 'openrouter') headers['X-Title'] = 'SoundCloud Player';
    body = {
      model: cfg.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
  }

  let res;
  let rawText = '';
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    rawText = await res.text();
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new HttpError(504, 'ИИ-сервис не ответил вовремя. Попробуйте ещё раз.');
    }
    throw new HttpError(
      502,
      `Не удалось связаться с ИИ-сервисом (${preset.label}). Проверьте интернет и адрес API.`,
    );
  }

  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    /* ниже разберём как ошибку или пустой ответ */
  }

  if (!res.ok) {
    const detail = cleanAiDetail(aiErrorText(data) || rawText, cfg.apiKey);
    console.warn(`[ai] ${cfg.provider} HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    if ((res.status === 401 || res.status === 403) || (res.status === 400 && /api[\s_-]*key/i.test(detail))) {
      // Google AI Studio (Gemini) сообщает о неверном ключе кодом 400, а не 401.
      throw new HttpError(502, 'ИИ-сервис отклонил API-ключ. Проверьте ключ в настройках.');
    }
    if (res.status === 404) {
      throw new HttpError(502, 'Модель или адрес API не найдены. Проверьте название модели в настройках.');
    }
    if (res.status === 429) {
      throw new HttpError(502, 'ИИ-сервис ограничил запросы (лимит или закончилась квота). Попробуйте позже.');
    }
    if (res.status === 400 && /model/i.test(detail)) {
      throw new HttpError(502, `ИИ-сервис не принял модель «${cfg.model}». Проверьте название в настройках.`);
    }
    throw new HttpError(502, `ИИ-сервис вернул ошибку ${res.status}${detail ? `: ${detail}` : ''}`);
  }

  if (preset.kind === 'anthropic') {
    return (Array.isArray(data?.content) ? data.content : [])
      .filter((p) => p?.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n');
  }
  if (preset.kind === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
  const message = data?.choices?.[0]?.message?.content;
  if (typeof message === 'string') return message;
  if (Array.isArray(message)) {
    return message.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('\n');
  }
  return '';
}

/** Достаёт список предложений из ответа модели, даже если он не строго JSON. */
function parseAiSuggestions(text) {
  let raw = String(text || '').trim();
  if (!raw) return [];
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    /* попробуем вырезать JSON из текста */
  }
  if (!data) {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        data = JSON.parse(raw.slice(start, end + 1));
      } catch {
        /* ниже — построчный разбор */
      }
    }
  }
  if (!data) {
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start >= 0 && end > start) {
      try {
        data = JSON.parse(raw.slice(start, end + 1));
      } catch {
        /* ниже — построчный разбор */
      }
    }
  }

  let list = Array.isArray(data)
    ? data
    : data?.recommendations || data?.tracks || data?.items || data?.suggestions;
  if (!Array.isArray(list)) list = parseLooseSuggestions(raw);

  const out = [];
  const seen = new Set();
  for (const item of list) {
    let title = '';
    let artist = '';
    let query = '';
    let reason = '';
    if (typeof item === 'string') {
      query = clip(item, 200);
    } else if (item && typeof item === 'object') {
      title = clip(item.title || item.name || item.track, 160);
      artist = clip(item.artist || item.artistName || item.artist_name || item.author, 160);
      query = clip(item.query || item.search || item.q, 200);
      reason = clip(item.reason || item.why || item.explanation || item.comment, 120);
    }
    if (!query) query = [artist, title].filter(Boolean).join(' ').trim();
    if (!query) continue;
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, artist, query: query.slice(0, 200), reason });
    if (out.length >= 24) break;
  }
  return out;
}

function parseLooseSuggestions(text) {
  const out = [];
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
    if (!line || line.length > 200) continue;
    if (/^[{}\[\]]/.test(line)) continue;
    if (/^(recommendations|title|artist|query|reason)\b/i.test(line)) continue;
    const m = line.match(/^(.{1,100}?)\s+[—–-]\s+(.{1,100}?)(?:\s*[:(].*)?$/);
    if (!m) continue;
    const artist = m[1].trim();
    const title = m[2].trim();
    out.push({ title, artist, query: `${artist} ${title}`, reason: '' });
    if (out.length >= 24) break;
  }
  return out;
}

function normText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Нормализованные ключи исполнителей, треки которых просили не включать. */
function blockedArtistKeys(value, max = 300) {
  if (!Array.isArray(value)) return new Set();
  const keys = new Set();
  for (const raw of value.slice(0, max * 2)) {
    if (typeof raw !== 'string') continue;
    const key = normText(raw.slice(0, 160));
    if (!key) continue;
    keys.add(key);
    if (keys.size >= max) break;
  }
  return keys;
}

function tokenize(value) {
  return normText(value)
    .split(' ')
    .filter((w) => w.length > 1);
}

function diceText(a, b) {
  const A = tokenize(a);
  const B = tokenize(b);
  if (!A.length || !B.length) return 0;
  const pool = [...B];
  let common = 0;
  for (const word of A) {
    const i = pool.indexOf(word);
    if (i >= 0) {
      common++;
      pool.splice(i, 1);
    }
  }
  return (2 * common) / (A.length + B.length);
}

function textScore(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const dice = diceText(a, b);
  const shorter = Math.min(a.length, b.length);
  const longer = Math.max(a.length, b.length);
  // Бонус за вхождение — только если строки сопоставимы по длине:
  // иначе «Delilah» сочтётся совпадением с «Tove Lo X Fred Again … Delilah».
  if (shorter >= 3 && longer <= shorter * 1.6 + 6 && (b.includes(a) || a.includes(b))) {
    return Math.max(dice, 0.85);
  }
  return dice;
}

const PREVIEW_RE = /\b(preview|snippet|teaser|fragment)\b/i;

/** Насколько кандидат из SoundCloud похож на трек, который предложил ИИ. */
function scoreMatch(suggestion, candidate) {
  const sugTitle = normText(suggestion.title);
  const sugArtist = normText(suggestion.artist);
  const titleScore = sugTitle ? textScore(sugTitle, normText(candidate.title)) : 0;
  const artistScore = sugArtist ? textScore(sugArtist, normText(candidate.artist)) : 0;
  let score;
  if (sugTitle && sugArtist) score = titleScore * 0.62 + artistScore * 0.38;
  else if (sugTitle) score = titleScore;
  else if (sugArtist) score = artistScore;
  else score = 0;
  const preview = PREVIEW_RE.test(candidate.title || '');
  if (preview) score = Math.max(0, score - 0.2);
  return { score, titleScore, artistScore, preview };
}

function acceptsMatch(suggestion, meta) {
  const hasTitle = Boolean(normText(suggestion.title));
  const hasArtist = Boolean(normText(suggestion.artist));
  if (!hasTitle && !hasArtist) return true;
  if (meta.preview && meta.score < 0.75) return false;
  if (hasTitle && hasArtist) {
    return meta.score >= 0.5 || (meta.artistScore >= 0.66 && meta.titleScore >= 0.2);
  }
  if (hasTitle) return meta.titleScore >= 0.5;
  return meta.artistScore >= 0.66;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function apiAiRecommendations(body) {
  const cfg = await loadAiConfig();
  if (!cfg.apiKey) {
    throw new HttpError(
      409,
      'API-ключ ИИ не указан. Откройте «Настройки» и вставьте ключ — подборка появится сразу.',
      'no_api_key',
    );
  }
  if (AI_PROVIDERS[cfg.provider].custom && !cfg.baseUrl) {
    throw new HttpError(
      409,
      'В настройках ИИ не указан базовый URL API. Откройте «Настройки» и заполните его.',
      'bad_config',
    );
  }

  const payload = body && typeof body === 'object' ? body : {};
  const liked = [];
  const likedIds = new Set();
  for (const t of Array.isArray(payload.liked) ? payload.liked.slice(0, 80) : []) {
    if (!t || typeof t !== 'object') continue;
    const id = Number(t.id);
    const title = clip(t.title, 160);
    if (!Number.isFinite(id) || !title || likedIds.has(id)) continue;
    likedIds.add(id);
    liked.push({
      id,
      title,
      artist: clip(t.artist, 160) || 'Неизвестный',
      genre: clip(t.genre, 40),
    });
  }
  if (!liked.length) {
    throw new HttpError(400, 'Нужен хотя бы один лайкнутый трек в «Моей музыке».');
  }

  const excluded = new Set(likedIds);
  for (const v of Array.isArray(payload.exclude) ? payload.exclude.slice(0, 300) : []) {
    const n = Number(v);
    if (Number.isFinite(n)) excluded.add(n);
  }
  const blockedArtists = blockedArtistKeys(payload.blockedArtists);
  const blockedNames = Array.isArray(payload.blockedArtists)
    ? payload.blockedArtists
        .filter((v) => typeof v === 'string')
        .map((v) => clip(v, 160))
        .filter(Boolean)
        .slice(0, 40)
    : [];

  const want = Math.min(Math.max(Number(payload.limit) || AI_DEFAULT_LIMIT, 4), 20);
  const refresh = payload.refresh === true;
  const promptLiked = liked.slice(0, AI_MAX_LIKED_IN_PROMPT);

  // Дорогой шаг — только запрос к ИИ; его результат кэшируем по составу лайков
  // и списку исполнителей, которых просили не предлагать.
  const likedKey = promptLiked
    .map((t) => t.id)
    .sort((a, b) => a - b)
    .join(',');
  const blockedKey = [...blockedArtists].sort().join('|');
  const blockedHash = blockedKey
    ? createHash('sha1').update(blockedKey).digest('hex').slice(0, 16)
    : '';
  const cacheKey = `${cfg.provider}|${cfg.model}|${cfg.baseUrl}|${likedKey}|${blockedHash}`;
  const hit = aiSuggestCache.get(cacheKey);
  let suggestions;
  if (!refresh && hit && Date.now() - hit.at < AI_CACHE_TTL) {
    suggestions = hit.value;
  } else {
    const text = await callAiProvider(
      cfg,
      AI_SYSTEM_PROMPT,
      buildAiUserPrompt(promptLiked, Math.max(18, want + 6), blockedNames),
    );
    suggestions = parseAiSuggestions(text);
    if (!suggestions.length) {
      throw new HttpError(502, 'ИИ вернул ответ в неожиданном формате. Попробуйте обновить подборку.');
    }
    aiSuggestCache.set(cacheKey, { at: Date.now(), value: suggestions });
    if (aiSuggestCache.size > 30) {
      const oldest = [...aiSuggestCache.entries()]
        .sort((a, b) => a[1].at - b[1].at)
        .slice(0, 10);
      for (const [k] of oldest) aiSuggestCache.delete(k);
    }
  }

  // Каждое предложение ищем в SoundCloud и сверяем исполнителя с названием,
  // чтобы не подсунуть случайный трек.
  const resolved = await mapLimit(suggestions.slice(0, 24), 4, async (s) => {
    try {
      const data = await searchTracks(s.query, 8, 0, '');
      return { s, tracks: data.tracks || [] };
    } catch {
      return { s, tracks: [] };
    }
  });

  const picked = [];
  const usedIds = new Set();
  const perArtist = new Map();
  const missed = [];

  const tryAccept = (s, candidate) => {
    if (!candidate || excluded.has(candidate.id) || usedIds.has(candidate.id)) return false;
    const aKey = normText(candidate.artist);
    if (aKey && blockedArtists.has(aKey)) return false;
    if (aKey && (perArtist.get(aKey) || 0) >= 2) return false;
    usedIds.add(candidate.id);
    if (aKey) perArtist.set(aKey, (perArtist.get(aKey) || 0) + 1);
    picked.push({ ...candidate, reason: s.reason || '' });
    return true;
  };

  for (const { s, tracks } of resolved) {
    if (picked.length >= want) break;
    let best = null;
    let meta = null;
    for (const c of tracks) {
      if (excluded.has(c.id) || usedIds.has(c.id)) continue;
      if (blockedArtists.has(normText(c.artist))) continue;
      const m = scoreMatch(s, c);
      if (!meta || m.score > meta.score) {
        best = c;
        meta = m;
      }
    }
    if (best && acceptsMatch(s, meta) && tryAccept(s, best)) continue;
    if (normText(s.artist).length >= 3) missed.push(s);
  }

  // Если точных совпадений мало — добираем другие треки тех же исполнителей.
  if (picked.length < want && missed.length) {
    const extras = await mapLimit(missed.slice(0, 8), 3, async (s) => {
      try {
        const data = await searchTracks(s.artist, 6, 0, '');
        return { s, tracks: data.tracks || [] };
      } catch {
        return { s, tracks: [] };
      }
    });
    for (const { s, tracks } of extras) {
      if (picked.length >= want) break;
      // Сначала обычные треки, превью и сниппеты — в последнюю очередь.
      const ordered = [...tracks].sort(
        (a, b) => Number(PREVIEW_RE.test(a.title || '')) - Number(PREVIEW_RE.test(b.title || '')),
      );
      for (const c of ordered) {
        if (excluded.has(c.id) || usedIds.has(c.id)) continue;
        const m = scoreMatch({ title: '', artist: s.artist }, c);
        if (m.artistScore >= 0.66 && tryAccept(s, c)) break;
      }
    }
  }

  if (!picked.length) {
    throw new HttpError(
      502,
      'ИИ предложил треки, но на SoundCloud их не нашлось. Попробуйте обновить подборку.',
    );
  }

  return {
    tracks: picked,
    provider: cfg.provider,
    model: cfg.model,
    generatedAt: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* «Моя волна» — бесконечный персональный поток                        */
/* ------------------------------------------------------------------ */

const WAVE_MAX_SEEDS = 12;
const WAVE_MAX_EXCLUDE = 1200;
const WAVE_MAX_DISLIKES = 200;
const WAVE_DEFAULT_LIMIT = 12;
const WAVE_RELATED_LIMIT = 50;
const WAVE_MIN_MS = 25 * 1000;
const WAVE_MAX_MS = 25 * 60 * 1000;
// Сколько последних дизлайков углубляем в отрицательный профиль:
// для первых WAVE_DISLIKE_SAMPLE берём исполнителей, для первых
// WAVE_DISLIKE_RELATED — ещё и похожие треки.
const WAVE_DISLIKE_SAMPLE = 8;
const WAVE_DISLIKE_RELATED = 5;
const WAVE_SIMILAR_PENALTY = 1.5;

function waveIds(value, max) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** Похожие треки SoundCloud для одного семени (кэш 5 минут). */
async function relatedTracks(id) {
  return cached(`wave:related:${id}`, async () => {
    const data = await scApi(`/tracks/${id}/related?limit=${WAVE_RELATED_LIMIT}`);
    return normalizeCollection(data?.collection || []);
  });
}

/**
 * Негативный профиль волны по дизлайкам. Для последних дизлайкнутых треков
 * запоминаем исполнителей (их треки в волну больше не берём) и похожие треки
 * (чем ближе трек к дизлайку, тем сильнее штраф к его весу). Профиль кэшируется
 * на 5 минут вместе с похожими треками, поэтому догрузка волны идёт без задержек.
 * @returns {Promise<{ artists: Set<string>, tracks: Map<string, number> }>}
 */
async function waveNegativeProfile(dislikes) {
  const sample = dislikes.slice(0, WAVE_DISLIKE_SAMPLE);
  if (!sample.length) return { artists: new Set(), tracks: new Map() };
  return cached(`wave:negative:${sample.join(',')}`, async () => {
    const [meta, lists] = await Promise.all([
      hydrateTracks(sample).catch(() => []),
      mapLimit(
        sample.slice(0, WAVE_DISLIKE_RELATED),
        4,
        (id) => relatedTracks(id).catch(() => []),
      ),
    ]);
    const artists = new Set();
    for (const raw of meta) {
      const key = normText(raw?.user?.username);
      if (key) artists.add(key);
    }
    const tracks = new Map();
    for (const list of lists) {
      const half = list.length / 2;
      for (let rank = 0; rank < list.length; rank++) {
        const id = String(list[rank]?.id || '');
        if (!id) continue;
        tracks.set(id, (tracks.get(id) || 0) + (rank < half ? 1 : 0.5));
      }
    }
    return { artists, tracks };
  });
}

function waveTrackAcceptable(track) {
  if (!track || !track.playable) return false;
  const ms = Number(track.duration) || 0;
  if (ms < WAVE_MIN_MS || ms > WAVE_MAX_MS) return false;
  if (PREVIEW_RE.test(track.title || '')) return false;
  return true;
}

/**
 * Взвешенная случайная выборка без повторов: треки, близкие к нескольким
 * семенам, выпадают чаще; один исполнитель — не больше двух треков подряд
 * в порции.
 */
function wavePick(candidates, limit) {
  const pool = candidates.filter((c) => c.score > 0);
  const picked = [];
  const artistCounts = new Map();
  const titleKeys = new Set();

  while (picked.length < limit && pool.length) {
    let total = 0;
    for (const c of pool) total += c.score;
    let r = Math.random() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= pool[idx].score;
      if (r <= 0) break;
    }
    const [c] = pool.splice(idx, 1);
    const artistKey = normText(c.track.artist) || String(c.track.artist);
    if ((artistCounts.get(artistKey) || 0) >= 2) continue;
    const titleKey = `${artistKey}|${normText(c.track.title)}`;
    if (titleKeys.has(titleKey)) continue;
    titleKeys.add(titleKey);
    artistCounts.set(artistKey, (artistCounts.get(artistKey) || 0) + 1);
    picked.push(c.track);
  }
  return picked;
}

/**
 * Тело запроса: { seeds: id[], anchor: id|null, exclude: id[], dislikes: id[],
 * blockedArtists: string[], limit, genre }.
 * Волна собирается без ИИ: похожие треки для каждого семени (лайка,
 * прослушанного трека, якоря) + добор популярным по жанрам семян.
 * Дизлайки — отрицательный сигнал: сам трек и его исполнитель больше не
 * попадают в волну, а похожие на дизлайкнутые треки получают пониженный вес.
 */
async function apiWave(body) {
  const raw = body && typeof body === 'object' ? body : {};
  const dislikes = waveIds(raw.dislikes, WAVE_MAX_DISLIKES);
  const dislikedIds = new Set(dislikes.map(String));
  const anchorNum = Number(raw.anchor);
  const anchor =
    Number.isSafeInteger(anchorNum) && anchorNum > 0 && !dislikedIds.has(String(anchorNum))
      ? anchorNum
      : null;
  const seeds = waveIds(raw.seeds, WAVE_MAX_SEEDS).filter(
    (id) => id !== anchor && !dislikedIds.has(String(id)),
  );
  const exclude = new Set(waveIds(raw.exclude, WAVE_MAX_EXCLUDE).map(String));
  for (const id of dislikes) exclude.add(String(id));
  if (anchor) exclude.add(String(anchor));
  for (const id of seeds) exclude.add(String(id));
  const limit = Math.min(Math.max(Number(raw.limit) || WAVE_DEFAULT_LIMIT, 4), 20);
  const genreKey = GENRES[raw.genre] ? raw.genre : 'all';
  const genreQuery = GENRES[genreKey].query || '';
  const blockedArtists = blockedArtistKeys(raw.blockedArtists);
  const negative = await waveNegativeProfile(dislikes);

  const entries = [];
  if (anchor) entries.push({ id: anchor, weight: 2.6 });
  for (const id of seeds) entries.push({ id, weight: 1 });

  const candidates = new Map(); // id → { track, score }
  const addCandidate = (track, score) => {
    if (!waveTrackAcceptable(track)) return;
    const artistKey = normText(track.artist);
    if (blockedArtists.size && blockedArtists.has(artistKey)) return;
    // Исполнитель, чей трек получил дизлайк, в волну больше не попадает.
    if (artistKey && negative.artists.has(artistKey)) return;
    const key = String(track.id);
    if (exclude.has(key)) return;
    // Похожие на дизлайкнутые треки теряют в весе: чем ближе к дизлайку,
    // тем больше штраф (первая половина похожих — сильнее).
    const penalty = negative.tracks.get(key) || 0;
    const weight = penalty ? score / (1 + penalty * WAVE_SIMILAR_PENALTY) : score;
    const hit = candidates.get(key);
    if (hit) hit.score += weight;
    else candidates.set(key, { track, score: weight });
  };

  if (entries.length) {
    const lists = await mapLimit(entries, 8, (entry) =>
      relatedTracks(entry.id).catch(() => []),
    );
    entries.forEach((entry, i) => {
      const list = lists[i] || [];
      for (let rank = 0; rank < list.length; rank++) {
        addCandidate(list[rank], entry.weight / Math.pow(rank + 4, 0.85));
      }
    });
  }

  // Похожих треков мало (или семян нет) — добираем популярным по жанрам
  // семян и по выбранному жанру.
  if (candidates.size < limit * 3) {
    const queries = [];
    const pushQuery = (q) => {
      const k = normText(q);
      if (queries.some((existing) => normText(existing) === k)) return;
      queries.push(q);
    };
    if (entries.length) {
      const metaTracks = await hydrateTracks(entries.map((e) => e.id)).catch(() => []);
      for (const t of metaTracks) {
        const g = typeof t?.genre === 'string' ? t.genre.trim() : '';
        if (!g || g.length > 40) continue;
        pushQuery(g);
        if (queries.length >= 2) break;
      }
    }
    if (genreQuery) pushQuery(genreQuery);
    if (!queries.length) pushQuery('');

    for (const q of queries.slice(0, 3)) {
      const data = await searchTracks(q, 50, 0, 'hotness').catch(() => null);
      const list = data?.tracks || [];
      for (let rank = 0; rank < list.length; rank++) {
        addCandidate(list[rank], 0.05 + 0.22 / (1 + rank / 10));
      }
    }
  }

  const tracks = wavePick([...candidates.values()], limit);
  if (!tracks.length) {
    throw new HttpError(502, 'Не удалось подобрать треки для волны. Попробуйте ещё раз.');
  }

  return {
    tracks,
    personalized: entries.length > 0 || dislikes.length > 0,
    seeds: entries.length,
    dislikes: dislikes.length,
    negative: { artists: negative.artists.size, similar: negative.tracks.size },
    hasMore: true,
    generatedAt: Date.now(),
  };
}

/** Защита локальных POST-эндпоинтов от запросов со сторонних сайтов. */
function assertLocalOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return;
    }
  } catch {
    /* некорректный Origin — отклоняем */
  }
  throw new HttpError(403, 'Запрос с чужого сайта отклонён');
}

function wantJsonBody(req) {
  return readBody(req, 32 * 1024);
}

/* ------------------------------------------------------------------ */
/* HTTP-сервер                                                         */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname, searchParams } = url;

  try {
    if (req.method === 'GET' && pathname === '/api/feed') return sendJson(res, 200, await apiFeed(searchParams));
    if (req.method === 'GET' && pathname === '/api/search') return sendJson(res, 200, await apiSearch(searchParams));
    if (req.method === 'GET' && pathname === '/api/playlists') {
      return sendJson(res, 200, await apiPlaylists(searchParams));
    }
    if (req.method === 'GET' && pathname === '/api/playlist') {
      return sendJson(res, 200, await apiPlaylist(searchParams));
    }

    if (req.method === 'GET' && pathname === '/api/ai/config') {
      return sendJson(res, 200, await apiAiConfig());
    }

    if (req.method === 'POST' && pathname === '/api/ai/config') {
      assertLocalOrigin(req);
      return sendJson(res, 200, await apiAiSaveConfig(await wantJsonBody(req)));
    }

    if (req.method === 'POST' && pathname === '/api/ai/recommendations') {
      assertLocalOrigin(req);
      return sendJson(res, 200, await apiAiRecommendations(await wantJsonBody(req)));
    }

    if (req.method === 'POST' && pathname === '/api/wave') {
      assertLocalOrigin(req);
      return sendJson(res, 200, await apiWave(await wantJsonBody(req)));
    }

    if (req.method === 'GET' && pathname === '/api/stream') {
      const id = searchParams.get('id');
      if (!id) throw new HttpError(400, 'Не указан id трека');
      const fresh = searchParams.get('fresh') === '1';
      return sendJson(res, 200, await resolveStream(id, { fresh }));
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, clientId: Boolean(clientId) });
    }

    if (req.method === 'GET' && pathname === '/api/now-playing') {
      return sendJson(res, 200, lastNowPlaying);
    }

    if (req.method === 'POST' && pathname === '/api/now-playing') {
      const body = await readBody(req, 16 * 1024);
      lastNowPlaying = sanitizeNowPlaying(body);
      await writeNowPlayingFile(lastNowPlaying);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/hls') {
      const remote = searchParams.get('u');
      if (!remote) throw new HttpError(400, 'Не указан адрес');
      return await handleMediaProxy(req, res, remote);
    }

    if (req.method === 'GET' && (pathname === '/' || pathname.startsWith('/api/') === false)) {
      return await serveStatic(res, pathname);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  } catch (err) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error('[error]', err);
    sendJson(res, status, {
      error: err.message || 'Внутренняя ошибка',
      ...(err.code ? { code: err.code } : {}),
    });
  }
});

/**
 * Поднимает HTTP-сервер плеера. Используется и при обычном запуске
 * (`node server.js`), и десктопным приложением (electron/main.cjs).
 * @param {number} port 0 — выбрать свободный порт автоматически
 * @returns {Promise<{ server: import('node:http').Server, port: number }>}
 */
export function startServer(port = PORT) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      const actualPort = server.address().port;
      const quiet = process.env.SC_QUIET === '1';
      if (!quiet) {
        console.log(`\n  SoundCloud player → http://localhost:${actualPort}\n`);
        console.log('  Получаю client_id SoundCloud...');
      }
      getClientId()
        .then(() => {
          if (!quiet) console.log('  Готово: можно слушать музыку.\n');
        })
        .catch((err) => {
          if (!quiet) console.log(`  Внимание: ${err.message}\n`);
        });
      resolve({ server, port: actualPort });
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

/** Останавливает сервер (для десктопного приложения). */
export function stopServer(serverInstance = server) {
  try {
    serverInstance.close();
  } catch {
    /* уже закрыт */
  }
}

/**
 * Принимает состояние плеера не по HTTP (IPC из Electron main).
 * Нужен, потому что HTTP-соединения страницы к 127.0.0.1 могут быть заняты
 * загрузкой HLS-сегментов, и POST /api/now-playing вставал в очередь.
 */
export function setNowPlaying(raw) {
  lastNowPlaying = sanitizeNowPlaying(raw);
  return writeNowPlayingFile(lastNowPlaying);
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer(PORT).catch((err) => {
    console.error('Не удалось запустить сервер:', err.message);
    process.exit(1);
  });
}
