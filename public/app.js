/* ============================================================
   SoundCloud player — логика интерфейса
   ============================================================ */

'use strict';

/* ------------------------------------------------------------
   Утилиты
   ------------------------------------------------------------ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatCount(n) {
  if (!n) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace('.', ',')} млн`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace('.', ',')} тыс.`;
  return String(n);
}

function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

const PLACEHOLDER_ART =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
       <rect width="100" height="100" fill="#232328"/>
       <path d="M26 68h48a11 11 0 0 0 1-22 16 16 0 0 0-30-3 12 12 0 0 0-19 25z"
             fill="#3a3a42"/>
     </svg>`,
  );

/* ------------------------------------------------------------
   Жанры
   ------------------------------------------------------------ */

const GENRES = [
  { key: 'all', label: 'Все' },
  { key: 'electronic', label: 'Электроника' },
  { key: 'hiphop', label: 'Хип-хоп' },
  { key: 'chill', label: 'Чилл' },
  { key: 'phonk', label: 'Фонк' },
  { key: 'lofi', label: 'Lo-Fi' },
  { key: 'russian', label: 'Русское' },
  { key: 'pop', label: 'Поп' },
  { key: 'rock', label: 'Рок' },
  { key: 'jazz', label: 'Джаз' },
];

/* ------------------------------------------------------------
   DOM
   ------------------------------------------------------------ */

const els = {
  searchForm: $('#searchForm'),
  searchInput: $('#searchInput'),
  searchClear: $('#searchClear'),
  btnLiked: $('#btnLiked'),
  hero: $('#hero'),
  heroPlay: $('#heroPlay'),
  heroShuffle: $('#heroShuffle'),
  chips: $('#chips'),
  settingsView: $('#settingsView'),
  settingsAiSub: $('#settingsAiSub'),
  settingsAiRetry: $('#settingsAiRetry'),
  searchPlaylists: $('#searchPlaylists'),
  searchPlaylistsMeta: $('#searchPlaylistsMeta'),
  searchPlaylistsGrid: $('#searchPlaylistsGrid'),
  searchPlaylistsMore: $('#searchPlaylistsMore'),
  searchPlaylistsPrev: $('#searchPlaylistsPrev'),
  searchPlaylistsNext: $('#searchPlaylistsNext'),
  searchTracksHead: $('#searchTracksHead'),
  playlistHero: $('#playlistHero'),
  playlistCover: $('#playlistCover'),
  playlistBack: $('#playlistBack'),
  playlistTitle: $('#playlistTitle'),
  playlistAuthor: $('#playlistAuthor'),
  playlistMeta: $('#playlistMeta'),
  playlistPlay: $('#playlistPlay'),
  playlistShuffle: $('#playlistShuffle'),
  blockedArtists: $('#blockedArtists'),
  blockedArtistsMeta: $('#blockedArtistsMeta'),
  blockedArtistsList: $('#blockedArtistsList'),
  blockedArtistsEmpty: $('#blockedArtistsEmpty'),
  blockedRestoreAll: $('#blockedRestoreAll'),
  historyMeta: $('#historyMeta'),
  clearHistory: $('#clearHistory'),
  waveBannedMeta: $('#waveBannedMeta'),
  clearWaveDislikes: $('#clearWaveDislikes'),
  artistMenu: $('#artistMenu'),
  artistMenuName: $('#artistMenuName'),
  artistMenuToggle: $('#artistMenuToggle'),
  artistMenuIcon: $('#artistMenuIcon'),
  artistMenuLabel: $('#artistMenuLabel'),
  artistMenuHint: $('#artistMenuHint'),
  sectionTitle: $('#sectionTitle'),
  sectionMeta: $('#sectionMeta'),
  trackList: $('#trackList'),
  loadMore: $('#loadMore'),
  aiConfig: $('#aiConfig'),
  aiProvider: $('#aiProvider'),
  aiModel: $('#aiModel'),
  aiKey: $('#aiKey'),
  aiKeyToggle: $('#aiKeyToggle'),
  aiBaseField: $('#aiBaseField'),
  aiBaseUrl: $('#aiBaseUrl'),
  aiConfigError: $('#aiConfigError'),
  aiClear: $('#aiClear'),
  aiSave: $('#aiSave'),
  recStatus: $('#recStatus'),
  recList: $('#recList'),
  waveHero: $('#waveHero'),
  waveVisual: $('#waveVisual'),
  wavePlay: $('#wavePlay'),
  wavePlayLabel: $('#wavePlayLabel'),
  waveRefresh: $('#waveRefresh'),
  waveRefreshLabel: $('#waveRefreshLabel'),
  waveHint: $('#waveHint'),
  waveSub: $('#waveSub'),
  waveModeRow: $('#waveModeRow'),
  waveModeWave: $('#waveModeWave'),
  waveModeAi: $('#waveModeAi'),
  waveAiToggle: $('#waveAiToggle'),
  waveStatus: $('#waveStatus'),
  waveList: $('#waveList'),
  waveNavBtn: $('.side-link-wave'),
  main: $('#main'),
  player: $('#player'),
  playerArt: $('#playerArt'),
  playerTitle: $('#playerTitle'),
  playerArtist: $('#playerArtist'),
  playerLike: $('#playerLike'),
  playerDislike: $('#playerDislike'),
  btnPlay: $('#btnPlay'),
  btnPrev: $('#btnPrev'),
  btnNext: $('#btnNext'),
  btnShuffle: $('#btnShuffle'),
  btnRepeat: $('#btnRepeat'),
  btnMute: $('#btnMute'),
  volume: $('#volume'),
  waveform: $('#waveform'),
  timeCurrent: $('#timeCurrent'),
  timeTotal: $('#timeTotal'),
  toast: $('#toast'),
  audio: $('#audio'),
  sideLinks: $$('.side-link'),
};

/* ------------------------------------------------------------
   Сохранение сессии: вкладка, жанр, поиск и прокрутка
   ------------------------------------------------------------ */

let sessionTimer = 0;

function saveSession() {
  const view = state.view;
  writeStorage(STORAGE.session, {
    view,
    genre: state.genre,
    q: view === 'search' ? state.search.q : '',
    playlistId: view === 'playlist' ? String(state.playlistId || '') : '',
    // Поисковый запрос, из результатов которого открыт плейлист («← Назад к поиску»).
    playlistQ: view === 'playlist' ? String(state.playlistQ || '') : '',
    scroll: Math.round(els.main.scrollTop || 0),
    at: Date.now(),
  });
}

function saveSessionSoon() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(saveSession, 250);
}

function loadSession() {
  const saved = readStorage(STORAGE.session, null);
  if (!saved || typeof saved !== 'object') return null;
  // Старые версии сохраняли отдельные вкладки «Плейлисты» и «Поиск плейлистов»:
  // теперь плейлисты ищутся вместе с треками через общий поиск.
  if (saved.view === 'playlists') saved.view = 'home';
  if (saved.view === 'playlist-search') saved.view = saved.q ? 'search' : 'home';
  const allowed = ['home', 'trending', 'liked', 'search', 'playlist', 'wave', 'settings'];
  if (!allowed.includes(saved.view)) return null;
  if (typeof saved.q !== 'string') saved.q = '';
  if (typeof saved.playlistId !== 'string') saved.playlistId = '';
  if (typeof saved.playlistQ !== 'string') saved.playlistQ = '';
  if (saved.view === 'search' && !saved.q) saved.view = 'home';
  if (saved.view === 'playlist' && !/^\d+$/.test(saved.playlistId)) saved.view = 'home';
  if (!Number.isFinite(saved.scroll) || saved.scroll < 0) saved.scroll = 0;
  if (typeof saved.genre !== 'string') saved.genre = 'all';
  return saved;
}

function restoreScroll(saved) {
  const top = Number(saved?.scroll) || 0;
  if (top <= 0) return;
  requestAnimationFrame(() => {
    els.main.scrollTop = top;
  });
}

/* ------------------------------------------------------------
   Состояние
   ------------------------------------------------------------ */

const STORAGE = {
  liked: 'sc.liked.v1',
  volume: 'sc.volume.v1',
  repeat: 'sc.repeat.v1',
  genre: 'sc.genre.v1',
  session: 'sc.session.v1',
  history: 'sc.history.v1',
  waveBanned: 'sc.wave-banned.v1',
  blockedArtists: 'sc.blocked-artists.v1',
  waveMode: 'sc.wave-mode.v1',
};

const MAX_BLOCKED_ARTISTS = 300;

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* приватный режим — не страшно */
  }
}

function sanitizeIdList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const v of raw) {
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Ключ исполнителя для сравнения — как normText на сервере. */
function artistKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function sanitizeArtistNames(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const value of raw) {
    const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    const key = artistKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= MAX_BLOCKED_ARTISTS) break;
  }
  return out;
}

function isArtistBlocked(name) {
  const key = artistKey(name);
  if (!key) return false;
  return state.blockedArtists.some((item) => artistKey(item) === key);
}

function filterBlockedTracks(list) {
  if (!Array.isArray(list)) return [];
  if (!state.blockedArtists.length) return list;
  return list.filter((track) => track && !isArtistBlocked(track.artist));
}

const state = {
  view: 'home',
  genre: readStorage(STORAGE.genre, 'all'),
  waveMode: readStorage(STORAGE.waveMode, 'wave') === 'ai' ? 'ai' : 'wave',
  tracks: [],
  queue: [],
  index: -1,
  current: null,
  playing: false,
  loading: false,
  shuffle: false,
  repeat: readStorage(STORAGE.repeat, 'off'),
  liked: readStorage(STORAGE.liked, []),
  history: sanitizeIdList(readStorage(STORAGE.history, [])),
  blockedArtists: sanitizeArtistNames(readStorage(STORAGE.blockedArtists, [])),
  searchRaw: [],
  playlistRawTracks: [],
  wave: {
    active: false,
    loading: false,
    error: '',
    tracks: [],
    seen: [],
    banned: sanitizeIdList(readStorage(STORAGE.waveBanned, [])),
    tasteRev: 0,
    anchor: null,
    personalized: false,
    seedCount: 0,
    extendPromise: null,
    extendError: '',
    playingNext: false,
    failSkips: 0,
    gen: 0,
  },
  search: { q: '', total: 0, hasMore: false, offset: 0, appending: false },
  playlistSearch: { q: '', total: 0, hasMore: false, offset: 0, appending: false },
  duration: 0,
  feedCache: new Map(),
  playlists: [],
  playlist: null,
  playlistId: '',
  playlistQ: '',
  requestSeq: 0,
  ai: {
    config: null,
    configPromise: null,
    configError: false,
    saving: false,
    loading: false,
    tracks: [],
    error: '',
    errorCode: '',
    sig: '',
    seq: 0,
    seen: new Set(),
    formProvider: '',
  },
};

let hls = null;
let playSeq = 0;
let recoveries = 0;
let recovering = false;

const audio = els.audio;

/* ------------------------------------------------------------
   Генерация «волны»
   ------------------------------------------------------------ */

function hashSeed(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BAR_COUNT = 256;
const barsCache = new Map();

function barsFor(id) {
  const key = String(id);
  const cached = barsCache.get(key);
  if (cached) return cached;

  const rnd = mulberry32(hashSeed(id));
  const bars = new Array(BAR_COUNT);
  let level = 0.45;

  for (let i = 0; i < BAR_COUNT; i++) {
    level += (rnd() - 0.5) * 0.24;
    // редкие «пики», как у настоящих волн SoundCloud
    if (rnd() < 0.05) level = 0.75 + rnd() * 0.25;
    // плавные секции с quieter-частями
    if (rnd() < 0.015) level = 0.12 + rnd() * 0.15;
    bars[i] = clamp(level, 0.08, 1);
  }
  barsCache.set(key, bars);
  return bars;
}

function drawWave(canvas, id, progress, options = {}) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  if (w < 2 || h < 2) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const barW = options.barW || 2.5;
  const gap = options.gap || 1.5;
  const count = Math.max(6, Math.floor((w + gap) / (barW + gap)));
  const bars = barsFor(id || 'empty');
  const played = options.played || '#ff5500';
  const rest = options.rest || '#3b3b42';
  const totalW = count * (barW + gap) - gap;
  const offset = (w - totalW) / 2;
  const p = clamp(progress || 0, 0, 1);

  for (let i = 0; i < count; i++) {
    const sample = bars[Math.floor((i * BAR_COUNT) / count)];
    const barH = Math.max(2, sample * (h - 4));
    const x = offset + i * (barW + gap);
    const y = (h - barH) / 2;
    ctx.fillStyle = (x + barW / 2) / w <= p ? played : rest;
    ctx.fillRect(x, y, barW, barH);
  }
}

/* ------------------------------------------------------------
   API
   ------------------------------------------------------------ */

async function api(path) {
  const res = await fetch(path);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(data?.error || `Ошибка ${res.status}`);
  return data;
}

async function apiPost(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error('Нет связи с сервером плеера. Попробуйте ещё раз.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Ошибка ${res.status}`);
    if (data?.code) err.code = data.code;
    throw err;
  }
  return data;
}

/* ------------------------------------------------------------
   Тост
   ------------------------------------------------------------ */

let toastTimer = 0;

function hideToast() {
  clearTimeout(toastTimer);
  els.toast.classList.remove('is-visible');
}

function toast(message, isError = false, action = null) {
  els.toast.innerHTML = '';
  els.toast.classList.toggle('is-error', Boolean(isError));
  els.toast.classList.toggle('has-action', Boolean(action));
  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  els.toast.appendChild(text);
  if (action && typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label || 'Вернуть';
    btn.addEventListener('click', () => {
      hideToast();
      action.onClick();
    });
    els.toast.appendChild(btn);
  }
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, action ? 6500 : 3400);
}

/* ------------------------------------------------------------
   Лайки
   ------------------------------------------------------------ */

const isLiked = (id) => state.liked.some((t) => t.id === id);

function toggleLike(track) {
  if (!track) return;
  if (isLiked(track.id)) {
    state.liked = state.liked.filter((t) => t.id !== track.id);
  } else {
    // Пояснение ИИ («reason») в лайках не храним — оно нужно только в подборке.
    const entry = { ...track };
    delete entry.reason;
    state.liked = [entry, ...state.liked];
  }
  writeStorage(STORAGE.liked, state.liked);
  syncLikes();
  if (state.view === 'liked') {
    // Локальные лайки/анлайки не повод заново спрашивать ИИ.
    state.ai.sig = likedSig();
    renderLiked({ keepScroll: true });
  }
  if (state.view === 'wave') {
    if (state.waveMode === 'ai') {
      // Лайк рекомендованного трека не должен пересобирать подборку на месте;
      // а вот первый лайк при пустой подборке — повод её загрузить.
      if (state.ai.tracks.length && state.liked.length > 0) {
        state.ai.sig = likedSig();
      } else {
        renderRecs();
      }
    }
    updateWaveUI();
  }
}

function syncLikes() {
  $$('[data-like-id]').forEach((btn) => {
    const liked = isLiked(Number(btn.dataset.likeId));
    btn.classList.toggle('is-liked', liked);
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', liked ? '#i-heart-fill' : '#i-heart');
  });
  if (state.current) {
    els.playerLike.classList.toggle('is-liked', isLiked(state.current.id));
    els.playerLike.querySelector('use').setAttribute(
      'href',
      isLiked(state.current.id) ? '#i-heart-fill' : '#i-heart',
    );
  }
}

/* ------------------------------------------------------------
   Отрисовка списка
   ------------------------------------------------------------ */

