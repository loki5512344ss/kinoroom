
export class RoomSocket {
  constructor() {
    this.ws = null;
    this.pending = new Map();
    this.seq = 0;
    this.connecting = null;
    this.reconnectTimer = null;
    this.heartbeat = null;
    this.closed = false;
    this.status = 'offline';
    this.selfId = null;
    this.onMessage = null;
    this.onStatus = null;
    this.onOpen = null;
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus?.(status);
  }

  connect() {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.connecting) return this.connecting;
    this.clearReconnect();
    this.setStatus('connecting');

    const promise = new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try {
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${protocol}//${location.host}/ws`);
      } catch (error) {
        reject(error);
        return;
      }
      this.ws = ws;

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // Ignore.
        }
        reject(new Error('Сервер не ответил.'));
      }, 8000);

      ws.addEventListener('open', () => {
        clearTimeout(timeout);
        if (settled) return;
        settled = true;
        if (this.ws !== ws) return;
        this.connecting = null;
        this.setStatus('online');
        this.startHeartbeat();
        this.onOpen?.();
        resolve();
      });

      ws.addEventListener('message', (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message?.type === 'ack' && message.id != null) {
          const entry = this.pending.get(message.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pending.delete(message.id);
          if (message.ok) {
            entry.resolve(message);
          } else {
            const error = new Error(message.error || 'Ошибка сервера.');
            error.code = message.code || 'server_error';
            entry.reject(error);
          }
          return;
        }
        this.onMessage?.(message);
      });

      ws.addEventListener('close', () => {
        clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(new Error('Нет соединения с сервером.'));
        }
        if (this.ws === ws) this.ws = null;
        this.connecting = null;
        this.stopHeartbeat();
        this.rejectPending(new Error('Соединение потеряно.'));
        this.setStatus('offline');
        if (!this.closed) this.scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        // The close event carries the retry logic.
      });
    });

    this.connecting = promise;
    promise.finally(() => {
      if (this.connecting === promise) this.connecting = null;
    }).catch(() => {});
    return promise;
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send('room:ping').catch(() => {});
      }
    }, 25_000);
  }

  stopHeartbeat() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch(() => {});
    }, 1800);
  }

  clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  async send(type, payload = {}, timeoutMs = 10_000) {
    if (this.ws?.readyState !== WebSocket.OPEN) await this.connect();
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Нет соединения с сервером.');
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Сервер не ответил.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({ id, type, ...payload }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  rejectPending(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  close() {
    this.closed = true;
    this.clearReconnect();
    this.stopHeartbeat();
    this.rejectPending(new Error('Соединение закрыто.'));
    try {
      this.ws?.close();
    } catch {
      // Ignore.
    }
    this.ws = null;
    this.setStatus('offline');
  }
}

export const socket = new RoomSocket();
