const BROKER_URL = "wss://broker.emqx.io:8084/mqtt";
const TOPIC_PREFIX = "double-agent-6x6-v1/";

class PeerSession {
  constructor(onStatus, onMessage) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.client = null;
    this.topic = null;
    this.roomUrl = null;
    this.clientId = "p_" + Math.random().toString(36).slice(2, 10);
    this.peerId = null;
    this.isHost = false;
    this.connected = false;
    this.helloTimer = null;
  }

  destroy() {
    if (this.helloTimer) clearInterval(this.helloTimer);
    this.helloTimer = null;
    if (this.client) {
      try { this.client.end(true); } catch (_) {}
    }
    this.client = null;
    this.topic = null;
    this.peerId = null;
    this.connected = false;
  }

  joinRoom(roomId) {
    this.destroy();
    this.topic = TOPIC_PREFIX + roomId;
    this.roomUrl = `${location.origin}${location.pathname}?room=${encodeURIComponent(roomId)}`;
    this.onStatus(`Подключение к комнате «${roomId}»...`, this.roomUrl);

    this.client = mqtt.connect(BROKER_URL, {
      clientId: this.clientId,
      clean: true,
      connectTimeout: 8000,
    });

    this.client.on("connect", () => {
      this.client.subscribe(this.topic, (err) => {
        if (err) {
          this.onStatus("Ошибка подписки на канал.", this.roomUrl);
          return;
        }
        this.onStatus("Ожидание соперника в комнате...", this.roomUrl);
        this._rawSend({ type: "__HELLO__" });
        // Периодически пингуем комнату, пока не придёт соперник
        this.helloTimer = setInterval(() => {
          if (!this.connected) this._rawSend({ type: "__HELLO__" });
        }, 2500);
      });
    });

    this.client.on("message", (_topic, payload) => {
      let data;
      try { data = JSON.parse(payload.toString()); } catch (_) { return; }
      if (!data || data._from === this.clientId) return;

      if (data.type === "__HELLO__") {
        this._rawSend({ type: "__HELLO_ACK__" });
        if (!this.connected || this.peerId !== data._from) {
          this._onPaired(data._from);
        }
        return;
      }

      if (data.type === "__HELLO_ACK__") {
        if (!this.connected || this.peerId !== data._from) {
          this._onPaired(data._from);
        }
        return;
      }

      if (this.connected && data._from === this.peerId) {
        this.onMessage(data);
      }
    });

    this.client.on("error", (err) => {
      console.error("[MQTT Error]", err);
      this.onStatus("Ошибка соединения с брокером.", this.roomUrl);
    });
  }

  _onPaired(otherId) {
    this.peerId = otherId;
    this.connected = true;
    // Кто ходит первым в 1-й партии определяется симметрично без деления на «создать/войти»
    this.isHost = this.clientId < otherId;
    if (this.helloTimer) {
      clearInterval(this.helloTimer);
      this.helloTimer = null;
    }
    this.onStatus("Соперник в комнате! Расставьте фигуры и нажмите «В бой».", this.roomUrl);
    this.onMessage({ type: "CONNECTED" });
  }

  _rawSend(obj) {
    if (this.client && this.client.connected && this.topic) {
      this.client.publish(this.topic, JSON.stringify({ ...obj, _from: this.clientId }));
    }
  }

  send(msg) {
    if (this.connected) this._rawSend(msg);
  }
}