function rowHTML(track, index, { reason = '', wave = false } = {}) {
  const liked = isLiked(track.id);
  const artistName = `<span class="row-artist-name" data-artist="${esc(track.artist)}" title="Правый клик — не включать треки исполнителя">${esc(track.artist)}</span>`;
  const artistLine = reason
    ? `<div class="row-artist has-why">${artistName}<span class="row-why" title="${esc(reason)}">${esc(reason)}</span></div>`
    : `<div class="row-artist">${artistName}</div>`;
  // В «Моей волне» вместо счётчика прослушиваний — кнопка «не нравится».
  const playsCell = wave
    ? ''
    : `<div class="row-plays">${track.plays ? `${formatCount(track.plays)} прослуш.` : ''}</div>`;
  const dislikeBtn = wave
    ? `<button class="row-dislike" type="button" data-dislike-id="${track.id}" aria-label="Не нравится — убрать трек и его исполнителя из волны" title="Не нравится — убрать трек и его исполнителя из волны"><svg><use href="#i-dislike" /></svg></button>`
    : '';
  return `
    <div class="track-row" data-index="${index}" data-track-id="${track.id}">
      <div class="row-handle">
        <span class="row-num">${index + 1}</span>
        <span class="row-eq"><i></i><i></i><i></i></span>
        <button class="row-play" type="button" tabindex="-1" aria-label="Играть">
          <svg><use href="#i-play" /></svg>
        </button>
      </div>
      <img class="row-art" src="${esc(track.artwork || PLACEHOLDER_ART)}" alt="" loading="lazy" />
      <div class="row-info">
        <div class="row-title" title="${esc(track.title)}">${esc(track.title)}</div>
        ${artistLine}
      </div>
      <canvas class="row-wave" data-wave-id="${track.id}"></canvas>
      ${playsCell}
      <div class="row-dur">${formatTime(track.duration / 1000)}</div>
      <button class="row-like ${liked ? 'is-liked' : ''}" type="button" data-like-id="${track.id}" aria-label="В мою музыку">
        <svg><use href="#i-heart${liked ? '-fill' : ''}" /></svg>
      </button>
      ${dislikeBtn}
    </div>`;
}

function attachArtFallbacks(root, selector = '.row-art') {
  $$(selector, root).forEach((img) => {
    img.addEventListener('error', () => {
      if (img.src !== PLACEHOLDER_ART) img.src = PLACEHOLDER_ART;
    });
  });
}

function paintRowWaves(root) {
  $$('.row-wave', root).forEach((canvas) => {
    const id = canvas.dataset.waveId;
    const isCurrent = state.current && String(state.current.id) === id;
    drawWave(canvas, id, isCurrent ? currentProgress() : 0, {
      barW: 2,
      gap: 1.6,
      rest: isCurrent ? 'rgba(255, 85, 0, 0.28)' : '#33333a',
    });
  });
}

const paintRafs = new WeakMap();
function schedulePaintRowWaves(root = els.trackList) {
  cancelAnimationFrame(paintRafs.get(root) || 0);
  paintRafs.set(
    root,
    requestAnimationFrame(() => paintRowWaves(root)),
  );
}

function renderList(tracks, emptyOptions = {}) {
  if (!tracks.length) {
    els.trackList.innerHTML = emptyHTML(emptyOptions);
    els.loadMore.hidden = true;
    return;
  }
  els.trackList.innerHTML = tracks.map(rowHTML).join('');
  attachArtFallbacks(els.trackList);
  markActiveRows();
  schedulePaintRowWaves();
  scheduleFirstPrefetch(tracks);
}

function emptyHTML({ title = 'Ничего не найдено', text = 'Попробуйте другой запрос.' } = {}) {
  return `
    <div class="empty">
      <svg><use href="#i-search" /></svg>
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
    </div>`;
}

function renderSkeleton(count = 8) {
  const row = `
    <div class="skeleton-row">
      <div class="sk sk-line" style="width:18px;justify-self:center"></div>
      <div class="sk sk-art"></div>
      <div><div class="sk sk-line" style="width:55%;margin-bottom:8px"></div><div class="sk sk-line short"></div></div>
      <div class="sk sk-line" style="height:16px"></div>
      <div class="sk sk-line" style="width:60px;justify-self:end"></div>
      <div class="sk sk-line" style="width:34px;justify-self:end"></div>
      <div></div>
    </div>`;
  els.trackList.innerHTML = row.repeat(count);
  els.loadMore.hidden = true;
}

function markActiveRows() {
  $$('#trackList .track-row, #recList .track-row, #waveList .track-row').forEach((row) => {
    const id = Number(row.dataset.trackId);
    const active = state.current && state.current.id === id;
    row.classList.toggle('is-active', Boolean(active));
    row.classList.toggle('is-playing', Boolean(active) && state.playing);
  });
}

/* ------------------------------------------------------------
   Заголовки
   ------------------------------------------------------------ */

function setSection(title, meta = '') {
  els.sectionTitle.textContent = title;
  els.sectionMeta.textContent = meta;
}

function trackCount(n) {
  return `${n} ${plural(n, 'трек', 'трека', 'треков')}`;
}

function genreLabel(key) {
  return GENRES.find((g) => g.key === key)?.label || 'Все';
}

function feedTitle(genre) {
  if (state.view === 'trending') return 'Тренды SoundCloud';
  return genre === 'all' ? 'Сейчас в тренде' : genreLabel(genre);
}

/* ------------------------------------------------------------
   Данные: лента
   ------------------------------------------------------------ */

/** Показывает загруженную ленту, отфильтровав треки скрытых исполнителей. */
function showFeedTracks(raw) {
  state.tracks = filterBlockedTracks(raw);
  setSection(
    feedTitle(state.genre),
    state.tracks.length
      ? state.view === 'trending'
        ? 'Самое популярное прямо сейчас'
        : trackCount(state.tracks.length)
      : '',
  );
  const emptyOptions = raw.length
    ? {
        title: 'Все треки скрыты',
        text: 'Среди загруженных треков — только исключённые исполнители. Верните их в «Настройках» или выберите другой жанр.',
      }
    : { title: 'Здесь пока пусто', text: 'Попробуйте другой жанр.' };
  renderList(state.tracks, emptyOptions);
  els.loadMore.hidden = true;
  els.chips.hidden = false;
  updateChipStates();
  saveSession();
}

async function loadFeed(genre = state.genre, { force = false } = {}) {
  const seq = ++state.requestSeq;
  state.genre = genre;
  writeStorage(STORAGE.genre, genre);

  const cacheKey = genre;
  const cached = state.feedCache.get(cacheKey);
  if (cached && !force) {
    showFeedTracks(cached);
    return;
  }

  renderSkeleton();
  els.loadMore.hidden = true;
  setSection(feedTitle(genre), 'Загружаем…');

  try {
    const data = await api(`/api/feed?genre=${encodeURIComponent(genre)}&limit=50`);
    if (seq !== state.requestSeq) return;
    const raw = (Array.isArray(data.tracks) ? data.tracks : []).filter(Boolean);
    state.feedCache.set(cacheKey, raw);
    showFeedTracks(raw);
  } catch (err) {
    if (seq !== state.requestSeq) return;
    els.trackList.innerHTML = emptyHTML({
      title: 'Не удалось загрузить музыку',
      text: err.message,
    });
    setSection('Ошибка', '');
  }
}

/* ------------------------------------------------------------
   Данные: поиск
   ------------------------------------------------------------ */

let searchTimer = 0;

function searchSummary() {
  const parts = [];
  if (state.search.total) parts.push(trackCount(state.search.total));
  if (state.playlistSearch.total) parts.push(playlistsTotal(state.playlistSearch.total));
  return parts.length ? parts.join(' · ') : 'Ничего не найдено';
}

function renderSearchLoading(q) {
  els.searchPlaylists.hidden = false;
  els.searchPlaylistsMeta.textContent = '';
  els.searchPlaylistsMore.hidden = true;
  els.searchPlaylistsGrid.innerHTML = playlistSkeleton(7);
  els.searchPlaylistsPrev.disabled = true;
  els.searchPlaylistsNext.disabled = true;
  els.searchTracksHead.hidden = true;
  renderSkeleton(6);
  setSection(`Поиск: «${q}»`, 'Ищем…');
}

function renderSearchPlaylists({ error = '' } = {}) {
  const list = state.playlists;
  if (!list.length && !error) {
    els.searchPlaylists.hidden = true;
    els.searchPlaylistsGrid.innerHTML = '';
    els.searchPlaylistsMore.hidden = true;
    return;
  }
  els.searchPlaylists.hidden = false;
  els.searchPlaylistsMeta.textContent = error
    ? ''
    : playlistsTotal(state.playlistSearch.total || list.length);
  els.searchPlaylistsMore.hidden = Boolean(error) || !state.playlistSearch.hasMore;
  els.searchPlaylistsMore.disabled = false;
  els.searchPlaylistsMore.textContent = 'Показать ещё';
  if (error) {
    els.searchPlaylistsGrid.innerHTML = `<p class="strip-note is-error">${esc(error)}</p>`;
    els.searchPlaylistsPrev.disabled = true;
    els.searchPlaylistsNext.disabled = true;
    return;
  }
  els.searchPlaylistsGrid.innerHTML = list.map(playlistCardHTML).join('');
  attachArtFallbacks(els.searchPlaylistsGrid, '.playlist-card-art img');
  requestAnimationFrame(updatePlaylistStripButtons);
}

function renderSearchResults({ tracksError = '', playlistsError = '' } = {}) {
  if (state.view !== 'search') return;
  const q = state.search.q;
  const hasTracks = state.tracks.length > 0;

  renderSearchPlaylists({ error: playlistsError });
  const showPlaylists = !els.searchPlaylists.hidden;

  const summary = searchSummary();
  setSection(
    `Поиск: «${q}»`,
    (tracksError || playlistsError) && summary === 'Ничего не найдено' ? 'Ошибка поиска' : summary,
  );

  const allTracksHidden = !hasTracks && !tracksError && state.searchRaw.length > 0;
  els.searchTracksHead.hidden = !(
    showPlaylists &&
    (hasTracks || tracksError || allTracksHidden)
  );

  if (hasTracks) {
    renderList(state.tracks, {
      title: 'Ничего не найдено',
      text: 'Попробуйте другое название или исполнителя.',
    });
  } else if (tracksError) {
    els.trackList.innerHTML = emptyHTML({ title: 'Ошибка поиска треков', text: tracksError });
  } else if (allTracksHidden) {
    els.trackList.innerHTML = emptyHTML({
      title: 'Все найденные треки скрыты',
      text: 'Среди найденных треков — только исключённые исполнители. Верните их в «Настройках».',
    });
  } else if (showPlaylists) {
    // Нашлись только плейлисты — пустую заглушку для треков не показываем.
    els.trackList.innerHTML = '';
  } else {
    els.trackList.innerHTML = emptyHTML({
      title: 'Ничего не найдено',
      text: 'Попробуйте другое название, исполнителя или ключевое слово.',
    });
  }

  els.loadMore.hidden = Boolean(tracksError) || !state.search.hasMore;
  els.loadMore.disabled = false;
  els.chips.hidden = true;
  saveSession();
}

/** После скрытия/возврата исполнителя перерисовывает поиск из уже загруженных треков. */
function refreshSearchFromBlock() {
  if (state.view !== 'search' || !state.search.q) return;
  state.tracks = filterBlockedTracks(state.searchRaw);
  renderSearchResults();
}

/** Один поиск — и треки, и плейлисты: запросы уходят параллельно. */
async function runSearch(query) {
  const q = query.trim();
  if (!q) return;
  clearTimeout(searchTimer);
  const seq = ++state.requestSeq;

  state.search = { q, total: 0, hasMore: false, offset: 0, appending: false };
  state.playlistSearch = { q, total: 0, hasMore: false, offset: 0, appending: false };
  state.tracks = [];
  state.searchRaw = [];
  state.playlists = [];
  els.searchClear.hidden = false;
  setView('search');
  renderSearchLoading(q);

  const [tracksRes, playlistsRes] = await Promise.allSettled([
    api(`/api/search?q=${encodeURIComponent(q)}&limit=30&offset=0`),
    api(`/api/playlists?q=${encodeURIComponent(q)}&limit=12&offset=0`),
  ]);
  if (seq !== state.requestSeq) return;

  let tracksError = '';
  if (tracksRes.status === 'fulfilled') {
    const data = tracksRes.value || {};
    const raw = (Array.isArray(data.tracks) ? data.tracks : []).filter((t) => t && t.id);
    state.searchRaw = raw;
    state.tracks = filterBlockedTracks(raw);
    state.search.total = Number(data.total) || raw.length;
    state.search.hasMore = Boolean(data.hasMore);
    state.search.offset = raw.length;
  } else {
    tracksError = tracksRes.reason?.message || 'Не удалось выполнить поиск';
  }

  let playlistsError = '';
  if (playlistsRes.status === 'fulfilled') {
    const data = playlistsRes.value || {};
    state.playlists = (Array.isArray(data.playlists) ? data.playlists : []).filter(Boolean);
    state.playlistSearch.total = Number(data.total) || state.playlists.length;
    state.playlistSearch.hasMore = Boolean(data.hasMore);
    state.playlistSearch.offset = state.playlists.length;
  } else {
    playlistsError = playlistsRes.reason?.message || 'Не удалось найти плейлисты';
  }

  renderSearchResults({ tracksError, playlistsError });
}

/** Догрузка следующей порции треков (кнопка «Показать ещё» под списком). */
async function loadMoreSearchTracks() {
  const q = state.search.q;
  if (!q || state.search.appending || !state.search.hasMore) return;
  state.search.appending = true;
  els.loadMore.disabled = true;
  const offset = state.search.offset || state.searchRaw.length;
  try {
    const data = await api(
      `/api/search?q=${encodeURIComponent(q)}&limit=30&offset=${offset}`,
    );
    if (state.view !== 'search' || state.search.q !== q) return;
    const rawAll = (Array.isArray(data.tracks) ? data.tracks : []).filter((t) => t && t.id);
    const known = new Set(state.searchRaw.map((t) => Number(t.id)));
    const rawFresh = rawAll.filter((t) => !known.has(Number(t.id)));
    state.searchRaw = [...state.searchRaw, ...rawFresh];
    state.tracks = filterBlockedTracks(state.searchRaw);
    if (Number(data.total)) state.search.total = Number(data.total);
    state.search.hasMore = Boolean(data.hasMore);
    // offset считаем по «сырым» трекам сервера, а не по видимым: скрытые
    // исполнители не должны сдвигать следующую страницу выдачи.
    state.search.offset = offset + rawAll.length;
    renderList(state.tracks, {
      title: 'Ничего не найдено',
      text: 'Попробуйте другое название или исполнителя.',
    });
    setSection(`Поиск: «${q}»`, searchSummary());
    els.loadMore.hidden = !state.search.hasMore;
    els.chips.hidden = true;
  } catch (err) {
    if (state.view === 'search' && state.search.q === q) {
      toast(err?.message || 'Не удалось загрузить ещё треки', true);
    }
  } finally {
    if (state.search.q === q) {
      state.search.appending = false;
      els.loadMore.disabled = false;
      els.loadMore.hidden = !state.search.hasMore;
    }
  }
}

/** Догрузка следующей порции плейлистов (кнопка «Показать ещё» в ленте). */
async function loadMoreSearchPlaylists() {
  const q = state.playlistSearch.q || state.search.q;
  if (!q || state.playlistSearch.appending || !state.playlistSearch.hasMore) return;
  state.playlistSearch.appending = true;
  els.searchPlaylistsMore.disabled = true;
  els.searchPlaylistsMore.textContent = 'Загружаем…';
  const offset = state.playlists.length;
  try {
    const data = await api(
      `/api/playlists?q=${encodeURIComponent(q)}&limit=12&offset=${offset}`,
    );
    if (state.view !== 'search' || state.search.q !== q) return;
    const known = new Set(state.playlists.map((p) => String(p.id)));
    const fresh = (Array.isArray(data.playlists) ? data.playlists : []).filter(
      (p) => p && !known.has(String(p.id)),
    );
    const base = state.playlists.length;
    state.playlists = [...state.playlists, ...fresh];
    if (Number(data.total)) state.playlistSearch.total = Number(data.total);
    state.playlistSearch.hasMore = Boolean(data.hasMore);
    state.playlistSearch.offset = state.playlists.length;
    els.searchPlaylistsMeta.textContent = playlistsTotal(
      state.playlistSearch.total || state.playlists.length,
    );
    els.searchPlaylistsMore.textContent = 'Показать ещё';
    els.searchPlaylistsMore.hidden = !state.playlistSearch.hasMore;
    if (fresh.length) {
      els.searchPlaylistsGrid.insertAdjacentHTML(
        'beforeend',
        fresh.map((p, i) => playlistCardHTML(p, base + i)).join(''),
      );
      attachArtFallbacks(els.searchPlaylistsGrid, '.playlist-card-art img');
      requestAnimationFrame(updatePlaylistStripButtons);
    }
    setSection(`Поиск: «${q}»`, searchSummary());
  } catch (err) {
    if (state.view === 'search' && state.search.q === q) {
      toast(err?.message || 'Не удалось загрузить ещё плейлисты', true);
      els.searchPlaylistsMore.textContent = 'Повторить';
    }
  } finally {
    if (state.search.q === q) {
      state.playlistSearch.appending = false;
      els.searchPlaylistsMore.disabled = false;
    }
  }
}

