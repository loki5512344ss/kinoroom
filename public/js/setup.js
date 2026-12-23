import { $, dom } from './core/dom.js';
import { STORAGE, storageSet, state } from './core/state.js';
import { socket } from './core/socket.js';
import { formatTime, showToast, copyText } from './core/utils.js';
import { setupHome, setView } from './home/start.js';
import { refreshRooms, renderRecent } from './home/lists.js';
import { updateMyProfile, refreshProfile, setupAccount } from './home/account.js';
import { isHost, inviteLink, openInviteDialog, leaveToHome, route } from './room/session.js';
import { setupSocket } from './room/events.js';
import { handleChat, handleQueueAdd, showTab } from './room/panel.js';
import { getDuration, showTapToSync, tick } from './room/playback.js';
import { applyVolume, updateConnection, togglePlayback, seekTo, toggleMute, setVolume, setRate, toggleFullscreen, toggleCaptions } from './room/controls.js';
import { setupMembers } from './room/people.js';

export function setupRoom() {
  dom.leaveBtn.addEventListener('click', () => void leaveToHome());
  dom.inviteBtn.addEventListener('click', openInviteDialog);
  dom.inviteCopyBtn.addEventListener('click', async () => {
    const copied = await copyText(dom.inviteLink.value || inviteLink());
    showToast(copied ? 'Ссылка скопирована.' : 'Не удалось скопировать ссылку.', !copied);
  });
  dom.shareBtn.addEventListener('click', async () => {
    if (!state.room || !navigator.share) return;
    try {
      await navigator.share({
        title: 'Смотреть вместе',
        url: inviteLink(),
      });
    } catch {
      // User cancelled share.
    }
  });

  dom.chatTab.addEventListener('click', () => showTab('chat'));
  dom.queueTab.addEventListener('click', () => showTab('queue'));
  dom.chatForm.addEventListener('submit', handleChat);
  dom.queueForm.addEventListener('submit', handleQueueAdd);
  dom.sponsorToggle.addEventListener('change', () => {
    if (!isHost()) {
      dom.sponsorToggle.checked = state.sponsorEnabled;
      showToast('SponsorBlock включает ведущий комнаты.');
      return;
    }
    state.sponsorEnabled = dom.sponsorToggle.checked;
    storageSet(STORAGE.sponsor, String(state.sponsorEnabled));
    state.skippedSegments.clear();
    showToast(state.sponsorEnabled ? 'SponsorBlock включён.' : 'SponsorBlock выключен.');
  });

  setupMembers();
  dom.captionsBtn.addEventListener('click', toggleCaptions);
  dom.playBtn.addEventListener('click', togglePlayback);
  dom.backBtn.addEventListener('click', () => seekTo((Number(state.player?.getTime?.()) || 0) - 10));
  dom.forwardBtn.addEventListener('click', () => seekTo((Number(state.player?.getTime?.()) || 0) + 10));
  dom.rateSelect.addEventListener('change', () => setRate(dom.rateSelect.value));
  dom.muteBtn.addEventListener('click', toggleMute);
  dom.volumeBar.addEventListener('input', () => setVolume(dom.volumeBar.value));
  dom.fullscreenBtn.addEventListener('click', toggleFullscreen);
  dom.pipBtn.addEventListener('click', () => {
    if (state.player?.pip) Promise.resolve(state.player.pip()).catch(() => {});
  });
  dom.tapToSync.addEventListener('click', () => {
    if (!state.player) return;
    dom.tapToSync.hidden = true;
    Promise.resolve(state.player.play?.()).then(() => {
      setTimeout(() => {
        if (state.room?.playback?.playing && !state.player?.isPlaying?.()) {
          showTapToSync();
          showToast('Браузер всё ещё блокирует автозапуск. Нажми play в плеере.', true);
        }
      }, 800);
    }).catch(() => {
      showTapToSync();
      showToast('Не удалось запустить видео.', true);
    });
  });
  let chromeTimer = 0;
  const revealChrome = () => {
    dom.playerShell.classList.remove('is-idle');
    clearTimeout(chromeTimer);
    chromeTimer = setTimeout(() => {
      if (dom.playerShell.dataset.playing === 'true' && !document.querySelector('dialog[open]')) {
        dom.playerShell.classList.add('is-idle');
      }
    }, 2600);
  };
  for (const event of ['pointermove', 'pointerdown', 'focusin', 'keydown']) {
    dom.playerShell.addEventListener(event, revealChrome, { passive: true });
  }
  dom.playerShell.addEventListener('pointerleave', revealChrome, { passive: true });
  revealChrome();

  dom.playerMount.addEventListener('click', () => {
    if (!state.currentItem) return;
    if (!isHost()) {
      showToast('Play и пауза — у ведущего комнаты.');
      return;
    }
    togglePlayback();
  });

  dom.seekBar.addEventListener('input', () => {
    if (!isHost()) return;
    state.seeking = true;
    const duration = getDuration();
    const time = (Number(dom.seekBar.value) / 1000) * duration;
    dom.currentTime.textContent = formatTime(time);
    dom.seekBar.style.setProperty('--progress', `${Number(dom.seekBar.value) / 10}%`);
  });
  dom.seekBar.addEventListener('change', () => {
    if (!isHost()) return;
    const duration = getDuration();
    const time = (Number(dom.seekBar.value) / 1000) * duration;
    state.seeking = false;
    seekTo(time);
  });

  document.addEventListener('fullscreenchange', () => {
    dom.playerShell.dataset.fullscreen = String(document.fullscreenElement === dom.playerShell);
  });
}

export function setupDialogs() {
  document.querySelectorAll('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => {
      const dialog = $(button.dataset.closeDialog);
      dialog?.close();
      dialog?.close();
    });
  });

  for (const dialog of [dom.inviteDialog, dom.accountDialog]) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  dom.inviteLink.addEventListener('focus', () => dom.inviteLink.select());
}

export function setupKeyboard() {
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (state.view !== 'room') return;
    const target = event.target;
    if (target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
    if (document.querySelector('dialog[open]')) return;

    const key = event.key.toLowerCase();
    if (event.code === 'Space' || key === 'k') {
      event.preventDefault();
      togglePlayback();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekTo((Number(state.player?.getTime?.()) || 0) - 10);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekTo((Number(state.player?.getTime?.()) || 0) + 10);
    } else if (key === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (key === 'f') {
      event.preventDefault();
      toggleFullscreen();
    }
  });
}

export function init() {
  state.messagesSeen = new Set();
  dom.volumeBar.value = String(state.volume);
  dom.sponsorToggle.checked = state.sponsorEnabled;
  updateMyProfile();
  renderRecent();
  setupSocket();
  setupHome();
  setupAccount();
  setupRoom();
  setupDialogs();
  setupKeyboard();
  void refreshProfile();
  void fetch('/api/config')
    .then((response) => response.json())
    .then((config) => {
      state.publicUrl = config.publicUrl;
    })
    .catch(() => {});
  setView('home');
  applyVolume();
  updateConnection('offline');
  route();
  setInterval(tick, 300);
  setInterval(() => void refreshRooms(), 4000);
  // Lets an invite link pasted into an already open tab work.
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', () => socket.close());
}

init();
