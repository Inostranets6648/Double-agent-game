const COLS = "АБВГДЕ";
const ROWS = "123456";
const START_SCANS = 3;
const SCAN_RECHARGE_TURNS = 3;

const fmt = (idx) => `${COLS[idx % 6]}${ROWS[Math.floor(idx / 6)]}`;
const scanCells = (r, c) => [r * 6 + c, r * 6 + c + 1, (r + 1) * 6 + c, (r + 1) * 6 + c + 1];
const isAdj = (a, b) => Math.abs(Math.floor(a / 6) - Math.floor(b / 6)) + Math.abs((a % 6) - (b % 6)) === 1;

const state = {
  mode: "BOT",
  phase: "SETUP",       // "SETUP" | "WAIT_READY" | "PLAY" | "LEAK" | "OVER"
  selectedPiece: "B",
  actionMode: "SHOT",   // "SHOT" | "SCAN" | "RELOCATE"
  relocateFrom: null,

  myTurn: true,
  mySkip: false,
  enemySkip: false,
  myReady: false,
  enemyReady: false,

  turnsCount: 0,
  botTurnsCount: 0,
  myScansLeft: START_SCANS,
  botScansLeft: START_SCANS,
  myRelocatesLeft: 1,
  botRelocatesLeft: 1,

  myBoard: {},
  botBoard: {},
  botAI: null,
  net: null,

  myShots: {},
  enemyShots: {},
  myScans: [],
  enemyScans: [],
  revealedEnemy: new Set(),
  revealedMy: new Set(),

  myBasesFound: 0,
  enemyBasesFound: 0,

  matchIndex: 0,
};

const $ = (id) => document.getElementById(id);

function addLog(text, cls = "") {
  const el = document.createElement("div");
  el.className = `log-entry ${cls}`;
  el.textContent = text;
  $("game-log").prepend(el);
}

function setStatus(text, dotState = "") {
  $("status-text").textContent = text;
  $("turn-indicator").className = "turn-dot" + (dotState ? ` ${dotState}` : "");
}

function pieceCounts() {
  const c = { B: 0, L: 0, F: 0 };
  Object.values(state.myBoard).forEach(v => c[v]++);
  return c;
}

function updateBattleButtons() {
  $("scans-left-cnt").textContent = state.myScansLeft;
  $("relocate-left-cnt").textContent = state.myRelocatesLeft;
  $("btn-act-scan").disabled = state.myScansLeft <= 0;
  $("btn-act-relocate").disabled = state.myRelocatesLeft <= 0;

  if (state.actionMode === "SCAN" && state.myScansLeft <= 0) setActionMode("SHOT");
  if (state.actionMode === "RELOCATE" && state.myRelocatesLeft <= 0) setActionMode("SHOT");
}

function resetMatch(keepNet = false) {
  state.phase = "SETUP";
  state.myBoard = {};
  state.myShots = {};
  state.enemyShots = {};
  state.myScans = [];
  state.enemyScans = [];
  state.revealedEnemy.clear();
  state.revealedMy.clear();
  state.myBasesFound = 0;
  state.enemyBasesFound = 0;
  state.mySkip = false;
  state.enemySkip = false;
  state.myReady = false;
  state.enemyReady = false;
  state.turnsCount = 0;
  state.botTurnsCount = 0;
  state.myScansLeft = START_SCANS;
  state.botScansLeft = START_SCANS;
  state.myRelocatesLeft = 1;
  state.botRelocatesLeft = 1;
  state.relocateFrom = null;
  state.actionMode = "SHOT";

  if (!keepNet && state.net) { state.net.destroy(); state.net = null; }

  $("result-modal").classList.add("hidden");
  $("setup-controls").classList.remove("hidden");
  $("battle-controls").classList.add("hidden");
  $("game-log").innerHTML = "";
  setActionMode("SHOT");
  setStatus("Расставьте 4 фигуры: 2 Базы, 1 Ловушку и 1 Фантом.");
  updateSetupButtons();
  updateBattleButtons();
  renderAll();
}