/* ------------------------------------------------------------
   Данные: моя музыка
   ------------------------------------------------------------ */

function renderLiked({ keepScroll = false } = {}) {
  ++state.requestSeq;
  clearTimeout(searchTimer);
  setView('liked', { keepScroll });
  state.tracks = filterBlockedTracks(state.liked);

  if (!state.liked.length) {
    setSection('Моя музыка', '');
    els.trackList.innerHTML = emptyHTML({
      title: 'Пока пусто',
      text: 'Нажимайте ♥ на треках, и они появятся здесь.',
    });
    els.loadMore.hidden = true;
  } else if (!state.tracks.length) {
    setSection('Моя музыка', '');
    els.trackList.innerHTML = emptyHTML({
      title: 'Все треки скрыты',
      text: 'Вы исключили исполнителей всех лайкнутых треков. Верните их в «Настройках» → «Скрытые исполнители».',
    });
    els.loadMore.hidden = true;
  } else {
    setSection('Моя музыка', trackCount(state.tracks.length));
    renderList(state.tracks);
    els.loadMore.hidden = true;
  }
  els.searchClear.hidden = true;
  els.searchInput.value = '';
  updateNavState();
  saveSession();
}

/* ------------------------------------------------------------
   ИИ-рекомендации для «Моей волны» и настройки ИИ
   ------------------------------------------------------------ */

function likedSig() {
  return state.liked
    .map((t) => t.id)
    .sort((a, b) => a - b)
    .join(',');
}

function ensureAiConfig({ force = false } = {}) {
  const ai = state.ai;
  if (ai.config && !force) return Promise.resolve(ai.config);
  if (ai.configPromise && !force) return ai.configPromise;
  ai.configError = false;
  const p = api('/api/ai/config')
    .then((cfg) => {
      ai.config = cfg;
      return cfg;
    })
    .catch(() => {
      ai.configError = true;
      return null;
    })
    .finally(() => {
      if (ai.configPromise === p) ai.configPromise = null;
    });
  ai.configPromise = p;
  return p;
}

function providerMeta(id) {
  return state.ai.config?.providers?.find((p) => p.id === id) || null;
}

function recsMessage(text, action = '', actionLabel = '', { error = false } = {}) {
  const btn = action
    ? `<button class="recs-btn" type="button" data-rec-action="${esc(action)}">${esc(actionLabel)}</button>`
    : '';
  return `<p>${esc(text)}</p>${btn}`;
}

function recSkeletonHTML(count = 4) {
  const row = `
    <div class="skeleton-row">
      <div class="sk sk-line" style="width:18px;justify-self:center"></div>
      <div class="sk sk-art"></div>
      <div><div class="sk sk-line" style="width:55%;margin-bottom:8px"></div><div class="sk sk-line short"></div></div>
      <div class="sk sk-line" style="height:16px"></div>
      <div class="sk sk-line" style="width:60px;justify-self:end"></div>
      <div class="sk sk-line" style="width:34px;justify-self:end"></div>
      <div></div>
    </div>`;
  return row.repeat(count);
}

async function loadRecommendations({ refresh = false } = {}) {
  const ai = state.ai;
  const cfg = ai.config;
  if (!cfg || !cfg.ready || !state.liked.length || ai.loading) return;

  const seq = ++ai.seq;
  const sig = likedSig();
  const likedPool = state.liked.filter((t) => !isArtistBlocked(t.artist));
  if (!likedPool.length) {
    ai.loading = false;
    ai.sig = sig;
    ai.tracks = [];
    ai.error =
      'Все исполнители из ваших лайков скрыты. Верните кого-нибудь из них в «Настройках» или поставьте новые лайки.';
    ai.errorCode = 'hidden';
    renderRecs();
    return;
  }
  if (refresh) {
    // Показываем новые треки: уже виденные просим исключить.
    for (const t of ai.tracks) ai.seen.add(t.id);
    if (ai.seen.size > 240) ai.seen = new Set([...ai.seen].slice(-180));
  } else if (ai.sig !== sig) {
    ai.seen.clear();
  }

  ai.loading = true;
  ai.error = '';
  ai.errorCode = '';
  renderRecs();

  const liked = likedPool.slice(0, 60).map((t) => ({
    id: t.id,
    title: t.title || '',
    artist: t.artist || '',
    genre: t.genre || '',
  }));
  const exclude = refresh ? [...ai.seen] : [];

  try {
    const data = await apiPost('/api/ai/recommendations', {
      liked,
      exclude,
      blockedArtists: state.blockedArtists.slice(0, MAX_BLOCKED_ARTISTS),
      refresh,
      limit: 12,
    });
    if (seq !== ai.seq) return;
    const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
    ai.tracks = filterBlockedTracks(tracks).map((t) => ({
      ...t,
      reason: typeof t.reason === 'string' ? t.reason : '',
    }));
    for (const t of ai.tracks) ai.seen.add(t.id);
    ai.sig = sig;
    if (!ai.tracks.length) {
      ai.error = 'Подходящих новых треков не нашлось. Попробуйте обновить подборку.';
    }
  } catch (err) {
    if (seq !== ai.seq) return;
    ai.sig = sig; // автоматически не повторяем — только по кнопке
    ai.error = err?.message || 'Не удалось получить рекомендации';
    ai.errorCode = err?.code || '';
  } finally {
    if (seq === ai.seq) {
      ai.loading = false;
      renderRecs();
    }
  }
}

function renderRecs() {
  if (state.view !== 'wave' || state.waveMode !== 'ai') return;
  renderRecsInner();
}

function renderRecsInner() {
  const ai = state.ai;
  const cfg = ai.config;
  const hasLikes = state.liked.length > 0;
  const hasVisibleLikes = state.liked.some((t) => !isArtistBlocked(t.artist));
  const ready = Boolean(cfg && cfg.ready);
  const sig = likedSig();

  // Появились новые лайки (или впервые открыли ИИ-подборку) — подбираем.
  if (ready && hasLikes && hasVisibleLikes && !ai.loading && ai.sig !== sig) {
    loadRecommendations();
    return;
  }

  let meta = '';
  if (ai.loading) meta = 'Подбираем…';
  else if (ready && ai.tracks.length) meta = trackCount(ai.tracks.length);
  setSection('ИИ-подборка', meta);

  let status = '';
  let statusError = false;
  if (!cfg) {
    if (ai.configError) {
      status = recsMessage('Не удалось загрузить настройки ИИ.', 'reload-config', 'Повторить');
      statusError = true;
    } else {
      status = recsMessage('Загружаем настройки ИИ…');
    }
  } else if (!ready) {
    status = recsMessage(
      'ИИ-рекомендации не настроены. Откройте «Настройки» и вставьте API-ключ выбранного провайдера — ключ хранится только на этом компьютере.',
      'settings',
      'Открыть настройки',
    );
  } else if (!hasLikes) {
    status = recsMessage(
      'Поставьте ♥ нескольким трекам — и здесь появится персональная подборка от ИИ.',
    );
  } else if (!hasVisibleLikes) {
    status = recsMessage(
      'Все исполнители из ваших лайков скрыты. Верните их в «Настройках» → «Скрытые исполнители» или поставьте лайки другим трекам.',
      'settings',
      'Настройки',
    );
  } else if (ai.error) {
    statusError = true;
    status =
      ai.errorCode === 'no_api_key' || ai.errorCode === 'bad_config'
        ? recsMessage(ai.error, 'settings', 'Настроить ИИ', { error: true })
        : recsMessage(ai.error, 'retry', 'Повторить', { error: true });
  }

  if (status) {
    els.recStatus.innerHTML = status;
    els.recStatus.classList.toggle('is-error', statusError);
    els.recStatus.hidden = false;
  } else {
    els.recStatus.hidden = true;
    els.recStatus.innerHTML = '';
    els.recStatus.classList.remove('is-error');
  }

  if (!ready || !hasLikes || !hasVisibleLikes) {
    els.recList.hidden = true;
    els.recList.innerHTML = '';
    updateWaveUI();
    return;
  }

  if (ai.loading && !ai.tracks.length) {
    els.recList.hidden = false;
    els.recList.innerHTML = recSkeletonHTML(4);
    updateWaveUI();
    return;
  }

  if (ai.tracks.length) {
    syncQueueWithAi();
    els.recList.hidden = false;
    els.recList.innerHTML = ai.tracks
      .map((t, i) => rowHTML(t, i, { reason: t.reason || '' }))
      .join('');
    attachArtFallbacks(els.recList);
    markActiveRows();
    schedulePaintRowWaves(els.recList);
    updateWaveUI();
    return;
  }

  els.recList.hidden = true;
  els.recList.innerHTML = '';
  updateWaveUI();
}

function resetAiRecommendations() {
  const ai = state.ai;
  ai.seq += 1;
  ai.loading = false;
  ai.tracks = [];
  ai.error = '';
  ai.errorCode = '';
  ai.sig = '';
  ai.seen = new Set();
}

