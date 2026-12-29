class PeerSession {
  constructor(onStatus, onMessage) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.peer = null;
    this.conn = null;
    this.isHost = false;
  }

  destroy() {
    if (this.conn) this.conn.close();
    if (this.peer) this.peer.destroy();
    this.conn = null;
    this.peer = null;
  }

  hostRoom() {
    this.destroy();
    this.isHost = true;
    const roomId = "da-" + Math.random().toString(36).slice(2, 7);
    this.onStatus("Создаём комнату...", null);

    this.peer = new Peer(roomId);
    this.peer.on("open", (id) => {
      const url = `${location.origin}${location.pathname}?room=${id}`;
      this.onStatus("Ожидание соперника по ссылке...", url);
    });
    this.peer.on("connection", (conn) => {
      if (this.conn) { conn.close(); return; }
      this._bindConn(conn);
    });
    this.peer.on("error", (err) => this.onStatus(`Ошибка сети: ${err.type}`, null));
  }

  joinRoom(roomId) {
    this.destroy();
    this.isHost = false;
    this.onStatus(`Подключение к комнате ${roomId}...`, null);

    this.peer = new Peer();
    this.peer.on("open", () => {
      const conn = this.peer.connect(roomId, { reliable: true });
      this._bindConn(conn);
    });
    this.peer.on("error", (err) => this.onStatus(`Ошибка подключения: ${err.type}`, null));
  }

  _bindConn(conn) {
    this.conn = conn;
    conn.on("open", () => {
      this.onStatus("Соперник подключён! Расставьте фигуры и нажмите «Готов».", null);
      this.onMessage({ type: "CONNECTED" });
    });
    conn.on("data", (data) => this.onMessage(data));
    conn.on("close", () => this.onStatus("Соперник отключился.", null));
  }

  send(msg) {
    if (this.conn && this.conn.open) this.conn.send(msg);
  }
}