function updateSetupButtons() {
  const c = pieceCounts();
  $("cnt-B").textContent = 2 - c.B;
  $("cnt-L").textContent = 1 - c.L;
  $("cnt-F").textContent = 1 - c.F;
  $("btn-start-game").disabled = (Object.keys(state.myBoard).length !== 4);
  document.querySelectorAll(".btn-piece").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.piece === state.selectedPiece);
  });
}

function applyPreviewHighlight(cells) {
  const set = new Set(cells);
  $("enemy-board").querySelectorAll(".cell").forEach(el => {
    el.classList.toggle("scan-preview", set.has(Number(el.dataset.idx)));
  });
}

function clearPreviewHighlight() {
  $("enemy-board").querySelectorAll(".cell.scan-preview").forEach(el => {
    el.classList.remove("scan-preview");
  });
}

function renderBoard(elId, isPlayer) {
  const boardEl = $(elId);
  boardEl.innerHTML = "";

  boardEl.appendChild(document.createElement("div"));
  for (let c = 0; c < 6; c++) {
    const lbl = document.createElement("div");
    lbl.className = "coord-label";
    lbl.textContent = COLS[c];
    boardEl.appendChild(lbl);
  }

  const scans = isPlayer ? state.enemyScans : state.myScans;
  const scanStatus = {};
  for (const s of scans) {
    for (const cell of s.cells) {
      if (s.count === 0) scanStatus[cell] = false;
      else if (scanStatus[cell] !== false) scanStatus[cell] = true;
    }
  }

  const relocating = isPlayer && state.phase === "PLAY" && state.myTurn && state.actionMode === "RELOCATE";

  for (let r = 0; r < 6; r++) {
    const rLbl = document.createElement("div");
    rLbl.className = "coord-label";
    rLbl.textContent = ROWS[r];
    boardEl.appendChild(rLbl);

    for (let c = 0; c < 6; c++) {
      const idx = r * 6 + c;
      const cell = document.createElement("div");
      cell.className = "cell";
      cell.dataset.idx = idx;

      if (isPlayer) {
        const piece = state.myBoard[idx];
        const shot = state.enemyShots[idx];
        if (shot) {
          cell.textContent = shot === "." ? "·" : shot;
          cell.classList.add(shot === "." ? "hit-miss" : `hit-${shot}`);
        } else if (piece) {
          cell.textContent = piece;
          cell.classList.add(`piece-${piece}`);
          if (state.revealedMy.has(idx)) cell.classList.add("revealed");
          if (state.phase === "LEAK" && !state.revealedMy.has(idx)) cell.classList.add("leak-candidate");
          if (relocating) {
            cell.classList.add("relocate-source");
            if (state.relocateFrom === idx) cell.classList.add("relocate-selected");
          }
        } else {
          if (idx in scanStatus) cell.classList.add(scanStatus[idx] ? "scan-pos" : "scan-zero");
          if (relocating && state.relocateFrom !== null && isAdj(state.relocateFrom, idx)) {
            cell.classList.add("relocate-target");
          }
        }
        cell.addEventListener("click", () => onPlayerBoardClick(idx));
      } else {
        const shot = state.myShots[idx];
        if (shot) {
          cell.textContent = shot === "." ? "·" : shot;
          cell.classList.add(shot === "." ? "hit-miss" : `hit-${shot}`);
        } else if (state.phase === "OVER" && state.mode === "BOT" && state.botBoard[idx]) {
          const p = state.botBoard[idx];
          cell.textContent = p;
          cell.classList.add(`piece-${p}`, "enemy-reveal-end");
        } else if (state.revealedEnemy.has(idx)) {
          cell.textContent = "?";
          cell.classList.add("revealed");
        } else if (idx in scanStatus) {
          cell.classList.add(scanStatus[idx] ? "scan-pos" : "scan-zero");
        }

        cell.addEventListener("mouseenter", () => {
          if (state.phase === "PLAY" && state.myTurn && state.actionMode === "SCAN") {
            applyPreviewHighlight(scanCells(Math.min(r, 4), Math.min(c, 4)));
          }
        });
        cell.addEventListener("click", () => onEnemyBoardClick(r, c));
      }
      boardEl.appendChild(cell);
    }
  }
}