function fillProviderSelect(selected) {
  const providers = state.ai.config?.providers || [];
  els.aiProvider.innerHTML = providers
    .map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`)
    .join('');
  if (selected) els.aiProvider.value = selected;
}

function updateAiKeyPlaceholder() {
  const cfg = state.ai.config;
  if (cfg?.source === 'env') {
    els.aiKey.placeholder = cfg.keyHint
      ? `Ключ задан переменной окружения (…${cfg.keyHint}). Введите новый, чтобы заменить`
      : 'Ключ задан переменной окружения SC_AI_API_KEY';
  } else if (cfg?.hasKey) {
    els.aiKey.placeholder = `Ключ сохранён (…${cfg.keyHint}). Оставьте пустым, чтобы не менять`;
  } else {
    els.aiKey.placeholder = 'Вставьте API-ключ';
  }
}

function showAiConfigError(message) {
  els.aiConfigError.textContent = message || '';
  els.aiConfigError.hidden = !message;
}

/** Заполняет форму настроек ИИ сохранёнными значениями (ключ не показываем). */
function syncAiConfigForm() {
  const cfg = state.ai.config;
  if (!cfg) return;
  fillProviderSelect(cfg.provider);
  state.ai.formProvider = cfg.provider;
  els.aiModel.value = cfg.model || '';
  els.aiModel.placeholder = providerMeta(cfg.provider)?.model || 'Название модели';
  els.aiKey.value = '';
  els.aiKey.type = 'password';
  els.aiKeyToggle.textContent = 'Показать';
  els.aiBaseUrl.value = cfg.provider === 'custom' ? cfg.baseUrl || '' : '';
  els.aiBaseField.hidden = cfg.provider !== 'custom';
  els.aiClear.hidden = cfg.source !== 'file';
  els.aiClear.disabled = false;
  showAiConfigError('');
  updateAiKeyPlaceholder();
  renderAiSettings();
}

/** Короткий статус подключения ИИ в карточке «Настройки». */
function renderAiSettings() {
  const ai = state.ai;
  const cfg = ai.config;
  let text = 'Загружаем настройки…';
  let mode = '';
  let retry = false;
  if (!cfg) {
    if (ai.configError) {
      text = 'Не удалось загрузить настройки ИИ.';
      mode = 'is-error';
      retry = true;
    }
  } else if (cfg.ready) {
    const label = providerMeta(cfg.provider)?.label || cfg.provider || 'ИИ';
    text = `Подключено: ${label}${cfg.model ? ` · ${cfg.model}` : ''}. Включите тумблер «ИИ-рекомендации» в «Моей волне».`;
    mode = 'is-ready';
  } else if (cfg.hasKey) {
    text = 'Ключ сохранён, но настройки неполные — проверьте провайдера, модель и адрес API.';
    mode = 'is-warn';
  } else {
    text = 'Ключ не настроен. Вставьте API-ключ, чтобы включить ИИ-рекомендации в «Моей волне».';
  }
  if (els.settingsAiSub) {
    els.settingsAiSub.textContent = text;
    els.settingsAiSub.classList.toggle('is-ready', mode === 'is-ready');
    els.settingsAiSub.classList.toggle('is-error', mode === 'is-error');
    els.settingsAiSub.classList.toggle('is-warn', mode === 'is-warn');
  }
  if (els.settingsAiRetry) els.settingsAiRetry.hidden = !retry;
}

/* ------------------------------------------------------------
   Настройки
   ------------------------------------------------------------ */

function renderDataSettings() {
  const hist = state.history.length;
  els.historyMeta.textContent = hist
    ? `${hist} ${plural(hist, 'трек', 'трека', 'треков')} · волна учитывает недавно прослушанное`
    : 'Пока пусто · прослушанные треки помогают волне подстраиваться под вкус';
  els.clearHistory.disabled = hist === 0;

  const disliked = state.wave.banned.length;
  els.waveBannedMeta.textContent = disliked
    ? `${disliked} ${plural(disliked, 'трек', 'трека', 'треков')} · эти треки, их исполнители и похожие на них реже попадают в волну`
    : 'Пока пусто · дизлайки помогают волне не повторять нелюбимое';
  els.clearWaveDislikes.disabled = disliked === 0;
}

function openSettings() {
  clearTimeout(searchTimer);
  ++state.requestSeq;
  els.searchInput.value = '';
  els.searchClear.hidden = true;
  setView('settings');
  setSection('Настройки', 'ИИ, скрытые исполнители и данные');
  renderBlockedArtists();
  renderDataSettings();
  renderAiSettings();
  const hadConfig = Boolean(state.ai.config);
  if (hadConfig) syncAiConfigForm();
  ensureAiConfig().then((cfg) => {
    if (state.view !== 'settings') return;
    renderAiSettings();
    if (cfg && !hadConfig) syncAiConfigForm();
  });
  saveSession();
}

/* ------------------------------------------------------------
   Данные: плейлисты
   ------------------------------------------------------------ */

function playlistCount(n) {
  return `${n} ${plural(n, 'трек', 'трека', 'треков')}`;
}

function playlistsTotal(n) {
  if (n >= 1000) return `${formatCount(n)} плейлистов`;
  return `${n} ${plural(n, 'плейлист', 'плейлиста', 'плейлистов')}`;
}

function playlistSkeleton(count = 12) {
  const card = `
    <div class="playlist-card is-skeleton">
      <span class="sk playlist-sk-art"></span>
      <span class="sk sk-line" style="margin-top:12px;width:86%"></span>
      <span class="sk sk-line short" style="margin-top:8px"></span>
    </div>`;
  return card.repeat(count);
}

function playlistCardHTML(p, index) {
  return `
    <button class="playlist-card" type="button" data-playlist-id="${esc(p.id)}" data-playlist-index="${index}">
      <span class="playlist-card-art">
        <img src="${esc(p.artwork || PLACEHOLDER_ART)}" alt="" />
        <span class="playlist-card-play"><svg><use href="#i-play" /></svg></span>
      </span>
      <span class="playlist-card-title" title="${esc(p.title)}">${esc(p.title)}</span>
      <span class="playlist-card-author">${esc(p.author)}</span>
      <span class="playlist-card-meta">${esc(playlistCount(p.trackCount))}</span>
    </button>`;
}

/** Стрелки «‹ ›» у ленты плейлистов в поиске: активны, только если есть куда листать. */
function updatePlaylistStripButtons() {
  const strip = els.searchPlaylistsGrid;
  const max = Math.max(strip.scrollWidth - strip.clientWidth, 0);
  const left = strip.scrollLeft;
  els.searchPlaylistsPrev.disabled = left <= 2;
  els.searchPlaylistsNext.disabled = max <= 2 || left >= max - 2;
}

function scrollPlaylistStrip(direction) {
  const strip = els.searchPlaylistsGrid;
  const amount = Math.max(Math.round(strip.clientWidth * 0.8), 240);
  strip.scrollBy({ left: direction * amount, behavior: 'smooth' });
}

function renderPlaylistHero(pl, ready = false) {
  els.playlistTitle.textContent = pl.title || 'Плейлист';
  els.playlistTitle.title = pl.title || '';
  els.playlistAuthor.textContent = pl.author || '';
  els.playlistMeta.textContent = pl.trackCount ? playlistCount(pl.trackCount) : '';
  els.playlistCover.onerror = () => {
    if (els.playlistCover.src !== PLACEHOLDER_ART) els.playlistCover.src = PLACEHOLDER_ART;
  };
  els.playlistCover.src = pl.artwork || PLACEHOLDER_ART;
  els.playlistPlay.disabled = !ready;
  els.playlistShuffle.disabled = !ready;
}

function updatePlaylistBackLabel() {
  els.playlistBack.textContent = state.playlistQ ? '← Назад к поиску' : '← На главную';
}

/** Показывает треки открытого плейлиста без исполнителей из исключений. */
function renderPlaylistTracks() {
  const pl = state.playlist;
  if (!pl) return;
  const raw = state.playlistRawTracks;
  state.tracks = filterBlockedTracks(raw);
  renderPlaylistHero(pl, state.tracks.length > 0);
  if (raw.length !== state.tracks.length) {
    els.playlistMeta.textContent = `${trackCount(state.tracks.length)} · скрыто ${
      raw.length - state.tracks.length
    }`;
  }
  setSection('Плейлист', state.tracks.length ? trackCount(state.tracks.length) : '');
  const emptyOptions =
    raw.length && !state.tracks.length
      ? {
          title: 'Все треки плейлиста скрыты',
          text: 'В плейлисте остались только исключённые исполнители. Верните их в «Настройках».',
        }
      : {
          title: 'В плейлисте нет доступных треков',
          text: 'Возможно, авторы запретили воспроизведение. Откройте другой плейлист.',
        };
  renderList(state.tracks, emptyOptions);
  els.loadMore.hidden = true;
  saveSession();
}

async function openPlaylist(id, { restore = false, fromSearch = '' } = {}) {
  const seq = ++state.requestSeq;
  clearTimeout(searchTimer);
  state.playlistId = String(id);
  if (!restore) state.playlistQ = fromSearch || '';
  state.playlist = null;
  state.playlistRawTracks = [];
  setView('playlist');
  updatePlaylistBackLabel();
  els.searchInput.value = '';
  els.searchClear.hidden = true;
  els.loadMore.hidden = true;
  state.tracks = [];
  renderPlaylistHero({ id, title: 'Загрузка плейлиста…', author: '', trackCount: 0, artwork: '' }, false);
  renderSkeleton(6);
  setSection('Плейлист', 'Загружаем…');

  try {
    const data = await api(`/api/playlist?id=${encodeURIComponent(id)}`);
    if (seq !== state.requestSeq) return false;
    const pl = data.playlist;
    state.playlist = pl;
    state.playlistRawTracks = (Array.isArray(data.tracks) ? data.tracks : []).filter(Boolean);
    renderPlaylistTracks();
    return true;
  } catch (err) {
    if (seq !== state.requestSeq) return false;
    state.playlist = null;
    state.playlistRawTracks = [];
    renderPlaylistHero(
      { id, title: 'Не удалось открыть плейлист', author: '', trackCount: 0, artwork: '' },
      false,
    );
    els.trackList.innerHTML = emptyHTML({ title: 'Ошибка загрузки плейлиста', text: err.message });
    setSection('Плейлист', '');
    if (restore) return false;
    saveSession();
    return false;
  }
}

/* ------------------------------------------------------------
   Views
   ------------------------------------------------------------ */

function setView(view, { keepScroll = false } = {}) {
  state.view = view;
  if (view !== 'playlist') {
    state.playlistId = '';
    state.playlist = null;
    state.playlistQ = '';
  }
  els.hero.hidden = view !== 'home';
  els.waveHero.hidden = view !== 'wave';
  if (view !== 'wave') {
    els.waveList.hidden = true;
    els.waveStatus.hidden = true;
    els.recList.hidden = true;
    els.recStatus.hidden = true;
  }
  els.chips.hidden =
    view === 'liked' ||
    view === 'search' ||
    view === 'playlist' ||
    view === 'wave' ||
    view === 'settings';
  // Блок плейлистов в поиске показывает сам рендер результатов поиска.
  els.searchPlaylists.hidden = true;
  els.searchTracksHead.hidden = true;
  els.playlistHero.hidden = view !== 'playlist';
  els.settingsView.hidden = view !== 'settings';
  els.trackList.hidden = view === 'wave' || view === 'settings';
  els.loadMore.hidden = true;
  if (!keepScroll) els.main.scrollTop = 0;
  updateNavState();
  renderBlockedArtists();
  saveSession();
}

function updateNavState() {
  els.sideLinks.forEach((link) => {
    const view = link.dataset.view;
    link.classList.toggle('is-active', view === state.view);
  });
  els.btnLiked.classList.toggle('is-active', state.view === 'liked');
}

/* ------------------------------------------------------------
   Скрытые исполнители («не включать треки исполнителя»)
   ------------------------------------------------------------ */

function renderBlockedArtists() {
  const list = state.blockedArtists;
  const show = state.view === 'settings';
  els.blockedArtists.hidden = !show;
  if (!show) return;
  const n = list.length;
  els.blockedArtistsMeta.textContent = n
    ? `${n} ${plural(n, 'исполнитель', 'исполнителя', 'исполнителей')} · нажмите на имя, чтобы вернуть треки`
    : 'Пока никого нет';
  els.blockedRestoreAll.hidden = n < 2;
  els.blockedRestoreAll.disabled = n === 0;
  els.blockedArtistsEmpty.hidden = n > 0;
  els.blockedArtistsList.hidden = n === 0;
  els.blockedArtistsEmpty.innerHTML = n
    ? ''
    : 'Нажмите правой кнопкой мыши на имя исполнителя в списке треков или в плеере и выберите «Не включать треки исполнителя». Его треки пропадут из ленты, поиска, плейлистов, «Моей музыки», ИИ-подборки и «Моей волны».';
  els.blockedArtistsList.innerHTML = list
    .map(
      (name) =>
        `<button class="blocked-chip" type="button" data-unblock-artist="${esc(name)}" title="Снова включить треки исполнителя"><span>${esc(name)}</span><svg><use href="#i-close" /></svg></button>`,
    )
    .join('');
}

/** Сбрасывает состояние плеера, не трогая очередь и индексы. */
function resetPlayerState() {
  playSeq += 1;
  state.playing = false;
  state.current = null;
  state.duration = 0;
  resetAudioEngine();
  updatePlayerMeta(null);
  setLoading(false);
  markActiveRows();
  if (state.view === 'wave') renderWave();
}

/** Останавливает воспроизведение и очищает плеер (без сброса очереди). */
function stopPlayback() {
  resetPlayerState();
  state.index = -1;
  updateWaveUI();
}

/**
 * Убирает треки скрытых исполнителей из текущей очереди. Если играл такой
 * трек — переключает на следующий доступный, а если доступных нет,
 * останавливает плеер (в «Моей волне» — догружает следующую порцию).
 */
function syncQueueAfterBlock() {
  const cur = state.current;
  const curBlocked = Boolean(cur && isArtistBlocked(cur.artist));
  const oldQueue = state.queue;
  const oldIndex = state.index;
  const filtered = oldQueue.filter((t) => t && !isArtistBlocked(t.artist));

  if (state.wave.active) {
    if (filtered.length === oldQueue.length) return;
    const w = state.wave;
    state.queue = filtered;
    w.tracks = filtered;
    if (!curBlocked) {
      if (cur) {
        const ni = filtered.findIndex((t) => Number(t.id) === Number(cur.id));
        state.index = ni >= 0 ? ni : clamp(oldIndex, 0, Math.max(filtered.length - 1, 0));
      }
      markActiveRows();
      if (state.view === 'wave') renderWave();
      return;
    }
    const nextAfter =
      oldIndex >= 0
        ? oldQueue.slice(oldIndex + 1).find((t) => t && !isArtistBlocked(t.artist))
        : null;
    if (nextAfter) {
      const ni = filtered.findIndex((t) => Number(t.id) === Number(nextAfter.id));
      if (ni >= 0) {
        state.index = ni;
        if (state.view === 'wave') renderWave();
        playAt(ni);
        return;
      }
    }
    // Текущий трек был последним доступным — волна сама доберёт новую порцию.
    state.index = filtered.length ? filtered.length - 1 : -1;
    resetPlayerState();
    playNextWave();
    return;
  }

  if (!oldQueue.length) return;
  const nextAfter =
    cur && oldIndex >= 0
      ? oldQueue.slice(oldIndex + 1).find((t) => t && !isArtistBlocked(t.artist))
      : null;
  state.queue = filtered;
  if (!curBlocked) {
    if (cur) {
      const ni = filtered.findIndex((t) => Number(t.id) === Number(cur.id));
      state.index = ni >= 0 ? ni : clamp(oldIndex, 0, Math.max(filtered.length - 1, 0));
    }
    markActiveRows();
    return;
  }
  if (nextAfter) {
    const ni = filtered.findIndex((t) => Number(t.id) === Number(nextAfter.id));
    if (ni >= 0) {
      playAt(ni);
      return;
    }
  }
  if (state.repeat === 'all' && filtered.length) {
    playAt(0);
    return;
  }
  stopPlayback();
}

/** Перерисовывает открытый список после изменения списка скрытых исполнителей. */
function applyArtistBlockChange() {
  // Убираем скрытых из уже показанной подборки и просим пересчитать её
  // по оставшимся лайкам (renderRecs сам вызовет загрузку при необходимости).
  state.ai.tracks = filterBlockedTracks(state.ai.tracks);
  state.ai.sig = '';

  syncQueueAfterBlock();

  if (state.view === 'home' || state.view === 'trending') {
    loadFeed(state.genre);
  } else if (state.view === 'liked') {
    renderLiked({ keepScroll: true });
  } else if (state.view === 'search') {
    refreshSearchFromBlock();
  } else if (state.view === 'playlist') {
    renderPlaylistTracks();
  } else if (state.view === 'wave') {
    renderWave();
    renderRecs();
  }
  renderBlockedArtists();
}

function setArtistBlocked(artist, blocked, { silent = false } = {}) {
  const name = String(artist || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const key = artistKey(name);
  if (!key) return false;
  const was = isArtistBlocked(name);
  if (was === Boolean(blocked)) return false;

  if (blocked) {
    const saved = state.blockedArtists.find((item) => artistKey(item) === key) || name;
    state.blockedArtists = [
      ...state.blockedArtists.filter((item) => artistKey(item) !== key),
      saved,
    ];
    if (state.blockedArtists.length > MAX_BLOCKED_ARTISTS) {
      state.blockedArtists = state.blockedArtists.slice(-MAX_BLOCKED_ARTISTS);
    }
  } else {
    state.blockedArtists = state.blockedArtists.filter((item) => artistKey(item) !== key);
  }
  writeStorage(STORAGE.blockedArtists, state.blockedArtists);
  applyArtistBlockChange();

  if (!silent) {
    if (blocked) {
      toast(`Треки исполнителя «${name}» больше не включаются`, false, {
        label: 'Вернуть',
        onClick: () => {
          if (setArtistBlocked(name, false)) {
            toast(`Треки исполнителя «${name}» снова включены`);
          }
        },
      });
    } else {
      toast(`Треки исполнителя «${name}» снова включены`);
    }
  }
  return true;
}

let artistMenuArtist = '';

function closeArtistMenu() {
  if (els.artistMenu.hidden) return;
  els.artistMenu.hidden = true;
  artistMenuArtist = '';
}

function openArtistMenu(artist, x, y) {
  artistMenuArtist = artist;
  const blocked = isArtistBlocked(artist);
  els.artistMenuName.textContent = artist;
  els.artistMenuName.title = artist;
  els.artistMenuIcon.setAttribute('href', blocked ? '#i-check' : '#i-ban');
  els.artistMenuToggle.classList.toggle('is-restore', blocked);
  els.artistMenuLabel.textContent = blocked
    ? 'Снова включать треки исполнителя'
    : 'Не включать треки исполнителя';
  els.artistMenuHint.textContent = blocked
    ? 'Исполнитель снова появится в ленте, поиске и волне'
    : 'Скроем его треки из ленты, поиска, плейлистов и волны';
  els.artistMenu.hidden = false;
  els.artistMenu.style.left = '0px';
  els.artistMenu.style.top = '0px';
  const rect = els.artistMenu.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  // У края окна раскрываем меню в противоположную сторону от курсора
  // (например, у исполнителя в нижнем плеере — вверх, а не поверх плеера).
  let left = x;
  if (x + rect.width > window.innerWidth - margin) left = x - rect.width - gap;
  let top = y;
  if (y + rect.height > window.innerHeight - margin && y - rect.height - gap >= margin) {
    top = y - rect.height - gap;
  }
  left = clamp(left, margin, Math.max(margin, window.innerWidth - rect.width - margin));
  top = clamp(top, margin, Math.max(margin, window.innerHeight - rect.height - margin));
  els.artistMenu.style.left = `${Math.round(left)}px`;
  els.artistMenu.style.top = `${Math.round(top)}px`;
  els.artistMenuToggle.focus({ preventScroll: true });
}

/* ------------------------------------------------------------
   Чипы жанров
   ------------------------------------------------------------ */

function renderChips() {
  els.chips.innerHTML = GENRES.map(
    (g) => `<button class="chip ${g.key === state.genre ? 'is-active' : ''}" type="button" data-genre="${g.key}">${esc(g.label)}</button>`,
  ).join('');
}

function updateChipStates() {
  $$('#chips .chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.dataset.genre === state.genre);
  });
  updateNavState();
}

/* ------------------------------------------------------------
   «Моя волна» — бесконечный персональный поток
   ------------------------------------------------------------ */

const WAVE_BATCH = 12;
const WAVE_AHEAD = 3;
const WAVE_MAX_SEEN = 300;
const WAVE_MAX_BANNED = 300;
const WAVE_MAX_DISLIKES = 200;
const MAX_HISTORY = 40;

function shuffleCopy(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Запоминает прослушанное — история помогает волне понять вкус. */
function rememberPlayed(track) {
  const id = Number(track?.id);
  if (!Number.isInteger(id) || id <= 0) return;
  state.history = [id, ...state.history.filter((x) => x !== id)].slice(0, MAX_HISTORY);
  writeStorage(STORAGE.history, state.history);
}

function waveAnchorId() {
  const id = Number(state.current?.id);
  return state.wave.active || !Number.isInteger(id) || id <= 0 ? null : id;
}

/** В режиме ИИ-подборки очередь плеера повторяет список рекомендаций. */
function syncQueueWithAi() {
  const ai = state.ai;
  if (state.view !== 'wave' || state.waveMode !== 'ai' || !ai.tracks.length) return;
  const same =
    state.queue.length === ai.tracks.length &&
    state.queue.every((t, i) => Number(t.id) === Number(ai.tracks[i].id));
  if (same) return;
  const curId = state.current ? Number(state.current.id) : null;
  state.queue = [...ai.tracks];
  state.index = curId === null ? -1 : ai.tracks.findIndex((t) => Number(t.id) === curId);
  if (state.index < 0) state.index = -1;
  markActiveRows();
}

/**
 * Тело запроса к /api/wave. Каждый раз берём свежую случайную выборку
 * лайков и истории — так волна не зацикливается на одних исполнителях.
 */
function waveBody(anchor) {
  const w = state.wave;
  // Дизлайкнутые треки — не семена и не история: они больше не учат волну
  // «хорошему», а работают как отрицательный сигнал (dislikes ниже).
  const banned = new Set(w.banned);
  const likedIds = state.liked
    .filter((t) => !isArtistBlocked(t.artist) && !banned.has(Number(t.id)))
    .map((t) => Number(t.id))
    .filter((id) => Number.isInteger(id) && id > 0);
  const likedSet = new Set(likedIds);
  const histIds = state.history.filter(
    (id) => !likedSet.has(id) && !banned.has(id) && id !== anchor,
  );
  const seeds = [
    ...shuffleCopy(likedIds).slice(0, 9),
    ...shuffleCopy(histIds).slice(0, 3),
  ].filter((id) => id !== anchor);
  // Свежие дизлайки — первыми: сервер берёт из них отрицательный профиль.
  const dislikes = w.banned.slice(-WAVE_MAX_DISLIKES).reverse();
  // Уже сыгранное в волне, «не нравится» и все лайки не повторяем:
  // волна — это новые треки, а не плейлист избранного.
  const exclude = [...new Set([...w.banned, ...likedIds, ...w.seen])];
  return {
    seeds,
    anchor,
    exclude,
    dislikes,
    blockedArtists: state.blockedArtists.slice(0, MAX_BLOCKED_ARTISTS),
    limit: WAVE_BATCH,
    genre: state.genre,
  };
}

function aiHintText() {
  const ai = state.ai;
  const cfg = ai.config;
  const likes = state.liked.filter((t) => !isArtistBlocked(t.artist)).length;
  if (!cfg) {
    return ai.configError ? 'Не удалось загрузить настройки ИИ.' : 'Загружаем настройки ИИ…';
  }
  if (!cfg.ready) {
    return cfg.hasKey
      ? 'Настройки ИИ неполные — проверьте провайдера, модель и адрес API в «Настройках».'
      : 'ИИ-рекомендации не настроены. Откройте «Настройки» и вставьте API-ключ.';
  }
  if (!likes) return 'ИИ подберёт треки, когда появятся лайки. Поставьте ♥ нескольким трекам.';
  if (ai.loading) {
    return ai.tracks.length
      ? 'Обновляем подборку — попросим у ИИ новые треки…'
      : 'ИИ подбирает треки по вашим лайкам…';
  }
  if (ai.tracks.length) {
    return `Персональная подборка по вашим лайкам: ${trackCount(ai.tracks.length)} с пояснением, почему каждый подходит. Кнопка «Обновить подборку» попросит новые треки.`;
  }
  if (ai.error) return 'Не удалось получить подборку — попробуйте повторить.';
  return 'ИИ-подборка по вашим лайкам. Переключите тумблер, чтобы вернуться к бесконечной волне.';
}

function waveHintText() {
  if (state.waveMode === 'ai') return aiHintText();
  const w = state.wave;
  const banned = new Set(w.banned);
  // Считаем только те лайки и историю, что реально идут в семена волны.
  const likes = state.liked.filter(
    (t) => !isArtistBlocked(t.artist) && !banned.has(Number(t.id)),
  ).length;
  const hist = state.history.filter((id) => !banned.has(id)).length;
  const dislikes = w.banned.length;
  const dislikeWord = `${dislikes} ${plural(dislikes, 'дизлайк', 'дизлайка', 'дизлайков')}`;
  if (w.active && state.queue.length) {
    const left = Math.max(state.queue.length - state.index - 1, 0);
    const parts = [];
    if (w.personalized) {
      const taste = [];
      if (likes) taste.push(`${likes} ${plural(likes, 'лайк', 'лайка', 'лайков')}`);
      else if (hist) taste.push('история прослушиваний');
      if (dislikes) taste.push(dislikeWord);
      parts.push(`вкус: ${taste.join(' · ') || 'история прослушиваний'}`);
    } else {
      parts.push('пока по популярным трекам');
    }
    if (left > 0) {
      parts.push(`впереди ещё ${left} ${plural(left, 'трек', 'трека', 'треков')} — дальше волна продолжится сама`);
    } else {
      parts.push('подбираем следующие треки…');
    }
    return parts.join(' · ');
  }
  if (w.loading) return 'Подбираем треки под ваш вкус…';
  const basis = [];
  if (likes) basis.push(`${likes} ${plural(likes, 'лайк', 'лайка', 'лайков')}`);
  if (hist) basis.push('история прослушиваний');
  if (dislikes) basis.push(dislikeWord);
  if (basis.length) {
    const list =
      basis.length > 1 ? `${basis.slice(0, -1).join(', ')} и ${basis[basis.length - 1]}` : basis[0];
    return `В основе волны — ${list}. Ставьте ♥ и убирайте лишнее — волна подстроится.`;
  }
  return 'Пока волна идёт по популярным трекам. Поставьте ♥ любимым песням — и она станет персональной.';
}

function updateWaveUI() {
  const w = state.wave;
  const ai = state.ai;
  const aiMode = state.waveMode === 'ai';
  const btn = els.wavePlay;
  const icon = btn?.querySelector('use');
  const aiReady = Boolean(ai.config?.ready);
  const likedAvailable = state.liked.some((t) => !isArtistBlocked(t.artist));
  const currentInAi = Boolean(
    state.current && ai.tracks.some((t) => Number(t.id) === Number(state.current.id)),
  );
  let text = aiMode ? 'Слушать подборку' : 'Слушать волну';
  let iconId = '#i-play';
  let disabled = false;

  if (aiMode) {
    if (ai.loading) {
      text = ai.tracks.length ? 'Обновляем подборку…' : 'Подбираем подборку…';
      disabled = true;
    } else if (state.loading) {
      text = 'Загружаем…';
      disabled = true;
    } else if (!ai.tracks.length || !aiReady) {
      disabled = true;
    } else if (currentInAi) {
      if (state.playing) {
        text = 'Пауза';
        iconId = '#i-pause';
      } else {
        text = 'Продолжить';
      }
    }
  } else if (w.loading) {
    text = w.active ? 'Подбираем новую волну…' : 'Собираем волну…';
    disabled = true;
  } else if (w.active) {
    if (state.loading) {
      text = 'Загружаем…';
      disabled = true;
    } else if (state.playing) {
      text = 'Пауза';
      iconId = '#i-pause';
    } else {
      text = 'Продолжить';
    }
  }

  if (els.wavePlayLabel) els.wavePlayLabel.textContent = text;
  if (btn) {
    btn.disabled = disabled;
    icon?.setAttribute('href', iconId);
  }
  if (els.waveRefresh) {
    els.waveRefresh.disabled = aiMode
      ? ai.loading || !aiReady || !likedAvailable
      : w.loading || w.playingNext;
    els.waveRefresh.classList.toggle('is-loading', aiMode ? ai.loading : w.loading);
    els.waveRefresh.title = aiMode ? 'Попросить у ИИ новые треки' : 'Собрать новую волну';
  }
  if (els.waveRefreshLabel) {
    els.waveRefreshLabel.textContent = aiMode ? 'Обновить подборку' : 'Новая волна';
  }
  if (els.waveAiToggle) {
    els.waveAiToggle.classList.toggle('is-on', aiMode);
    els.waveAiToggle.setAttribute('aria-checked', aiMode ? 'true' : 'false');
  }
  if (els.waveModeWave) {
    els.waveModeWave.classList.toggle('is-active', !aiMode);
    els.waveModeWave.setAttribute('aria-pressed', aiMode ? 'false' : 'true');
  }
  if (els.waveModeAi) {
    els.waveModeAi.classList.toggle('is-active', aiMode);
    els.waveModeAi.setAttribute('aria-pressed', aiMode ? 'true' : 'false');
  }
  if (els.waveSub) {
    els.waveSub.textContent = aiMode
      ? 'ИИ-подборка по вашим лайкам: новые треки с пояснением, почему они подходят. Выключите тумблер, чтобы вернуться к бесконечной волне.'
      : 'Бесконечный поток музыки, который подстраивается под ваш вкус: похожие исполнители, любимые жанры и немного неожиданных находок.';
  }
  if (els.waveNavBtn) {
    const aiLive = aiMode && currentInAi && state.playing;
    els.waveNavBtn.classList.toggle('is-live', (w.active && state.playing) || aiLive);
    els.waveNavBtn.classList.toggle('is-loading', w.loading || (aiMode && ai.loading));
  }
  if (els.playerDislike) {
    els.playerDislike.hidden = !(w.active && state.current);
  }
  if (els.waveHint) els.waveHint.textContent = waveHintText();
}

function waveSkeletonHTML(count = 6) {
  const row = `
    <div class="skeleton-row">
      <div class="sk sk-line" style="width:18px;justify-self:center"></div>
      <div class="sk sk-art"></div>
      <div><div class="sk sk-line" style="width:55%;margin-bottom:8px"></div><div class="sk sk-line short"></div></div>
      <div class="sk sk-line" style="height:16px"></div>
      <div class="sk sk-line" style="width:30px;justify-self:end"></div>
      <div></div>
      <div></div>
    </div>`;
  return row.repeat(count);
}

function renderWave() {
  updateWaveUI();
  if (state.view !== 'wave') return;
  const w = state.wave;

  if (state.waveMode === 'ai') {
    els.waveStatus.hidden = true;
    els.waveStatus.innerHTML = '';
    els.waveStatus.classList.remove('is-error');
    els.waveList.hidden = true;
    els.waveList.innerHTML = '';
    renderRecs();
    return;
  }

  // Обычная волна: блок ИИ-подборки скрыт.
  els.recStatus.hidden = true;
  els.recStatus.innerHTML = '';
  els.recStatus.classList.remove('is-error');
  els.recList.hidden = true;
  els.recList.innerHTML = '';

  if (w.loading && !w.active) {
    els.waveStatus.hidden = true;
    els.waveStatus.innerHTML = '';
    els.waveList.hidden = false;
    els.waveList.innerHTML = waveSkeletonHTML(6);
    setSection('Очередь волны', 'Собираем волну…');
    return;
  }

  if (!w.active) {
    els.waveList.hidden = true;
    els.waveList.innerHTML = '';
    if (w.error) {
      els.waveStatus.innerHTML = `<p>${esc(w.error)}</p><button class="recs-btn" type="button" data-wave-action="reload">Повторить</button>`;
      els.waveStatus.hidden = false;
      els.waveStatus.classList.add('is-error');
    } else {
      els.waveStatus.hidden = true;
      els.waveStatus.innerHTML = '';
      els.waveStatus.classList.remove('is-error');
    }
    setSection('Очередь волны', w.error ? '' : 'Волна ещё не запущена');
    return;
  }

  const tracks = state.queue;
  els.waveList.hidden = !tracks.length;
  els.waveList.innerHTML = tracks.map((t, i) => rowHTML(t, i, { wave: true })).join('');
  if (tracks.length) {
    attachArtFallbacks(els.waveList);
    markActiveRows();
    schedulePaintRowWaves(els.waveList);
  }
  setSection(
    'Очередь волны',
    w.loading ? 'Подбираем новую волну…' : trackCount(tracks.length),
  );

  let statusHTML = '';
  let isError = false;
  if (w.loading) {
    statusHTML = '<p>Подбираем новую волну…</p>';
  } else if (w.error) {
    isError = true;
    statusHTML = `<p>${esc(w.error)}</p><button class="recs-btn" type="button" data-wave-action="reload">Повторить</button>`;
  } else if (w.extendError) {
    isError = true;
    statusHTML = `<p>${esc(w.extendError)}</p><button class="recs-btn" type="button" data-wave-action="extend">Повторить</button>`;
  }
  els.waveStatus.innerHTML = statusHTML;
  els.waveStatus.hidden = !statusHTML;
  els.waveStatus.classList.toggle('is-error', isError);
}

/** Волна закончилась: играет другой список. */
function endWaveSession() {
  const w = state.wave;
  if (!w.active && !w.loading && !w.extendPromise) return;
  w.gen += 1;
  w.active = false;
  w.loading = false;
  w.error = '';
  w.extendError = '';
  w.extendPromise = null;
  w.playingNext = false;
  w.failSkips = 0;
  w.tracks = [];
  w.anchor = null;
  w.personalized = false;
  w.seedCount = 0;
  setLoading(false);
  updateWaveUI();
  if (state.view === 'wave') renderWave();
}

async function loadFirstWave({ anchor = null } = {}) {
  const w = state.wave;
  if (w.loading) return;
  const gen = ++w.gen;
  w.anchor = anchor;
  w.loading = true;
  w.error = '';
  w.extendError = '';
  w.extendPromise = null;
  w.playingNext = false;
  w.failSkips = 0;
  clearTimeout(nextPrefetchTimer);
  setLoading(false);
  renderWave();

  try {
    const data = await apiPost('/api/wave', waveBody(anchor));
    if (gen !== w.gen) return;
    const rawTracks = Array.isArray(data?.tracks) ? data.tracks.filter((t) => t && t.id) : [];
    const banned = new Set(w.banned);
    const tracks = filterBlockedTracks(rawTracks).filter((t) => !banned.has(Number(t.id)));
    if (!tracks.length) {
      throw new Error('Не удалось подобрать треки для волны. Попробуйте ещё раз.');
    }
    w.active = true;
    w.loading = false;
    w.error = '';
    w.extendError = '';
    w.personalized = Boolean(data.personalized);
    w.seedCount = Number(data.seeds) || 0;
    state.queue = tracks;
    w.tracks = state.queue;
    w.seen = [
      ...new Set([...w.seen, ...tracks.map((t) => Number(t.id))]),
    ].slice(-WAVE_MAX_SEEN);
    renderWave();
    playAt(0);
  } catch (err) {
    if (gen !== w.gen) return;
    w.loading = false;
    w.error = err?.message || 'Не удалось собрать волну';
    renderWave();
    if (w.active && w.tracks.length) toast(w.error, true);
  }
}

/**
 * Догружает следующую порцию волны. Возвращает true, если в очереди
 * появились новые треки.
 */
function ensureWaveAhead(force = false) {
  const w = state.wave;
  if (!w.active) return Promise.resolve(false);
  const remaining = state.queue.length - 1 - state.index;
  if (!force && remaining > WAVE_AHEAD) return Promise.resolve(true);
  if (w.extendPromise) return w.extendPromise;

  const gen = w.gen;
  w.extendError = '';
  const p = (async () => {
    try {
      // Если, пока шёл запрос, случился дизлайк (вкус изменился), порция
      // могла быть собрана по старому профилю — перезапрашиваем её.
      let data = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const sentRev = w.tasteRev;
        data = await apiPost('/api/wave', waveBody(w.anchor));
        if (gen !== w.gen || !w.active) return false;
        if (sentRev === w.tasteRev) break;
      }
      const existing = new Set(state.queue.map((t) => Number(t.id)));
      const banned = new Set(w.banned);
      const add = filterBlockedTracks(
        Array.isArray(data?.tracks) ? data.tracks : [],
      ).filter((t) => t && t.id && !existing.has(Number(t.id)) && !banned.has(Number(t.id)));
      if (!add.length) throw new Error('Не удалось подобрать следующие треки');
      state.queue.push(...add);
      if (w.tracks !== state.queue) w.tracks = state.queue;
      w.seen = [...new Set([...w.seen, ...add.map((t) => Number(t.id))])].slice(
        -WAVE_MAX_SEEN,
      );
      if (data.personalized) w.personalized = true;
      w.seedCount = Math.max(w.seedCount, Number(data.seeds) || 0);
      w.extendError = '';
      prefetchTrack(add[0]);
      if (state.view === 'wave') renderWave();
      return true;
    } catch (err) {
      if (gen !== w.gen) return false;
      w.extendError = err?.message || 'Не удалось продолжить волну';
      if (state.view === 'wave') renderWave();
      return false;
    } finally {
      if (w.extendPromise === p) w.extendPromise = null;
      updateWaveUI();
    }
  })();
  w.extendPromise = p;
  return p;
}

/** Вызывается при старте каждого трека: заранее готовит следующие. */
function maybeExtendAhead() {
  const w = state.wave;
  if (!w.active || w.extendPromise) return;
  const remaining = state.queue.length - 1 - state.index;
  if (remaining <= WAVE_AHEAD) ensureWaveAhead(false);
}

/** Очередь волны доиграла до конца — дожидаемся новой порции и играем дальше. */
async function playNextWave() {
  const w = state.wave;
  if (!w.active || w.playingNext) return;
  const gen = w.gen;
  w.playingNext = true;
  updateWaveUI();
  setLoading(true);
  let started = false;
  try {
    const ok = await ensureWaveAhead(true);
    if (gen !== w.gen || !w.active) return;
    const ni = state.index + 1;
    if (ok && ni < state.queue.length) {
      started = true;
      playAt(ni);
    } else if (!ok) {
      state.playing = false;
      markActiveRows();
      toast(w.extendError || 'Не удалось продолжить волну', true);
      if (state.view === 'wave') renderWave();
    }
  } finally {
    w.playingNext = false;
    if (!started && gen === w.gen) setLoading(false);
    updateWaveUI();
  }
}

async function retryWaveExtend() {
  const w = state.wave;
  if (!w.active) return;
  if (state.index + 1 >= state.queue.length) {
    playNextWave();
    return;
  }
  await ensureWaveAhead(true);
  updateWaveUI();
}

/** Убирает трек из очереди волны (без дизлайка) — например, если он не играет. */
function removeWaveTrack(id, { ban = false } = {}) {
  const w = state.wave;
  const numId = Number(id);
  if (ban && Number.isInteger(numId) && numId > 0) {
    if (!w.banned.includes(numId)) w.banned.push(numId);
    if (w.banned.length > WAVE_MAX_BANNED) w.banned = w.banned.slice(-WAVE_MAX_BANNED);
    writeStorage(STORAGE.waveBanned, w.banned);
  }
  if (!w.active) return { removed: false, wasCurrent: false };
  const idx = state.queue.findIndex((t) => Number(t.id) === numId);
  if (idx === -1) return { removed: false, wasCurrent: false };
  const wasCurrent = idx === state.index;
  state.queue.splice(idx, 1);
  if (idx < state.index) state.index -= 1;
  return { removed: true, wasCurrent };
}

function waveAdvanceAfterRemoval(wasCurrent) {
  const w = state.wave;
  if (!w.active) return;
  if (!wasCurrent) {
    if (state.view === 'wave') renderWave();
    return;
  }
  if (state.index < state.queue.length) {
    // На месте удалённого теперь следующий трек.
    if (state.view === 'wave') renderWave();
    playAt(state.index);
  } else {
    // Убрали последний трек очереди — просим следующую порцию.
    state.index = state.queue.length - 1;
    if (state.view === 'wave') renderWave();
    playNextWave();
  }
}

/**
 * Дизлайк в «Моей волне» — полноценный отрицательный сигнал:
 * - трек и остальные треки его исполнителя сразу уходят из очереди
 *   (если играл один из них — волна переключается на следующий);
 * - трек больше не исключение «просто не повторять»: он не становится
 *   семенем волны и не берётся из лайков/истории;
 * - на сервер уходит список dislikes: исполнитель дизлайкнутого трека
 *   в волну больше не попадает, а похожие на него треки получают штраф.
 */
function dislikeWaveTrack(track) {
  if (!track) return;
  const w = state.wave;
  const numId = Number(track.id);
  const validId = Number.isInteger(numId) && numId > 0;
  const key = artistKey(track.artist);
  const already = validId && w.banned.includes(numId);
  if (validId && !already) {
    w.banned.push(numId);
    if (w.banned.length > WAVE_MAX_BANNED) w.banned = w.banned.slice(-WAVE_MAX_BANNED);
    writeStorage(STORAGE.waveBanned, w.banned);
  }
  // Дизлайк сильнее лайка и истории: трек не должен оставаться их семенем.
  if (validId && state.history.includes(numId)) {
    state.history = state.history.filter((x) => x !== numId);
    writeStorage(STORAGE.history, state.history);
  }
  // Ревизия вкуса: уже летящие запросы волны пересобираются с новым dislikes.
  w.tasteRev += 1;

  let removed = 0;
  let currentRemoved = false;
  if (w.active) {
    const oldIndex = state.index;
    const currentId = state.current ? Number(state.current.id) : null;
    const keep = [];
    state.queue.forEach((t, i) => {
      const sameTrack = validId && Number(t.id) === numId;
      const sameArtist = Boolean(key) && artistKey(t.artist) === key;
      if (sameTrack || sameArtist) {
        removed += 1;
        if (currentId !== null && Number(t.id) === currentId) currentRemoved = true;
        return;
      }
      keep.push({ track: t, before: i < oldIndex });
    });
    if (removed > 0) {
      const before = keep.filter((item) => item.before).length;
      state.queue.splice(0, state.queue.length, ...keep.map((item) => item.track));
      if (w.tracks !== state.queue) w.tracks = state.queue;
      if (currentRemoved) {
        // На месте убранного компактно стоят следующие треки: играет тот,
        // что шёл сразу за убранным, а если очередь опустела — догружаем волну.
        state.index = before;
        if (state.view === 'wave') renderWave();
        if (state.index < state.queue.length) {
          playAt(state.index);
        } else {
          state.index = state.queue.length - 1;
          playNextWave();
        }
      } else {
        state.index = before;
        if (state.view === 'wave') renderWave();
        updateWaveUI();
      }
    }
  }

  let message = 'Трек убран из волны и больше не появится';
  if (key) {
    message =
      removed > 1
        ? `Дизлайк учтён: убрано треков исполнителя — ${removed}. В волне он больше не появится, похожие треки — реже.`
        : 'Дизлайк учтён: исполнитель больше не появится в волне, похожие треки — реже.';
  } else if (already && removed === 0) {
    message = 'Трек уже убран из волны';
  }
  toast(message);
  if (!w.active) {
    if (state.view === 'wave') renderWave();
    updateWaveUI();
  }
}

function openWaveView({ autostart = false } = {}) {
  clearTimeout(searchTimer);
  ++state.requestSeq;
  els.searchInput.value = '';
  els.searchClear.hidden = true;
  setView('wave');
  const w = state.wave;

  if (state.waveMode === 'ai') {
    renderWave();
    ensureAiConfig().then(() => {
      if (state.view === 'wave' && state.waveMode === 'ai') renderRecs();
    });
    if (autostart && state.ai.config?.ready && state.ai.tracks.length) {
      const inAi =
        state.current &&
        state.ai.tracks.some((t) => Number(t.id) === Number(state.current.id));
      if (inAi) {
        if (!w.loading && !w.playingNext && audio.paused) audio.play().catch(reportPlayError);
      } else if (!state.loading) {
        playFromList(state.ai.tracks, 0);
      }
    }
    saveSession();
    return;
  }

  if (autostart) {
    if (w.active && w.tracks.length) {
      if (!w.loading && !w.playingNext && audio.paused) audio.play().catch(reportPlayError);
    } else if (!w.loading) {
      loadFirstWave({ anchor: waveAnchorId() });
    }
  }
  renderWave();
  saveSession();
}

/** Переключает «Мою волну» между бесконечным потоком и ИИ-подборкой. */
function setWaveMode(mode) {
  const next = mode === 'ai' ? 'ai' : 'wave';
  if (state.waveMode === next) return;
  state.waveMode = next;
  writeStorage(STORAGE.waveMode, next);
  if (next === 'ai') {
    // Бесконечную волну останавливаем, но играющий трек не прерываем.
    const waveWasActive = state.wave.active;
    endWaveSession();
    if (waveWasActive && !state.ai.tracks.length) {
      // Пока ИИ-подборка не загрузилась, в очереди остаётся только текущий трек.
      state.queue = state.current ? [state.current] : [];
      state.index = state.current ? 0 : -1;
      markActiveRows();
    }
    renderWave();
    ensureAiConfig().then(() => {
      if (state.view === 'wave' && state.waveMode === 'ai') renderRecs();
    });
  } else {
    renderWave();
  }
  saveSession();
}

function initWaveVisual() {
  if (!els.waveVisual) return;
  const rnd = mulberry32(0x5c0ffe);
  const bars = [];
  for (let i = 0; i < 44; i++) {
    const h = 16 + Math.round(rnd() * 72);
    const dur = (1.1 + rnd() * 1.2).toFixed(2);
    const delay = (-rnd() * 1.8).toFixed(2);
    bars.push(`<i style="height:${h}%;animation-duration:${dur}s;animation-delay:${delay}s"></i>`);
  }
  els.waveVisual.innerHTML = bars.join('');
}

/* ------------------------------------------------------------
   Плеер
   ------------------------------------------------------------ */

function currentProgress() {
  const duration = getDuration();
  if (!duration) return 0;
  return clamp(audio.currentTime / duration, 0, 1);
}

function getDuration() {
  if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
  return state.duration / 1000 || 0;
}

function updatePlayButton() {
  els.btnPlay.classList.toggle('is-playing', state.playing);
  els.btnPlay.classList.toggle('is-loading', state.loading);
  els.btnPlay.disabled = state.loading;
}

function setLoading(value) {
  state.loading = value;
  updatePlayButton();
  updateWaveUI();
}

function resetAudioEngine() {
  if (hls) {
    try {
      hls.destroy();
    } catch {
      /* уже уничтожен */
    }
    hls = null;
  }
  audio.pause();
  audio.removeAttribute('src');
  try {
    audio.load();
  } catch {
    /* игнорируем */
  }
}

async function requestStream(track, { fresh = false } = {}) {
  let res;
  try {
    res = await fetch(
      `/api/stream?id=${encodeURIComponent(track.id)}${fresh ? '&fresh=1' : ''}`,
    );
  } catch {
    throw new Error('Нет связи с сервером плеера. Попробуйте ещё раз.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Не удалось получить поток (${res.status})`);
  return data;
}

