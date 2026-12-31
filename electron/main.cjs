'use strict';

/**
 * SoundCloud — десктопное приложение (Electron).
 *
 * Поднимает встроенный сервер плеера на свободном порту и открывает его
 * в окне приложения. Внешние ссылки открываются в системном браузере.
 */

const { app, BrowserWindow, Menu, shell, dialog, screen, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const SERVER_SCRIPT = path.join(ROOT, 'server.js');
const ICON = path.join(ROOT, 'build', 'icon.ico');

const SMOKE_TEST = process.env.SC_SMOKE === '1';

let win = null;
let httpServer = null;
let serverModule = null;
let serverPort = 0;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------------------------------------------------------- */
/* Журнал (помогает, если приложение не открылось)                  */
/* ---------------------------------------------------------------- */

const LOG_FILE = path.join(app.getPath('userData'), 'app.log');

function log(...parts) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(
      LOG_FILE,
      `[${new Date().toISOString()}] ${parts.map(String).join(' ')}\n`,
    );
  } catch {
    /* журнал не критичен */
  }
}

function logError(label, err) {
  log(label, err && err.stack ? err.stack : String(err));
}

process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
  dialog.showErrorBox('SoundCloud', `Непредвиденная ошибка:\n\n${err.message}`);
  app.quit();
});

process.on('unhandledRejection', (err) => logError('unhandledRejection', err));

log('--- start ---', `packaged=${app.isPackaged}`, `argv=${process.argv.slice(1).join(' ')}`);

if (process.platform === 'win32') {
  app.setAppUserModelId('com.soundcloud.player');
}

// В упакованном приложении папка приложения доступна только для чтения,
// поэтому кэш ключа пишем в профиль пользователя.
if (app.isPackaged) {
  process.env.SC_DATA_DIR = app.getPath('userData');
}

/* ---------------------------------------------------------------- */
/* Один экземпляр приложения                                        */
/* ---------------------------------------------------------------- */

if (!app.requestSingleInstanceLock()) {
  log('single-instance lock not acquired — quitting');
  app.quit();
} else {
  log('single-instance lock acquired');
  app.on('second-instance', () => {
    log('second-instance: focusing window');
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    log('app ready');
    bootstrap();
  });
}

/* ---------------------------------------------------------------- */
/* Состояние окна                                                   */
/* ---------------------------------------------------------------- */

function statePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const data = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    if (Number.isFinite(data.width) && Number.isFinite(data.height)) return data;
  } catch {
    /* первый запуск */
  }
  return { width: 1280, height: 840 };
}

function saveWindowState() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  try {
    fs.mkdirSync(path.dirname(statePath()), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(win.getBounds()));
  } catch {
    /* не критично */
  }
}

/**
 * Приводит сохранённые размеры к текущему экрану: окно не должно
 * оказаться больше монитора или за его пределами.
 */
function normalizeBounds(state) {
  const primary = screen.getPrimaryDisplay().workArea;
  const areas = screen.getAllDisplays().map((d) => d.workArea);

  const width = Math.min(Math.max(Number(state.width) || 1280, 940), primary.width);
  const height = Math.min(Math.max(Number(state.height) || 840, 620), primary.height);

  let x = Number.isFinite(state.x)
    ? state.x
    : Math.round(primary.x + (primary.width - width) / 2);
  let y = Number.isFinite(state.y)
    ? state.y
    : Math.round(primary.y + (primary.height - height) / 2);

  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const visibleOnSomeDisplay = areas.some(
    (a) =>
      centerX >= a.x &&
      centerX <= a.x + a.width &&
      centerY >= a.y &&
      centerY <= a.y + a.height,
  );

  if (!visibleOnSomeDisplay) {
    x = Math.round(primary.x + (primary.width - width) / 2);
    y = Math.round(primary.y + (primary.height - height) / 2);
  }

  return { x, y, width, height };
}

/* ---------------------------------------------------------------- */
/* Встроенный сервер                                                */
/* ---------------------------------------------------------------- */

// Сохранения в приложении (лайки, вкладка, громкость) живут в localStorage и
// привязаны к адресу 127.0.0.1:<порт>. Если порт каждый раз новый, браузерный
// профиль считается другим сайтом и всё теряется — поэтому порт постоянный.
const PREFERRED_PORTS = [47219, 47220, 47221];

async function startEmbeddedServer() {
  log('starting embedded server', SERVER_SCRIPT);
  serverModule = await import(pathToFileURL(SERVER_SCRIPT).href);
  const { startServer } = serverModule;

  let result = null;
  let lastError = null;

  for (const port of PREFERRED_PORTS) {
    try {
      result = await startServer(port);
      break;
    } catch (err) {
      lastError = err;
      log('port is busy, trying next', port, err.code || err.message);
    }
  }

  if (!result) {
    log('all preferred ports are busy, using a free one', lastError?.code || '');
    result = await startServer(0);
  }

  httpServer = result.server;
  serverPort = result.port;
  log('embedded server ready on port', serverPort);
}

function stopServer() {
  if (!httpServer) return;
  try {
    httpServer.close();
  } catch {
    /* уже остановлен */
  }
  httpServer = null;
}

/**
 * Мост в YouCord через IPC: HTTP-пул страницы к 127.0.0.1 может быть занят
 * загрузкой HLS-сегментов и волн, и POST /api/now-playing вставал в очередь.
 * Здесь состояние сразу пишется в общий файл, минуя сеть браузера.
 */