function renderScans() {
  const renderList = (elId, list, isEnemy) => {
    const box = $(elId);
    box.innerHTML = "";
    const nonZero = list.filter(s => s.count > 0);
    if (!nonZero.length) { box.textContent = "нет данных"; return; }
    for (const s of nonZero) {
      const b = document.createElement("span");
      b.className = `scan-badge ${isEnemy ? "enemy" : ""}`;
      b.textContent = `${s.label} → ${s.count}`;
      if (!isEnemy) {
        b.addEventListener("mouseenter", () => applyPreviewHighlight(s.cells));
        b.addEventListener("mouseleave", clearPreviewHighlight);
      }
      box.appendChild(b);
    }
  };
  renderList("player-scans", state.myScans, false);
  renderList("enemy-scans", state.enemyScans, true);
}

function renderAll() {
  $("my-bases-cnt").textContent = state.myBasesFound;
  $("enemy-bases-cnt").textContent = state.enemyBasesFound;
  const relocating = state.phase === "PLAY" && state.myTurn && state.actionMode === "RELOCATE";
  $("enemy-card").classList.toggle("active-target", state.phase === "PLAY" && state.myTurn && !relocating);
  $("player-card").classList.toggle("active-target", state.phase === "SETUP" || state.phase === "LEAK" || relocating);
  updateBattleButtons();
  renderBoard("player-board", true);
  renderBoard("enemy-board", false);
  renderScans();
}

$("enemy-board").addEventListener("mouseleave", clearPreviewHighlight);

function registerMyTurnDone() {
  state.turnsCount++;
  if (state.turnsCount % SCAN_RECHARGE_TURNS === 0) {
    state.myScansLeft++;
    addLog(`Пополнение: +1 скан (за каждые ${SCAN_RECHARGE_TURNS} хода).`, "log-info");
  }
}

function onPlayerBoardClick(idx) {
  if (state.phase === "SETUP") {
    if (state.myBoard[idx]) {
      delete state.myBoard[idx];
    } else {
      const c = pieceCounts();
      const max = state.selectedPiece === "B" ? 2 : 1;
      if (c[state.selectedPiece] >= max) return;
      state.myBoard[idx] = state.selectedPiece;
      const nc = pieceCounts();
      if (nc.B < 2) state.selectedPiece = "B";
      else if (nc.L < 1) state.selectedPiece = "L";
      else if (nc.F < 1) state.selectedPiece = "F";
    }
    updateSetupButtons();
    renderAll();
  } else if (state.phase === "LEAK") {
    if (!state.myBoard[idx] || state.enemyShots[idx] || state.revealedMy.has(idx)) return;
    state.revealedMy.add(idx);
    state.phase = "PLAY";
    addLog(`Утечка: соперник узнал, что на ${fmt(idx)} есть ваша фигура.`, "log-bad");
    if (state.mode === "BOT") state.botAI.updateFromTrapReveal(idx);
    else state.net.send({ type: "LEAK", idx });
    endMyTurn();
  } else if (state.phase === "PLAY" && state.myTurn && state.actionMode === "RELOCATE") {
    const piece = state.myBoard[idx];
    const shot = idx in state.enemyShots;
    if (piece && !shot) {
      state.relocateFrom = (state.relocateFrom === idx) ? null : idx;
      renderAll();
    } else if (!piece && !shot && state.relocateFrom !== null && isAdj(state.relocateFrom, idx)) {
      const from = state.relocateFrom;
      const movedPiece = state.myBoard[from];
      state.myBoard[idx] = movedPiece;
      delete state.myBoard[from];
      state.revealedMy.delete(from);
      state.myRelocatesLeft--;
      state.relocateFrom = null;
      setActionMode("SHOT");

      addLog(`[ВЫ] Манёвр: фигура ${movedPiece} перенесена ${fmt(from)} → ${fmt(idx)}.`, "log-info");
      registerMyTurnDone();

      if (state.mode === "BOT") state.botAI.applyOpponentRelocate();
      else state.net.send({ type: "RELOCATE" });

      endMyTurn();
    }
  }
}