/** Прерывание play() паузой/сменой трека — штатная ситуация, не ошибка. */
function isAbortError(err) {
  return Boolean(err) && err.name === 'AbortError';
}

function reportPlayError(err) {
  if (!err || isAbortError(err)) return;
  if (err.name === 'NotAllowedError') {
    toast('Воспроизведение заблокировано — нажмите ▶');
    return;
  }
  toast('Не удалось включить звук', true);
}

/* ------------------------------------------------------------
   Предзагрузка потока: пока курсор на строке (или трек только
   выбрали), сервер уже находит ссылку и прогревает HLS.
   ------------------------------------------------------------ */

const PREFETCH_TTL = 10 * 60 * 1000;
const streamPrefetch = new Map(); // id → { at, promise }

function prefetchTrack(track) {
  if (!track || !track.playable) return;
  if (state.current && state.current.id === track.id) return;
  const hit = streamPrefetch.get(track.id);
  if (hit && Date.now() - hit.at < PREFETCH_TTL) return;

  const promise = requestStream(track);
  promise.catch(() => {
    /* ошибку покажем при реальном клике */
  });
  streamPrefetch.set(track.id, { at: Date.now(), promise });
  if (streamPrefetch.size > 40) {
    streamPrefetch.delete(streamPrefetch.keys().next().value);
  }
}

