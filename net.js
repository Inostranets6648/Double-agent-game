const BROKER_URL = "wss://broker.emqx.io:8084/mqtt";
const TOPIC_PREFIX = "double-agent-6x6-v1/";

class PeerSession {
  constructor(onStatus, onMessage) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.client = null;
    this.topic = null;
    this.clientId = "p_" + Math.random().toString(36).slice(2, 9);
    this.isHost = false;
    this.connected = false;
  }

  destroy() {
    if (this.client) {
      try { this.client.end(true); } catch (_) {}
    }
    this.client = null;
    this.topic = null;
    this.connected = false;
  }

  _connect(roomId, isHost) {
    this.destroy();
    this.isHost = isHost;
    this.topic = TOPIC_PREFIX + roomId;
    this.onStatus(isHost ? "Создаём комнату..." : `Подключение к комнате ${roomId}...`, null);

    this.client = mqtt.connect(BROKER_URL, {
      clientId: this.clientId,
      clean: true,
      connectTimeout: 8000,
    });

    this.client.on("connect", () => {
      this.client.subscribe(this.topic, (err) => {
        if (err) {
          this.onStatus("Ошибка подписки на канал.", null);
          return;
        }
        if (isHost) {
          const url = `${location.origin}${location.pathname}?room=${roomId}`;
          this.onStatus("Ожидание соперника по ссылке...", url);
        } else {
          this.onStatus("Соединяемся с хостом...", null);
          this._rawSend({ type: "__JOIN__" });
        }
      });
    });

    this.client.on("message", (_topic, payload) => {
      let data;
      try { data = JSON.parse(payload.toString()); } catch (_) { return; }
      if (!data || data._from === this.clientId) return;

      if (data.type === "__JOIN__" && this.isHost && !this.connected) {
        this.connected = true;
        this._rawSend({ type: "__WELCOME__" });
        this.onStatus("Соперник подключён! Расставьте фигуры и нажмите «В бой».", null);
        this.onMessage({ type: "CONNECTED" });
        return;
      }

      if (data.type === "__WELCOME__" && !this.isHost && !this.connected) {
        this.connected = true;
        this.onStatus("Соперник подключён! Расставьте фигуры и нажмите «В бой».", null);
        this.onMessage({ type: "CONNECTED" });
        return;
      }

      if (this.connected) {
        this.onMessage(data);
      }
    });

    this.client.on("error", (err) => {
      console.error("[MQTT Error]", err);
      this.onStatus("Ошибка соединения с брокером.", null);
    });
  }

  _rawSend(obj) {
    if (this.client && this.client.connected && this.topic) {
      this.client.publish(this.topic, JSON.stringify({ ...obj, _from: this.clientId }));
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
    if (this.connected) this._rawSend(msg);
  }
}