function onEnemyBoardClick(r, c) {
  if (state.phase !== "PLAY" || !state.myTurn || state.actionMode === "RELOCATE") return;
  const idx = r * 6 + c;

  if (state.actionMode === "SCAN") {
    if (state.myScansLeft <= 0) return;
    const tr = Math.min(r, 4), lc = Math.min(c, 4);
    clearPreviewHighlight();
    state.myScansLeft--;
    registerMyTurnDone();

    if (state.mode === "BOT") {
      const cells = scanCells(tr, lc);
      const count = cells.filter(i => i in state.botBoard).length;
      applyMyScanResult(tr, lc, count);
    } else {
      state.myTurn = false;
      state.net.send({ type: "SCAN", r: tr, c: lc });
      setStatus("Ожидание ответа соперника...", "waiting");
      renderAll();
    }
  } else {
    if (idx in state.myShots) return;
    registerMyTurnDone();

    if (state.mode === "BOT") {
      applyMyShotResult(idx, state.botBoard[idx] || ".");
    } else {
      state.myTurn = false;
      state.net.send({ type: "SHOT", idx });
      setStatus("Ожидание ответа соперника...", "waiting");
      renderAll();
    }
  }
}

function applyMyScanResult(r, c, count) {
  const cells = scanCells(r, c);
  const label = `${fmt(r * 6 + c)}-${fmt((r + 1) * 6 + c + 1)}`;
  state.myScans.push({ label, count, cells });
  addLog(`[ВЫ] Скан ${label}: объектов — ${count}`, "log-info");
  endMyTurn();
}

function applyMyShotResult(idx, hit) {
  state.myShots[idx] = hit;
  state.revealedEnemy.delete(idx);

  if (hit === "B") {
    state.myBasesFound++;
    addLog(`[ВЫ] Выстрел ${fmt(idx)} — БАЗА уничтожена!`, "log-good");
    if (state.myBasesFound >= 2) { finishGame(true); return; }
    endMyTurn();
  } else if (hit === "L") {
    state.mySkip = true;
    addLog(`[ВЫ] Выстрел ${fmt(idx)} — ЛОВУШКА! Вы пропустите ход.`, "log-bad");
    const leakable = Object.keys(state.myBoard)
      .map(Number)
      .filter(i => !(i in state.enemyShots) && !state.revealedMy.has(i));
    if (leakable.length > 0) {
      state.phase = "LEAK";
      setStatus("Ловушка! Кликните на свою фигуру, чтобы раскрыть её сопернику.", "danger");
      renderAll();
    } else {
      if (state.mode === "PVP") state.net.send({ type: "LEAK", idx: null });
      endMyTurn();
    }
  } else if (hit === "F") {
    if (state.mode === "BOT") state.botScansLeft++;
    addLog(`[ВЫ] Выстрел ${fmt(idx)} — Фантом! Соперник получает +1 скан.`, "log-bad");
    endMyTurn();
  } else {
    addLog(`[ВЫ] Выстрел ${fmt(idx)} — мимо.`);
    endMyTurn();
  }
}

function endMyTurn() {
  state.myTurn = false;
  state.relocateFrom = null;
  renderAll();
  if (state.mode === "BOT") {
    setStatus("Ход ИИ...", "waiting");
    setTimeout(runBotTurn, 320);
  } else {
    setStatus("Ход соперника...", "waiting");
  }
}

function startMyTurn() {
  if (state.mySkip) {
    state.mySkip = false;
    addLog("Вы пропускаете ход из-за Ловушки!", "log-bad");
    if (state.mode === "PVP") state.net.send({ type: "SKIPPED" });
    endMyTurn();
    return;
  }
  state.myTurn = true;
  setStatus("Ваш ход: выстрел, скан 2×2 или манёвр.");
  renderAll();
}