function takePrefetched(id) {
  const hit = streamPrefetch.get(id);
  if (!hit) return null;
  streamPrefetch.delete(id);
  return Date.now() - hit.at < PREFETCH_TTL ? hit.promise : null;
}

let nextPrefetchTimer = 0;
let hoverTimer = 0;
let hoverTrackId = null;

function schedulePrefetch(track) {
  if (!track) return;
  if (hoverTrackId === track.id) return;
  hoverTrackId = track.id;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => prefetchTrack(track), 320);
}

let firstPrefetchTimer = 0;

/** Заранее готовит первый трек списка — его включают чаще всего. */
function scheduleFirstPrefetch(tracks) {
  clearTimeout(firstPrefetchTimer);
  const first = tracks[0];
  if (!first) return;
  firstPrefetchTimer = setTimeout(() => {
    if (state.tracks[0]?.id === first.id) prefetchTrack(first);
  }, 600);
}

function attachStream(stream) {
  resetAudioEngine();
  if (stream.kind === 'progressive') {
    audio.src = stream.url;
    audio.load();
    return Promise.resolve();
  }

  if (window.Hls && window.Hls.isSupported()) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const instance = new window.Hls({
        enableWorker: true,
        testBandwidth: false,
        startFragPrefetch: true,
        maxBufferLength: 60,
        maxMaxBufferLength: 180,
        backBufferLength: 30,
        // Канал до CDN SoundCloud нестабилен: сегмент может идти 10–30 с.
        // Штатный лимит hls.js в 10 с на первый байт обрывает такую загрузку
        // и запускает её заново — из-за этого звук «фризит». Ждём дольше;
        // сервер тем временем качает следующие сегменты параллельно.
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 45000,
            maxLoadTimeMs: 120000,
            timeoutRetry: { maxNumRetry: 6, retryDelayMs: 500, maxRetryDelayMs: 4000 },
            errorRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
          },
        },
        playlistLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 45000,
            maxLoadTimeMs: 60000,
            timeoutRetry: { maxNumRetry: 4, retryDelayMs: 500, maxRetryDelayMs: 4000 },
            errorRetry: { maxNumRetry: 4, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
          },
        },
      });
      hls = instance;

      instance.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
      instance.on(window.Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (!settled) {
          settled = true;
          reject(new Error('Не удалось загрузить поток. Проверьте подключение к интернету.'));
          return;
        }
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            instance.recoverMediaError();
          } catch {
            /* придётся перезапросить поток */
          }
          return;
        }
        recoverStream();
      });

      instance.loadSource(stream.url);
      instance.attachMedia(audio);
    });
  }

  // Safari / нативный HLS
  audio.src = stream.url;
  audio.load();
  return Promise.resolve();
}

/**
 * Перезапрашивает подписанную ссылку на поток (они живут пару часов)
 * и продолжает с текущей позиции.
 */
async function recoverStream() {
  if (recovering || !state.current) return;
  if (recoveries >= 2) {
    toast('Не удалось продолжить воспроизведение', true);
    return;
  }
  recovering = true;
  recoveries += 1;

  const track = state.current;
  const position = audio.currentTime;

  try {
    // Ссылка могла истечь или быть отклонена CDN — берём свежую, минуя кэш.
    const stream = await requestStream(track, { fresh: true });
    if (state.current?.id !== track.id) return;
    await attachStream(stream);
    if (state.current?.id !== track.id) return;
    if (position > 0.5) audio.currentTime = position;
    await audio.play();
  } catch (err) {
    if (state.current?.id !== track.id || isAbortError(err)) return;
    toast('Не удалось продолжить воспроизведение', true);
  } finally {
    recovering = false;
  }
}

function updatePlayerMeta(track) {
  if (!track) {
    els.playerTitle.textContent = 'Ничего не играет';
    els.playerArtist.textContent = 'Выберите трек';
    delete els.playerArtist.dataset.artist;
    els.playerArtist.removeAttribute('title');
    els.playerArt.innerHTML = '<svg class="player-art-empty"><use href="#i-cloud" /></svg>';
    els.playerLike.classList.remove('is-liked');
    els.timeTotal.textContent = '0:00';
    els.timeCurrent.textContent = '0:00';
    reportNowPlaying(true);
    return;
  }

  els.playerTitle.textContent = track.title;
  els.playerArtist.textContent = track.artist;
  els.playerArtist.dataset.artist = track.artist || '';
  els.playerArtist.title = 'Правый клик — не включать треки исполнителя';
  els.playerArt.innerHTML = `<img src="${esc(track.artwork || PLACEHOLDER_ART)}" alt="" />`;
  const img = els.playerArt.querySelector('img');
  img?.addEventListener('error', () => {
    if (img.src !== PLACEHOLDER_ART) img.src = PLACEHOLDER_ART;
  });
  els.playerLike.classList.toggle('is-liked', isLiked(track.id));
  els.playerLike.querySelector('use').setAttribute(
    'href',
    isLiked(track.id) ? '#i-heart-fill' : '#i-heart',
  );
  state.duration = track.duration || 0;
  els.timeTotal.textContent = formatTime(getDuration());
  els.timeCurrent.textContent = '0:00';
  drawWave(els.waveform, track.id, 0);
  updateMediaSession(track);
  reportNowPlaying(true);
}

