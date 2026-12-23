// Who is in the room, who leads it and who may add videos.
import { dom } from '../core/dom.js';
import { state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { paintAvatar } from '../home/account.js';
import { isHost } from './session.js';

export function renderMembers() {
  const host = isHost();
  dom.queueLockRow.hidden = !host;
  dom.queueLock.checked = state.room?.guestsCanAdd !== false;
  dom.membersList.replaceChildren(
    ...(state.room?.users || []).map((user) => {
      const row = document.createElement('li');
      row.className = 'member';
      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      paintAvatar(avatar, user.name, user.avatar || '');
      const name = document.createElement('span');
      name.className = 'profile-name';
      name.textContent = user.id === state.selfId ? `${user.name} (ты)` : user.name;
      row.append(avatar, name);
      if (user.isHost || user.id === state.room.hostId) {
        const badge = document.createElement('small');
        badge.textContent = 'Ведущий';
        row.append(badge);
      } else if (host) {
        const give = document.createElement('button');
        give.type = 'button';
        give.className = 'button';
        give.textContent = 'Сделать ведущим';
        give.addEventListener('click', () => {
          socket.send('room:host:give', { userId: user.id }).catch((error) => showToast(error.message, true));
        });
        row.append(give);
      }
      return row;
    }),
  );
}

export function setupMembers() {
  dom.membersBtn.addEventListener('click', () => {
    renderMembers();
    dom.membersDialog.showModal();
  });
  dom.queueLock.addEventListener('change', () => {
    socket.send('room:settings', { guestsCanAdd: dom.queueLock.checked }).catch((error) => {
      renderMembers();
      showToast(error.message, true);
    });
  });
}