function runBotTurn() {
  if (state.phase !== "PLAY") return;
  if (state.enemySkip) {
    state.enemySkip = false;
    addLog("[ИИ] Пропускает ход из-за вашей Ловушки!", "log-good");
    startMyTurn();
    return;
  }

  state.botTurnsCount++;
  if (state.botTurnsCount % SCAN_RECHARGE_TURNS === 0) state.botScansLeft++;

  // Проверяем, не пора ли боту увести Базу из-под сканов
  if (state.botRelocatesLeft > 0) {
    const move = state.botAI.chooseRelocation(state.botBoard, state.myShots, state.myScans, state.revealedEnemy);
    if (move) {
      state.botBoard[move.to] = state.botBoard[move.from];
      delete state.botBoard[move.from];
      state.revealedEnemy.delete(move.from);
      state.botRelocatesLeft--;
      addLog("[ИИ] Совершил манёвр (переместил одну фигуру на 1 клетку). Прошлые сканы могли устареть!", "log-bad");
      startMyTurn();
      return;
    }
  }

  const act = state.botAI.chooseAction(state.myBasesFound, state.myScans.length, state.botScansLeft);
  if (act.type === "SCAN") {
    state.botScansLeft--;
    const cells = scanCells(act.r, act.c);
    const count = cells.filter(i => i in state.myBoard).length;
    state.botAI.updateAfterScan(act.r, act.c, count);
    const label = `${fmt(act.r * 6 + act.c)}-${fmt((act.r + 1) * 6 + act.c + 1)}`;
    state.enemyScans.push({ label, count, cells });
    addLog(`[ИИ] Скан ${label} → ${count}`, "log-info");
    startMyTurn();
  } else {
    const idx = act.idx;
    const hit = state.myBoard[idx] || ".";
    state.enemyShots[idx] = hit;
    state.revealedMy.delete(idx);
    state.botAI.updateAfterShot(idx, hit);

    if (hit === "B") {
      state.enemyBasesFound++;
      addLog(`[ИИ] Выстрел ${fmt(idx)} — уничтожил вашу БАЗУ!`, "log-bad");
      if (state.enemyBasesFound >= 2) { finishGame(false); return; }
      startMyTurn();
    } else if (hit === "L") {
      state.enemySkip = true;
      addLog(`[ИИ] Выстрел ${fmt(idx)} — попал в вашу ЛОВУШКУ!`, "log-good");
      const leaked = state.botAI.chooseSmartLeak(state.botBoard, state.myShots, state.myScans, state.revealedEnemy);
      if (leaked !== null) {
        state.revealedEnemy.add(leaked);
        addLog(`Разведка: у ИИ есть объект на ${fmt(leaked)} («?»).`, "log-good");
      }
      startMyTurn();
    } else if (hit === "F") {
      state.myScansLeft++;
      addLog(`[ИИ] Выстрел ${fmt(idx)} — попал в ваш Фантом! Вы получаете +1 скан.`, "log-good");
      startMyTurn();
    } else {
      addLog(`[ИИ] Выстрел ${fmt(idx)} — мимо.`);
      startMyTurn();
    }
  }
}