async function playAt(index, { retried = false, fresh = false } = {}) {
  const queue = state.queue;
  if (!queue.length) return;
  if (index < 0) index = queue.length - 1;
  if (index >= queue.length) index = 0;

  const track = queue[index];
  if (!track) return;

  state.index = index;
  state.current = track;
  recoveries = 0;
  rememberPlayed(track);
  updatePlayerMeta(track);
  markActiveRows();
  updateWaveUI();
  maybeExtendAhead();

  // Следующий трек очереди готовим заранее — тогда переходы (особенно
  // в «Моей волне») идут без паузы. Запускаем после старта текущего,
  // чтобы не отбирать канал у первого сегмента.
  clearTimeout(nextPrefetchTimer);
  const upcoming = queue[index + 1];
  if (upcoming) {
    nextPrefetchTimer = setTimeout(() => {
      if (state.current?.id === track.id) prefetchTrack(upcoming);
    }, 1500);
  }

  const seq = ++playSeq;
  setLoading(true);

  try {
    const prefetched = retried ? null : takePrefetched(track.id);
    const stream = await (prefetched || requestStream(track, { fresh }));
    if (seq !== playSeq) return;

    await attachStream(stream);
    if (seq !== playSeq) return;

    try {
      await audio.play();
    } catch (err) {
      if (isAbortError(err)) return;
      if (err?.name === 'NotAllowedError') {
        toast('Воспроизведение заблокировано — нажмите ▶');
      } else {
        throw err;
      }
    }
  } catch (err) {
    if (seq !== playSeq || isAbortError(err)) return;
    if (!retried) {
      // Ссылка могла устареть или CDN временно не ответил — пробуем ещё раз
      // со свежей подписанной ссылкой (минуя кэш сервера).
      return playAt(index, { retried: true, fresh: true });
    }
    // В волне один «битый» трек не должен её останавливать — пропускаем.
    if (state.wave.active) {
      const w = state.wave;
      w.failSkips += 1;
      if (w.failSkips <= 3) {
        const res = removeWaveTrack(track.id);
        if (res.wasCurrent) {
          toast(`Не удалось включить «${track.title}» — пропускаем`, true);
          waveAdvanceAfterRemoval(true);
          return;
        }
      }
      w.failSkips = 0;
    }
    state.playing = false;
    updatePlayButton();
    markActiveRows();
    updateWaveUI();
    toast(err.message || 'Не удалось воспроизвести трек', true);
  } finally {
    if (seq === playSeq && !state.wave.playingNext) setLoading(false);
  }
}

function playFromList(tracks, index) {
  // Запуск любого другого списка завершает сеанс волны.
  endWaveSession();
  state.queue = [...tracks];
  playAt(index);
}

function nextIndex(auto = false) {
  const n = state.queue.length;
  if (!n) return -1;
  if (n === 1) return state.repeat === 'one' ? 0 : -1;

  if (state.shuffle) {
    let i = state.index;
    while (i === state.index) i = Math.floor(Math.random() * n);
    return i;
  }

  const ni = state.index + 1;
  if (ni >= n) {
    if (state.repeat === 'all') return 0;
    return auto ? -1 : 0;
  }
  return ni;
}

function playNext(auto = false) {
  // У волны нет конца: когда очередь доиграла, догружаем следующую порцию.
  if (state.wave.active) {
    const ni = state.index + 1;
    if (ni < state.queue.length) {
      playAt(ni);
    } else {
      playNextWave();
    }
    return;
  }
  const ni = nextIndex(auto);
  if (ni === -1) {
    state.playing = false;
    updatePlayButton();
    markActiveRows();
    updateWaveUI();
    return;
  }
  playAt(ni);
}

function playPrev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  if (state.wave.active) {
    if (state.index > 0) playAt(state.index - 1);
    else audio.currentTime = 0;
    return;
  }
  const n = state.queue.length;
  if (state.index < 0) {
    playAt(0);
    return;
  }
  playAt((state.index - 1 + n) % n);
}

function togglePlay() {
  if (state.loading) return;

  if (!state.current) {
    let list = state.tracks.length ? state.tracks : filterBlockedTracks(state.liked);
    if (state.view === 'wave' && state.waveMode === 'ai' && state.ai.tracks.length) {
      list = state.ai.tracks;
    }
    if (!list.length) {
      toast('Сначала выберите трек');
      return;
    }
    playFromList(list, 0);
    return;
  }

  if (audio.paused) {
    audio.play().catch(reportPlayError);
  } else {
    audio.pause();
  }
}

/* ------------------------------------------------------------
   Повтор / перемешивание / звук
   ------------------------------------------------------------ */

const REPEAT_ORDER = ['off', 'all', 'one'];

function applyRepeatUI() {
  els.btnRepeat.classList.toggle('is-on', state.repeat !== 'off');
  const use = els.btnRepeat.querySelector('use');
  use.setAttribute('href', state.repeat === 'one' ? '#i-repeat-one' : '#i-repeat');
  els.btnRepeat.title =
    state.repeat === 'off' ? 'Повтор выключен' : state.repeat === 'all' ? 'Повтор всех треков' : 'Повтор текущего трека';
}

function cycleRepeat() {
  const i = REPEAT_ORDER.indexOf(state.repeat);
  state.repeat = REPEAT_ORDER[(i + 1) % REPEAT_ORDER.length];
  writeStorage(STORAGE.repeat, state.repeat);
  applyRepeatUI();
}

function applyShuffleUI() {
  els.btnShuffle.classList.toggle('is-on', state.shuffle);
  els.btnShuffle.title = state.shuffle ? 'Перемешивание включено' : 'Перемешать';
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  applyShuffleUI();
}

function applyVolumeUI() {
  const v = audio.muted ? 0 : audio.volume;
  els.volume.value = String(v);
  els.volume.style.setProperty('--vol', `${Math.round(v * 100)}%`);
  els.btnMute.querySelector('use').setAttribute('href', v === 0 ? '#i-volume-x' : '#i-volume');
  els.btnMute.classList.toggle('is-on', false);
}

function initVolume() {
  const saved = Number(readStorage(STORAGE.volume, 0.8));
  audio.volume = clamp(Number.isFinite(saved) ? saved : 0.8, 0, 1);
  audio.muted = false;
  applyVolumeUI();
}

/* ------------------------------------------------------------
   Media Session (кнопки ОС / клавиатуры ноутбука)
   ------------------------------------------------------------ */

function updateMediaSession(track) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: 'SoundCloud',
      artwork: track.artwork
        ? [
            { src: track.artwork, sizes: '500x500', type: 'image/jpeg' },
            { src: track.artwork.replace('-t500x500', '-t200x200'), sizes: '200x200', type: 'image/jpeg' },
          ]
        : [],
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext(false));
    navigator.mediaSession.setActionHandler('seekbackward', (d) => {
      audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10));
    });
    navigator.mediaSession.setActionHandler('seekforward', (d) => {
      audio.currentTime = Math.min(getDuration(), audio.currentTime + (d.seekOffset || 10));
    });
  } catch {
    /* некоторые браузеры частично не поддерживают */
  }
}

/* ------------------------------------------------------------
   Состояние для YouCord (Discord Rich Presence)

   Electron не отдаёт медиа-сессию в Windows, поэтому плеер сам
   рассказывает о треке локальному демону YouCord: POST на свой же
   сервер, а тот пишет общий файл soundcloud-now.json.
   ------------------------------------------------------------ */

let nowPlayingReportedAt = 0;

function reportNowPlaying(force = false) {
  const now = Date.now();
  if (!force && now - nowPlayingReportedAt < 1800) return;
  nowPlayingReportedAt = now;

  const track = state.current;
  const payload = track
    ? {
        title: track.title,
        artist: track.artist,
        artwork: track.artwork || '',
        url: track.permalink || '',
        position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
        duration: getDuration(),
        // Трек загружен; на паузе YouCord сам решит, показывать ли его.
        playing: true,
        paused: audio.paused,
        updatedAt: now,
      }
    : { playing: false, updatedAt: now };

  // В десктопном приложении отправляем через IPC: HTTP-пул страницы к
  // 127.0.0.1 может быть занят HLS-сегментами и волнами, и POST вставал
  // в очередь. В браузере (npm run server) моста нет — работает fetch.
  const bridge = window.youcordBridge;
  if (bridge && typeof bridge.reportNowPlaying === 'function') {
    try {
      bridge.reportNowPlaying(payload);
      return;
    } catch {
      /* откатываемся на HTTP */
    }
  }

  fetch('/api/now-playing', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    /* сервер плеера мог уже закрыться */
  });
}

window.addEventListener('beforeunload', () => {
  const stopped = { playing: false, updatedAt: Date.now() };
  try {
    window.youcordBridge?.reportNowPlaying?.(stopped);
  } catch {
    /* не критично */
  }
  try {
    navigator.sendBeacon(
      '/api/now-playing',
      new Blob([JSON.stringify(stopped)], {
        type: 'application/json',
      }),
    );
  } catch {
    /* не критично */
  }
});

setInterval(() => {
  if (state.current) reportNowPlaying();
}, 5000);


/* ------------------------------------------------------------
   Прогресс / перемотка
   ------------------------------------------------------------ */

function updateTimes() {
  const duration = getDuration();
  els.timeCurrent.textContent = formatTime(audio.currentTime);
  els.timeTotal.textContent = formatTime(duration);
}

let seeking = false;
let seekPreview = 0;

function pointerRatio(event) {
  const rect = els.waveform.getBoundingClientRect();
  return clamp((event.clientX - rect.left) / rect.width, 0, 1);
}

els.waveform.addEventListener('pointerdown', (event) => {
  if (!state.current) return;
  const duration = getDuration();
  if (!duration) return;
  seeking = true;
  seekPreview = pointerRatio(event);
  els.waveform.setPointerCapture?.(event.pointerId);
  audio.currentTime = seekPreview * duration;
  updateTimes();
});

els.waveform.addEventListener('pointermove', (event) => {
  if (!seeking) return;
  seekPreview = pointerRatio(event);
});

els.waveform.addEventListener('pointerup', (event) => {
  if (!seeking) return;
  seeking = false;
  const duration = getDuration();
  if (duration) audio.currentTime = pointerRatio(event) * duration;
  updateTimes();
});

els.waveform.addEventListener('pointercancel', () => {
  seeking = false;
});

/* ------------------------------------------------------------
   Цикл отрисовки
   ------------------------------------------------------------ */

function frame() {
  const progress = seeking ? seekPreview : currentProgress();
  if (state.current) {
    drawWave(els.waveform, state.current.id, progress);
  } else {
    drawWave(els.waveform, 'empty', 0, { rest: '#2a2a30' });
  }

  if (state.current) {
    const activeWaves = $$(
      `#trackList .track-row[data-track-id="${state.current.id}"] .row-wave, #recList .track-row[data-track-id="${state.current.id}"] .row-wave, #waveList .track-row[data-track-id="${state.current.id}"] .row-wave`,
    );
    activeWaves.forEach((canvas) => {
      drawWave(canvas, state.current.id, progress, {
        barW: 2,
        gap: 1.6,
        rest: 'rgba(255, 85, 0, 0.28)',
      });
    });
  }
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------
   События аудио
   ------------------------------------------------------------ */

audio.addEventListener('play', () => {
  state.playing = true;
  state.wave.failSkips = 0;
  updatePlayButton();
  markActiveRows();
  updateWaveUI();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  reportNowPlaying(true);
});

audio.addEventListener('pause', () => {
  state.playing = false;
  updatePlayButton();
  markActiveRows();
  updateWaveUI();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  reportNowPlaying(true);
});

audio.addEventListener('timeupdate', () => {
  updateTimes();
  reportNowPlaying();
});

audio.addEventListener('loadedmetadata', () => {
  const duration = getDuration();
  if (duration) state.duration = Math.round(duration * 1000);
  els.timeTotal.textContent = formatTime(duration);
});

audio.addEventListener('ended', () => {
  reportNowPlaying(true);
  if (state.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  playNext(true);
});

audio.addEventListener('error', () => {
  if (hls) return; // ошибки HLS обрабатываются через hls.js
  if (!state.current) return;
  if (!audio.error) return;
  state.playing = false;
  updatePlayButton();
  reportNowPlaying(true);
  toast('Ошибка воспроизведения. Попробуйте другой трек.', true);
});

/* ------------------------------------------------------------
   События интерфейса
   ------------------------------------------------------------ */

// клики по списку
els.trackList.addEventListener('click', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const index = Number(row.dataset.index);
  const likeBtn = event.target.closest('.row-like');
  const track = state.tracks[index];

  if (likeBtn) {
    if (track) toggleLike(track);
    return;
  }
  if (!track) return;

  if (state.current && state.current.id === track.id) {
    togglePlay();
    return;
  }
  playFromList(state.tracks, index);
});

// предзагрузка при наведении и с клавиатуры
els.trackList.addEventListener('pointerover', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.tracks[Number(row.dataset.index)];
  if (track) schedulePrefetch(track);
});

els.trackList.addEventListener('focusin', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.tracks[Number(row.dataset.index)];
  if (track) prefetchTrack(track);
});

els.trackList.addEventListener('pointerleave', () => {
  clearTimeout(hoverTimer);
  hoverTrackId = null;
});

// уход со страницы — сбрасываем таймер
window.addEventListener('beforeunload', () => clearTimeout(hoverTimer));

// ИИ-рекомендации в «Моей волне»
els.recStatus.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-rec-action]');
  if (!btn) return;
  const action = btn.dataset.recAction;
  if (action === 'settings') openSettings();
  else if (action === 'retry') loadRecommendations({ refresh: true });
  else if (action === 'reload-config') {
    state.ai.configError = false;
    state.ai.config = null;
    renderRecs();
    ensureAiConfig({ force: true }).then((cfg) => {
      if (state.view === 'wave' && state.waveMode === 'ai') renderRecs();
      if (state.view === 'settings' && cfg) syncAiConfigForm();
    });
  }
});

els.recList.addEventListener('click', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const index = Number(row.dataset.index);
  const track = state.ai.tracks[index];
  if (!track) return;
  if (event.target.closest('.row-like')) {
    toggleLike(track);
    return;
  }
  if (state.current && state.current.id === track.id) {
    togglePlay();
    return;
  }
  playFromList(state.ai.tracks, index);
});

els.recList.addEventListener('pointerover', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.ai.tracks[Number(row.dataset.index)];
  if (track) schedulePrefetch(track);
});

els.recList.addEventListener('focusin', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.ai.tracks[Number(row.dataset.index)];
  if (track) prefetchTrack(track);
});

els.recList.addEventListener('pointerleave', () => {
  clearTimeout(hoverTimer);
  hoverTrackId = null;
});

// «Моя волна» и переключатель ИИ-подборки
els.waveModeRow.addEventListener('click', (event) => {
  const modeBtn = event.target.closest('[data-wave-mode]');
  if (modeBtn) {
    setWaveMode(modeBtn.dataset.waveMode);
    return;
  }
  if (event.target.closest('#waveAiToggle')) {
    setWaveMode(state.waveMode === 'ai' ? 'wave' : 'ai');
  }
});

els.wavePlay.addEventListener('click', () => {
  if (state.waveMode === 'ai') {
    const ai = state.ai;
    if (ai.loading || !ai.tracks.length) return;
    const inAi =
      state.current && ai.tracks.some((t) => Number(t.id) === Number(state.current.id));
    if (inAi) {
      togglePlay();
      return;
    }
    playFromList(ai.tracks, 0);
    return;
  }
  const w = state.wave;
  if (w.loading) return;
  if (w.active) {
    togglePlay();
    return;
  }
  loadFirstWave({ anchor: waveAnchorId() });
});

els.waveRefresh.addEventListener('click', () => {
  if (state.waveMode === 'ai') {
    const ai = state.ai;
    if (ai.loading) return;
    if (!ai.config?.ready) {
      openSettings();
      return;
    }
    loadRecommendations({ refresh: true });
    return;
  }
  if (state.wave.loading) return;
  loadFirstWave({ anchor: null });
});

els.waveStatus.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-wave-action]');
  if (!btn) return;
  const action = btn.dataset.waveAction;
  if (action === 'reload') loadFirstWave({ anchor: state.wave.anchor });
  else if (action === 'extend') retryWaveExtend();
});