ipcMain.on('youcord:now-playing', (event, payload) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  if (!serverModule || typeof serverModule.setNowPlaying !== 'function') return;
  serverModule.setNowPlaying(payload).catch(() => {
    /* мост не критичен для воспроизведения */
  });
});

/* ---------------------------------------------------------------- */
/* Меню                                                             */
/* ---------------------------------------------------------------- */

function buildMenu() {
  const devItems = app.isPackaged
    ? []
    : [{ type: 'separator' }, { label: 'Инструменты разработчика', role: 'toggleDevTools' }];

  return Menu.buildFromTemplate([
    {
      label: 'Файл',
      submenu: [{ label: 'Выход', accelerator: 'Alt+F4', role: 'quit' }],
    },
    {
      label: 'Вид',
      submenu: [
        { label: 'Обновить', accelerator: 'Ctrl+R', role: 'reload' },
        { label: 'Полный экран', accelerator: 'F11', role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Увеличить', role: 'zoomIn' },
        { label: 'Уменьшить', role: 'zoomOut' },
        { label: 'Обычный масштаб', role: 'resetZoom' },
        ...devItems,
      ],
    },
    {
      label: 'Справка',
      submenu: [
        {
          label: 'О приложении',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: 'SoundCloud',
              message: 'SoundCloud — десктопный плеер',
              detail:
                'Неофициальный клиент: музыка воспроизводится напрямую с SoundCloud.\n' +
                `Версия ${app.getVersion()}`,
            });
          },
        },
      ],
    },
  ]);
}

/* ---------------------------------------------------------------- */
/* Окно                                                             */
/* ---------------------------------------------------------------- */

function createWindow() {
  const bounds = normalizeBounds(loadWindowState());

  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 900,
    minHeight: 600,
    title: 'SoundCloud',
    icon: ICON,
    backgroundColor: '#0e0e0f',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => {
    log('ready-to-show: showing window');
    win.show();
  });

  win.webContents.once('did-finish-load', () => {
    log('did-finish-load', `visible=${win.isVisible()}`);
    if (!win.isVisible()) win.show();
  });

  win.webContents.on('did-fail-load', (_event, code, desc) => {
    logError('did-fail-load', `${code} ${desc}`);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    log('render-process-gone', JSON.stringify(details));
    if (!win || win.isDestroyed()) return;
    dialog.showErrorBox('SoundCloud', 'Окно приложения остановилось. Перезапустите его.');
    app.quit();
  });

  win.on('show', () => log('window shown'));
  win.on('hide', () => log('window hidden'));

  win.on('close', saveWindowState);
  win.on('closed', () => {
    log('window closed');
    win = null;
  });

  // внешние ссылки — в системный браузер, а не в новое окно приложения
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`http://127.0.0.1:${serverPort}`)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  win.loadURL(`http://127.0.0.1:${serverPort}/`);

  log('window created', `bounds=${JSON.stringify(win.getBounds())}`);

  // Страховка: если ready-to-show по какой-то причине не придёт,
  // окно всё равно покажем — пусть лучше будет тёмный экран, чем ничего.
  setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    if (win.isVisible()) return;
    log('ready-to-show did not fire in time — showing window anyway');
    win.show();
  }, 2500);

  if (SMOKE_TEST) {
    win.webContents.once('did-finish-load', () => runSmokeTest());
  }
}

/* ---------------------------------------------------------------- */
/* Автопроверка (SC_SMOKE=1)                                        */
/* ---------------------------------------------------------------- */

async function runSmokeTest() {
  try {
    await delay(2500);
    const result = await win.webContents.executeJavaScript(
      `(async () => {
         const deadline = Date.now() + 20000;
         while (Date.now() < deadline && !document.querySelector('.track-row')) {
           await new Promise((r) => setTimeout(r, 300));
         }
         const rows = document.querySelectorAll('.track-row').length;
         document.querySelector('.track-row')?.click();
         await new Promise((r) => setTimeout(r, 8000));
         const a = document.getElementById('audio');
         return {
           rows,
           title: document.getElementById('playerTitle').textContent,
           playing: !a.paused,
           time: Math.round(a.currentTime * 10) / 10,
           duration: a.duration,
           error: a.error ? a.error.code : null,
         };
       })()`,
      true,
    );
    console.log('SMOKE', JSON.stringify(result));
    log('SMOKE', JSON.stringify(result));
  } catch (err) {
    console.log('SMOKE ERROR', err.message);
    log('SMOKE ERROR', err.message);
  }
  app.quit();
}

/* ---------------------------------------------------------------- */
/* Жизненный цикл                                                   */
/* ---------------------------------------------------------------- */

async function bootstrap() {
  log('bootstrap: building menu');
  Menu.setApplicationMenu(buildMenu());

  try {
    await startEmbeddedServer();
    createWindow();
  } catch (err) {
    logError('bootstrap failed', err);
    dialog.showErrorBox(
      'SoundCloud',
      `Не удалось запустить приложение.\n\n${err.message}\n\n` +
        'Проверьте, что есть доступ к интернету.',
    );
    app.quit();
  }
}

app.on('before-quit', () => {
  log('before-quit');
  stopServer();
});

app.on('window-all-closed', () => {
  log('window-all-closed');
  stopServer();
  app.quit();
});