function handleNetMessage(msg) {
  } else if (msg.type === "REMATCH") {
    if (state.phase !== "SETUP") {
      resetMatch(true);
      addLog("Соперник начал новую партию.", "log-info");
    }
  }
  else if (msg.type === "READY") { state.enemyReady = true; tryStartPvP(); }
  else if (msg.type === "SCAN") {
    const cells = scanCells(msg.r, msg.c);
    const count = cells.filter(i => i in state.myBoard).length;
    const label = `${fmt(msg.r * 6 + msg.c)}-${fmt((msg.r + 1) * 6 + msg.c + 1)}`;
    state.enemyScans.push({ label, count, cells });
    addLog(`[СОПЕРНИК] Скан ${label} → ${count}`, "log-info");
    state.net.send({ type: "SCAN_RESULT", r: msg.r, c: msg.c, count });
    startMyTurn();
  } else if (msg.type === "SCAN_RESULT") applyMyScanResult(msg.r, msg.c, msg.count);
  else if (msg.type === "SHOT") {
    const hit = state.myBoard[msg.idx] || ".";
    state.enemyShots[msg.idx] = hit;
    state.revealedMy.delete(msg.idx);
    state.net.send({ type: "SHOT_RESULT", idx: msg.idx, hit });
    if (hit === "B") {
      state.enemyBasesFound++;
      addLog(`[СОПЕРНИК] Выстрел ${fmt(msg.idx)} — уничтожил вашу БАЗУ!`, "log-bad");
      if (state.enemyBasesFound >= 2) { finishGame(false); return; }
      startMyTurn();
    } else if (hit === "L") {
      addLog(`[СОПЕРНИК] Выстрел ${fmt(msg.idx)} — попал в вашу ЛОВУШКУ! Ожидаем утечку...`, "log-good");
      renderAll();
    } else if (hit === "F") {
      state.myScansLeft++;
      addLog(`[СОПЕРНИК] Выстрел ${fmt(msg.idx)} — ваш Фантом! Вы получаете +1 скан.`, "log-good");
      startMyTurn();
    } else {
      addLog(`[СОПЕРНИК] Выстрел ${fmt(msg.idx)} — мимо.`);
      startMyTurn();
    }
  } else if (msg.type === "SHOT_RESULT") applyMyShotResult(msg.idx, msg.hit);
  else if (msg.type === "RELOCATE") {
    state.revealedEnemy.clear();
    addLog("[СОПЕРНИК] Совершил манёвр (сдвинул фигуру на 1 клетку). Прошлые сканы и «?» могли сместиться!", "log-bad");
    startMyTurn();
  } else if (msg.type === "LEAK") {
    if (msg.idx !== null) {
      state.revealedEnemy.add(msg.idx);
      addLog(`Разведка: у соперника есть объект на ${fmt(msg.idx)} («?»).`, "log-good");
    }
    startMyTurn();
  } else if (msg.type === "SKIPPED") {
    addLog("[СОПЕРНИК] Пропускает ход из-за Ловушки!", "log-good");
    startMyTurn();
  } else if (msg.type === "REMATCH") {
    if (state.phase !== "SETUP") {
      resetMatch(true);
      addLog("Соперник начал новую партию.", "log-info");
    }
  }

function tryStartPvP() {
  if (!state.myReady || !state.enemyReady) {
    if (state.myReady) setStatus("Вы готовы. Ожидаем расстановку соперника...", "waiting");
    return;
  }
  state.phase = "PLAY";
  $("setup-controls").classList.add("hidden");
  $("battle-controls").classList.remove("hidden");
  const iGoFirst = (state.matchIndex % 2 === 0) ? state.net.isHost : !state.net.isHost;
  state.matchIndex++;
  if (iGoFirst) startMyTurn();
  else { state.myTurn = false; setStatus("Игра началась! Ход соперника.", "waiting"); renderAll(); }

function finishGame(won) {
  state.phase = "OVER";
  state.myTurn = false;
  setStatus(won ? "ПОБЕДА! Обе базы соперника уничтожены." : "ПОРАЖЕНИЕ! Обе ваши базы уничтожены.");
  addLog(won ? "=== ПОБЕДА ===" : "=== ПОРАЖЕНИЕ ===", won ? "log-good" : "log-bad");
  renderAll();

  const box = $("modal-box");
  box.className = `modal-box ${won ? "win" : "lose"}`;
  $("modal-title").textContent = won ? "ПОБЕДА" : "ПОРАЖЕНИЕ";
  $("modal-desc").textContent = won
    ? "Вы успешно вычислили и уничтожили обе базы соперника."
    : "Соперник первым обнаружил обе ваши базы.";
  $("modal-stats").innerHTML = `
    <span>Ваших ходов: <strong>${state.turnsCount}</strong></span>
    <span>Сканов: <strong>${state.myScans.length}</strong></span>
    <span>Баз найдено: <strong>${state.myBasesFound}/2</strong></span>
  `;
  $("result-modal").classList.remove("hidden");
}

function setActionMode(mode) {
  state.actionMode = mode;
  state.relocateFrom = null;
  $("btn-act-shot").classList.toggle("active", mode === "SHOT");
  $("btn-act-scan").classList.toggle("active", mode === "SCAN");
  $("btn-act-relocate").classList.toggle("active", mode === "RELOCATE");
  if (mode !== "SCAN") clearPreviewHighlight();
  if (state.phase === "PLAY" && state.myTurn) {
    if (mode === "RELOCATE") setStatus("Манёвр: выберите свою нетронутую фигуру, затем соседнюю клетку.");
    else setStatus("Ваш ход: выстрел, скан 2×2 или манёвр.");
    renderAll();
  }
}

document.querySelectorAll(".btn-piece").forEach(btn => {
  btn.addEventListener("click", () => { state.selectedPiece = btn.dataset.piece; updateSetupButtons(); });
});
$("btn-auto-place").addEventListener("click", () => { state.myBoard = generateBotBoard(1); updateSetupButtons(); renderAll(); });
$("btn-clear-place").addEventListener("click", () => { state.myBoard = {}; state.selectedPiece = "B"; updateSetupButtons(); renderAll(); });

$("btn-start-game").addEventListener("click", () => {
  if (state.mode === "BOT") {
    const diff = Number($("bot-difficulty").value);
    state.botBoard = generateBotBoard(diff);
    state.botAI = new BayesianBot(diff);
    state.phase = "PLAY";
    $("setup-controls").classList.add("hidden");
    $("battle-controls").classList.remove("hidden");
    startMyTurn();
  } else {
    state.myReady = true;
    state.phase = "WAIT_READY";
    $("setup-controls").classList.add("hidden");
    state.net.send({ type: "READY" });
    tryStartPvP();
  }
});

$("btn-act-shot").addEventListener("click", () => setActionMode("SHOT"));
$("btn-act-scan").addEventListener("click", () => { if (state.myScansLeft > 0) setActionMode("SCAN"); });
$("btn-act-relocate").addEventListener("click", () => { if (state.myRelocatesLeft > 0) setActionMode("RELOCATE"); });

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && state.phase === "PLAY" && state.myTurn) {
    e.preventDefault();
    if (state.actionMode === "SCAN") setActionMode("SHOT");
    else if (state.myScansLeft > 0) setActionMode("SCAN");
  }
});

