const TRYSTERO_URL = "https://esm.sh/trystero@0.20.1/nostr";
const APP_ID = "double-agent-6x6-pvp";

class PeerSession {
  constructor(onStatus, onMessage) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.room = null;
    this.sendAction = null;
    this.peerId = null;
    this.isHost = false;
  }

  destroy() {
    if (this.room) {
      try { this.room.leave(); } catch (_) {}
    }
    this.room = null;
    this.sendAction = null;
    this.peerId = null;
  }

  async _connect(roomId, isHost) {
    this.destroy();
    this.isHost = isHost;
    this.onStatus(isHost ? "Создаём комнату..." : `Подключение к комнате ${roomId}...`, null);

    try {
      const { joinRoom } = await import(TRYSTERO_URL);
      this.room = joinRoom({ appId: APP_ID }, roomId);

      const [sendMsg, getMsg] = this.room.makeAction("game");
      this.sendAction = sendMsg;

      if (isHost) {
        const url = `${location.origin}${location.pathname}?room=${roomId}`;
        this.onStatus("Ожидание соперника по ссылке...", url);
      } else {
        this.onStatus("Ищем хоста в комнате...", null);
      }

      this.room.onPeerJoin((id) => {
        if (this.peerId) return; // В комнате только двое
        this.peerId = id;
        this.onStatus("Соперник подключён! Расставьте фигуры и нажмите «В бой».", null);
        this.onMessage({ type: "CONNECTED" });
      });

      this.room.onPeerLeave((id) => {
        if (id === this.peerId) {
          this.peerId = null;
          this.onStatus("Соперник отключился.", null);
        }
      });

      getMsg((data, id) => {
        if (id === this.peerId) this.onMessage(data);
      });
    } catch (err) {
      console.error(err);
      this.onStatus("Не удалось подключиться к сети. Попробуйте обновить страницу.", null);
    }
  }

  hostRoom() {
    const roomId = "da-" + Math.random().toString(36).slice(2, 7);
    this._connect(roomId, true);
  }

  joinRoom(roomId) {
    this._connect(roomId, false);
  }

  send(msg) {
    if (this.sendAction && this.peerId) {
      this.sendAction(msg, this.peerId);
    }
  }
}