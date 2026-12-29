const TRYSTERO_URL = "https://esm.sh/trystero@0.20.1/mqtt";
const APP_ID = "double-agent-6x6-pvp";

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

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
      this.room = joinRoom({ appId: APP_ID, rtcConfig: RTC_CONFIG }, roomId);

      const [sendMsg, getMsg] = this.room.makeAction("game");
      this.sendAction = sendMsg;

      if (isHost) {
        const url = `${location.origin}${location.pathname}?room=${roomId}`;
        this.onStatus("Ожидание соперника по ссылке...", url);
      } else {
        this.onStatus("Ищем хоста в комнате...", null);
      }

      this.room.onPeerJoin((id) => {
        if (this.peerId) return;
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
      console.error("[PvP Error]", err);
      this.onStatus("Ошибка подключения к сети (подробности в F12 → Console).", null);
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