const startRematch = () => {
  if (state.mode === "PVP" && state.net && state.phase !== "SETUP") {
    state.net.send({ type: "REMATCH" });
  }
  resetMatch(state.mode === "PVP");
};
$("btn-new-game").addEventListener("click", startRematch);
$("btn-modal-rematch").addEventListener("click", startRematch);
$("btn-modal-close").addEventListener("click", () => $("result-modal").classList.add("hidden"));

function enterPvpRoom(rawId) {
  const roomId = (rawId || "").trim() || ("da-" + Math.random().toString(36).slice(2, 7));
  state.mode = "PVP";
  $("btn-mode-pvp").classList.add("active");
  $("btn-mode-bot").classList.remove("active");
  $("pvp-panel").classList.remove("hidden");
  $("bot-difficulty").classList.add("hidden");
  $("pvp-room-input").value = roomId;
  history.replaceState(null, "", `?room=${encodeURIComponent(roomId)}`);
  resetMatch(false);
  state.net = new PeerSession(updatePvpStatus, handleNetMessage);
  state.net.joinRoom(roomId);
}

$("btn-mode-bot").addEventListener("click", () => {
  state.mode = "BOT";
  $("btn-mode-bot").classList.add("active");
  $("btn-mode-pvp").classList.remove("active");
  $("pvp-panel").classList.add("hidden");
  $("bot-difficulty").classList.remove("hidden");
  history.replaceState(null, "", location.pathname);
  resetMatch(false);
});

$("btn-mode-pvp").addEventListener("click", () => enterPvpRoom($("pvp-room-input").value));
$("btn-join-room").addEventListener("click", () => enterPvpRoom($("pvp-room-input").value));
$("pvp-room-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") enterPvpRoom($("pvp-room-input").value);
});

$("btn-copy-link").addEventListener("click", () => {
  navigator.clipboard.writeText($("pvp-link").value);
  $("btn-copy-link").textContent = "Скопировано!";
  setTimeout(() => ($("btn-copy-link").textContent = "Копировать"), 1500);
});

function updatePvpStatus(text, link) {
  $("pvp-status").textContent = text;
  if (link) {
    $("pvp-link").value = link;
    $("pvp-link-box").classList.remove("hidden");
  } else {
    $("pvp-link-box").classList.add("hidden");
  }
}

const params = new URLSearchParams(location.search);
if (params.has("room")) {
  enterPvpRoom(params.get("room"));
} else {
  resetMatch(false);
}
