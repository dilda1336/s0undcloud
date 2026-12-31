'use strict';

/**
 * Мост страницы плеера к главному процессу Electron.
 * Страница работает в песочнице, поэтому наружу отдаём только одну функцию:
 * сообщить текущее состояние трека для YouCord (Discord Rich Presence).
 * Так состояние не зависит от HTTP-соединений страницы к 127.0.0.1,
 * которые могут быть заняты загрузкой HLS-сегментов.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('youcordBridge', {
  reportNowPlaying(payload) {
    try {
      ipcRenderer.send('youcord:now-playing', payload);
    } catch {
      /* мост не критичен для воспроизведения */
    }
  },
});