els.waveList.addEventListener('click', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const index = Number(row.dataset.index);
  const track = state.queue[index];
  if (!track) return;
  if (event.target.closest('.row-dislike')) {
    dislikeWaveTrack(track);
    return;
  }
  if (event.target.closest('.row-like')) {
    toggleLike(track);
    return;
  }
  if (!state.wave.active) return;
  if (state.current && state.current.id === track.id) {
    togglePlay();
    return;
  }
  playAt(index);
});

els.waveList.addEventListener('pointerover', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.queue[Number(row.dataset.index)];
  if (track) schedulePrefetch(track);
});

els.waveList.addEventListener('focusin', (event) => {
  const row = event.target.closest('.track-row');
  if (!row) return;
  const track = state.queue[Number(row.dataset.index)];
  if (track) prefetchTrack(track);
});

els.waveList.addEventListener('pointerleave', () => {
  clearTimeout(hoverTimer);
  hoverTrackId = null;
});

els.playerDislike.addEventListener('click', () => {
  if (state.current) dislikeWaveTrack(state.current);
});

// настройки ИИ
els.aiProvider.addEventListener('change', () => {
  const ai = state.ai;
  const prev = providerMeta(ai.formProvider);
  const next = providerMeta(els.aiProvider.value);
  const curModel = els.aiModel.value.trim();
  if (next && (!curModel || (prev && curModel === prev.model))) {
    els.aiModel.value = next.model || '';
  }
  if (next) els.aiModel.placeholder = next.model || 'Название модели';
  els.aiBaseField.hidden = !next?.custom;
  ai.formProvider = els.aiProvider.value;
  showAiConfigError('');
});

els.aiKeyToggle.addEventListener('click', () => {
  const show = els.aiKey.type === 'password';
  els.aiKey.type = show ? 'text' : 'password';
  els.aiKeyToggle.textContent = show ? 'Скрыть' : 'Показать';
});

els.aiConfig.addEventListener('submit', async (event) => {
  event.preventDefault();
  const ai = state.ai;
  if (ai.saving) return;
  const provider = els.aiProvider.value;
  const meta = providerMeta(provider);
  const model = els.aiModel.value.trim();
  const apiKey = els.aiKey.value.trim();
  const baseUrl = els.aiBaseUrl.value.trim();
  showAiConfigError('');

  if (!meta) {
    showAiConfigError('Выберите провайдера.');
    return;
  }
  if (!model) {
    showAiConfigError(meta.custom ? 'Укажите название модели.' : 'Укажите модель.');
    els.aiModel.focus();
    return;
  }
  if (meta.custom && !baseUrl) {
    showAiConfigError('Укажите базовый URL API, например https://api.example.com/v1');
    els.aiBaseUrl.focus();
    return;
  }
  const cur = ai.config;
  if (!apiKey && !(cur && cur.hasKey)) {
    showAiConfigError('Вставьте API-ключ.');
    els.aiKey.focus();
    return;
  }

  ai.saving = true;
  els.aiSave.disabled = true;
  els.aiSave.textContent = 'Сохраняем…';
  try {
    const payload = { provider, model };
    if (apiKey) payload.apiKey = apiKey;
    if (meta.custom) payload.baseUrl = baseUrl;
    const saved = await apiPost('/api/ai/config', payload);
    ai.config = saved;
    resetAiRecommendations();
    syncAiConfigForm();
    if (state.view === 'wave' && state.waveMode === 'ai') renderRecs();
    if (saved.ready) {
      toast(
        state.liked.length
          ? 'Ключ сохранён — ИИ-подборка появится в «Моей волне»'
          : 'Настройки ИИ сохранены',
      );
    } else {
      toast('Настройки сохранены');
    }
  } catch (err) {
    showAiConfigError(err?.message || 'Не удалось сохранить настройки');
  } finally {
    ai.saving = false;
    els.aiSave.disabled = false;
    els.aiSave.textContent = 'Сохранить';
  }
});

els.aiClear.addEventListener('click', async () => {
  const ai = state.ai;
  if (ai.saving) return;
  ai.saving = true;
  els.aiClear.disabled = true;
  showAiConfigError('');
  try {
    const saved = await apiPost('/api/ai/config', { clearKey: true });
    ai.config = saved;
    resetAiRecommendations();
    syncAiConfigForm();
    if (state.view === 'wave' && state.waveMode === 'ai') renderRecs();
    toast(
      saved.hasKey
        ? 'Ключ из настроек удалён — используется ключ из переменной окружения'
        : 'API-ключ удалён',
    );
  } catch (err) {
    showAiConfigError(err?.message || 'Не удалось удалить ключ');
  } finally {
    ai.saving = false;
    els.aiClear.disabled = false;
  }
});

// настройки: повторная загрузка конфигурации ИИ и очистка данных
els.settingsAiRetry.addEventListener('click', () => {
  state.ai.configError = false;
  state.ai.config = null;
  renderAiSettings();
  ensureAiConfig({ force: true }).then((cfg) => {
    if (state.view !== 'settings') return;
    renderAiSettings();
    if (cfg) syncAiConfigForm();
  });
});

els.clearHistory.addEventListener('click', () => {
  const n = state.history.length;
  if (!n) return;
  state.history = [];
  writeStorage(STORAGE.history, state.history);
  renderDataSettings();
  updateWaveUI();
  toast(`История прослушиваний очищена (${n})`);
});

els.clearWaveDislikes.addEventListener('click', () => {
  const w = state.wave;
  const n = w.banned.length;
  if (!n) return;
  w.banned = [];
  writeStorage(STORAGE.waveBanned, w.banned);
  w.tasteRev += 1;
  renderDataSettings();
  updateWaveUI();
  if (state.view === 'wave') renderWave();
  toast(`Дизлайки в «Моей волне» сброшены (${n})`);
});

// hero
els.heroPlay.addEventListener('click', () => {
  if (!state.tracks.length) {
    toast('Список ещё загружается');
    return;
  }
  playFromList(state.tracks, 0);
});

els.heroShuffle.addEventListener('click', () => {
  if (!state.tracks.length) return;
  if (!state.shuffle) {
    state.shuffle = true;
    applyShuffleUI();
  }
  const index = Math.floor(Math.random() * state.tracks.length);
  playFromList(state.tracks, index);
});

// плеер
els.btnPlay.addEventListener('click', togglePlay);
els.btnNext.addEventListener('click', () => playNext(false));
els.btnPrev.addEventListener('click', playPrev);
els.btnShuffle.addEventListener('click', toggleShuffle);
els.btnRepeat.addEventListener('click', cycleRepeat);

els.playerLike.addEventListener('click', () => {
  if (state.current) toggleLike(state.current);
});

els.btnMute.addEventListener('click', () => {
  audio.muted = !audio.muted;
  applyVolumeUI();
});

els.volume.addEventListener('input', () => {
  audio.muted = false;
  audio.volume = Number(els.volume.value);
  writeStorage(STORAGE.volume, audio.volume);
  applyVolumeUI();
});

els.playerTitle.addEventListener('click', () => {
  if (state.current?.permalink) window.open(state.current.permalink, '_blank', 'noopener');
});

els.playerArtist.addEventListener('click', () => {
  if (state.current?.artistUrl) window.open(state.current.artistUrl, '_blank', 'noopener');
});

// скрытые исполнители: чипсы в «Настройках» и контекстное меню по ПКМ
els.blockedArtistsList.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-unblock-artist]');
  if (!chip) return;
  setArtistBlocked(chip.dataset.unblockArtist, false);
});

els.blockedRestoreAll.addEventListener('click', () => {
  if (!state.blockedArtists.length) return;
  const count = state.blockedArtists.length;
  state.blockedArtists = [];
  writeStorage(STORAGE.blockedArtists, state.blockedArtists);
  applyArtistBlockChange();
  toast(`Скрытые исполнители возвращены (${count})`);
});

els.artistMenuToggle.addEventListener('click', () => {
  const artist = artistMenuArtist;
  closeArtistMenu();
  if (!artist) return;
  setArtistBlocked(artist, !isArtistBlocked(artist));
});

document.addEventListener('contextmenu', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-artist]') : null;
  const artist = target?.dataset?.artist || '';
  if (!artistKey(artist)) return;
  event.preventDefault();
  const rect = target.getBoundingClientRect();
  const keyboard = event.clientX === 0 && event.clientY === 0;
  const x = keyboard ? rect.left + 8 : event.clientX;
  const y = keyboard ? rect.bottom + 4 : event.clientY;
  openArtistMenu(artist, x, y);
});

document.addEventListener(
  'pointerdown',
  (event) => {
    if (els.artistMenu.hidden) return;
    if (event.target instanceof Node && els.artistMenu.contains(event.target)) return;
    closeArtistMenu();
  },
  true,
);

document.addEventListener(
  'keydown',
  (event) => {
    if (els.artistMenu.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeArtistMenu();
      return;
    }
    if (event.key === 'Tab') {
      closeArtistMenu();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && els.artistMenu.contains(document.activeElement)) {
      // Не даём глобальному обработчику Space переключить воспроизведение:
      // кнопку меню активирует сам браузер.
      event.stopPropagation();
    }
  },
  true,
);

window.addEventListener('blur', closeArtistMenu);
window.addEventListener('resize', closeArtistMenu);
els.main.addEventListener('scroll', closeArtistMenu, { passive: true });

// поиск: один запрос ищет сразу и треки, и плейлисты
function exitSearchView() {
  if (state.view === 'search') goHome();
}

els.searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const q = els.searchInput.value.trim();
  if (!q) return;
  clearTimeout(searchTimer);
  runSearch(q);
});

els.searchInput.addEventListener('input', () => {
  const q = els.searchInput.value.trim();
  els.searchClear.hidden = !q;
  clearTimeout(searchTimer);
  if (!q) {
    exitSearchView();
    return;
  }
  if (q.length < 2) return;
  searchTimer = setTimeout(() => runSearch(q), 400);
});

els.searchClear.addEventListener('click', () => {
  clearTimeout(searchTimer);
  els.searchInput.value = '';
  els.searchClear.hidden = true;
  exitSearchView();
  els.searchInput.focus();
});

// лента плейлистов в результатах поиска
els.searchPlaylistsGrid.addEventListener('click', (event) => {
  const card = event.target.closest('.playlist-card[data-playlist-id]');
  if (!card) return;
  openPlaylist(card.dataset.playlistId, { fromSearch: state.search.q || '' });
});

els.searchPlaylistsMore.addEventListener('click', loadMoreSearchPlaylists);
els.searchPlaylistsPrev.addEventListener('click', () => scrollPlaylistStrip(-1));
els.searchPlaylistsNext.addEventListener('click', () => scrollPlaylistStrip(1));
els.searchPlaylistsGrid.addEventListener('scroll', updatePlaylistStripButtons, { passive: true });

// навигация
els.sideLinks.forEach((link) => {
  link.addEventListener('click', () => {
    clearTimeout(searchTimer);
    const view = link.dataset.view;
    if (view === 'home') goHome();
    else if (view === 'trending') {
      setView('trending');
      els.searchInput.value = '';
      els.searchClear.hidden = true;
      loadFeed('all', { force: true });
    } else if (view === 'liked') renderLiked();
    else if (view === 'wave') openWaveView({ autostart: true });
    else if (view === 'settings') openSettings();
  });
});

els.chips.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-genre]');
  if (!chip) return;
  clearTimeout(searchTimer);
  state.genre = chip.dataset.genre;
  updateChipStates();
  loadFeed(chip.dataset.genre);
});

// открытый плейлист
els.playlistBack.addEventListener('click', () => {
  clearTimeout(searchTimer);
  const q = state.playlistQ;
  if (q) {
    // Плейлист открыт из результатов поиска — возвращаемся к ним.
    els.searchInput.value = q;
    els.searchClear.hidden = false;
    runSearch(q);
  } else {
    goHome();
  }
});

els.playlistPlay.addEventListener('click', () => {
  if (!state.tracks.length) return;
  playFromList(state.tracks, 0);
});

els.playlistShuffle.addEventListener('click', () => {
  if (!state.tracks.length) return;
  if (!state.shuffle) {
    state.shuffle = true;
    applyShuffleUI();
  }
  playFromList(state.tracks, Math.floor(Math.random() * state.tracks.length));
});

els.btnLiked.addEventListener('click', () => renderLiked());
$('#brand').addEventListener('click', (event) => {
  event.preventDefault();
  goHome();
});

els.loadMore.addEventListener('click', () => {
  if (state.view === 'search' && state.search.q) loadMoreSearchTracks();
});

function goHome() {
  clearTimeout(searchTimer);
  setView('home');
  els.searchInput.value = '';
  els.searchClear.hidden = true;
  loadFeed(state.genre);
  els.main.scrollTo({ top: 0, behavior: 'smooth' });
}

// перерисовка мини-волн при изменении размера окна
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    schedulePaintRowWaves();
    if (state.ai.tracks.length) schedulePaintRowWaves(els.recList);
    if (state.view === 'wave' && state.queue.length) schedulePaintRowWaves(els.waveList);
    if (state.view === 'search' && !els.searchPlaylists.hidden) updatePlaylistStripButtons();
  }, 150);
});

// запоминаем вкладку и место в списке — в том числе при закрытии приложения
els.main.addEventListener('scroll', saveSessionSoon, { passive: true });
window.addEventListener('pagehide', saveSession);
window.addEventListener('beforeunload', saveSession);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveSession();
});

// клавиатура
document.addEventListener('keydown', (event) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');

  if (event.code === 'Space' && !typing) {
    event.preventDefault();
    togglePlay();
    return;
  }
  if (event.key === '/' && !typing) {
    event.preventDefault();
    els.searchInput.focus();
    return;
  }
  if (event.key === 'Escape' && document.activeElement === els.searchInput) {
    els.searchInput.blur();
    return;
  }
  if (typing) return;

  if (event.key === 'ArrowRight' && event.shiftKey) {
    event.preventDefault();
    playNext(false);
    return;
  }
  if (event.key === 'ArrowLeft' && event.shiftKey) {
    event.preventDefault();
    playPrev();
    return;
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    audio.currentTime = Math.min(getDuration(), audio.currentTime + 5);
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    audio.currentTime = Math.max(0, audio.currentTime - 5);
  }
  if (event.key.toLowerCase() === 'm') {
    audio.muted = !audio.muted;
    applyVolumeUI();
  }
});

/* ------------------------------------------------------------
   Инициализация
   ------------------------------------------------------------ */

function init() {
  const session = loadSession();

  ensureAiConfig();
  initVolume();
  initWaveVisual();
  applyRepeatUI();
  applyShuffleUI();
  updatePlayerMeta(null);
  updateWaveUI();
  setLoading(false);

  if (!GENRES.some((g) => g.key === state.genre)) state.genre = 'all';
  if (session?.genre && GENRES.some((g) => g.key === session.genre)) {
    state.genre = session.genre;
  }

  renderChips();
  updateNavState();

  // возвращаемся туда, где остановились: вкладка, жанр, поиск, прокрутка
  if (session?.view === 'wave') {
    openWaveView({ autostart: false });
  } else if (session?.view === 'settings') {
    openSettings();
    restoreScroll(session);
  } else if (session?.view === 'liked') {
    renderLiked();
    restoreScroll(session);
  } else if (session?.view === 'playlist' && session.playlistId) {
    state.playlistQ = session.playlistQ || '';
    openPlaylist(session.playlistId, { restore: true }).then((ok) => {
      if (ok) restoreScroll(session);
      else goHome();
    });
  } else if (session?.view === 'search' && session.q) {
    els.searchInput.value = session.q;
    els.searchClear.hidden = false;
    runSearch(session.q).then(() => restoreScroll(session));
  } else if (session?.view === 'trending') {
    setView('trending');
    loadFeed('all', { force: true }).then(() => restoreScroll(session));
  } else {
    loadFeed(state.genre).then(() => restoreScroll(session));
  }

  requestAnimationFrame(frame);

  // подсказка при загрузке без трека
  els.btnPlay.title = 'Играть';
}

init();
