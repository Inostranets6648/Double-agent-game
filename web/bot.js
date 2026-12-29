const DIFFICULTY_PROFILES = {
  1: { baitProb: 0.15, entW0: 0.18, entW1: 0.14, trapPen0: 0.40, trapPen1: 0.25, shotThresh: 0.30, noise: 0.14, bluffLeak: false },
  2: { baitProb: 0.50, entW0: 0.28, entW1: 0.20, trapPen0: 0.80, trapPen1: 0.45, shotThresh: 0.42, noise: 0.04, bluffLeak: false },
  3: { baitProb: 0.50, entW0: 0.26, entW1: 0.16, trapPen0: 0.88, trapPen1: 0.45, shotThresh: 0.46, noise: 0.00, bluffLeak: true  },
};

function popcount18(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

// Ортогональные соседи для каждой клетки 0..35
const NEIGHBORS = Array.from({ length: 36 }, (_, idx) => {
  const r = Math.floor(idx / 6), c = idx % 6, res = [];
  if (r > 0) res.push(idx - 6);
  if (r < 5) res.push(idx + 6);
  if (c > 0) res.push(idx - 1);
  if (c < 5) res.push(idx + 1);
  return res;
});

const ALL_4_LO = new Int32Array(58905);
const ALL_4_HI = new Int32Array(58905);
(() => {
  let k = 0;
  for (let a = 0; a < 33; a++) {
    const aLo = a < 18 ? (1 << a) : 0, aHi = a >= 18 ? (1 << (a - 18)) : 0;
    for (let b = a + 1; b < 34; b++) {
      const abLo = aLo | (b < 18 ? (1 << b) : 0), abHi = aHi | (b >= 18 ? (1 << (b - 18)) : 0);
      for (let c = b + 1; c < 35; c++) {
        const abcLo = abLo | (c < 18 ? (1 << c) : 0), abcHi = abHi | (c >= 18 ? (1 << (c - 18)) : 0);
        for (let d = c + 1; d < 36; d++) {
          ALL_4_LO[k] = abcLo | (d < 18 ? (1 << d) : 0);
          ALL_4_HI[k] = abcHi | (d >= 18 ? (1 << (d - 18)) : 0);
          k++;
        }
      }
    }
  }
})();

const ALL_SCAN_MASKS = [];
for (let r = 0; r < 5; r++) {
  for (let c = 0; c < 5; c++) {
    const idxs = [r * 6 + c, r * 6 + c + 1, (r + 1) * 6 + c, (r + 1) * 6 + c + 1];
    let lo = 0, hi = 0;
    for (const i of idxs) {
      if (i < 18) lo |= (1 << i);
      else hi |= (1 << (i - 18));
    }
    ALL_SCAN_MASKS.push({ r, c, lo, hi });
  }
}

function generateBotBoard(difficulty = 3) {
  const cfg = DIFFICULTY_PROFILES[difficulty];
  const all = Array.from({ length: 36 }, (_, i) => i);
  const pick = (arr, n) => {
    const copy = arr.slice(), res = [];
    for (let i = 0; i < n; i++) res.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
    return res;
  };

  if (Math.random() < cfg.baitProb) {
    for (let t = 0; t < 300; t++) {
      const tr = Math.floor(Math.random() * 5), lc = Math.floor(Math.random() * 5);
      const zone = [tr * 6 + lc, tr * 6 + lc + 1, (tr + 1) * 6 + lc, (tr + 1) * 6 + lc + 1];
      const [trap, phantom] = pick(zone, 2);
      const rem = all.filter(i => !zone.includes(i));
      const [b1, b2] = pick(rem, 2);
      const dist = Math.abs(Math.floor(b1 / 6) - Math.floor(b2 / 6)) + Math.abs((b1 % 6) - (b2 % 6));
      if (dist >= 4) return { [b1]: "B", [b2]: "B", [trap]: "L", [phantom]: "F" };
    }
  }
  const [b1, b2, trap, phantom] = pick(all, 4);
  return { [b1]: "B", [b2]: "B", [trap]: "L", [phantom]: "F" };
}

class BayesianBot {
  constructor(difficulty = 3) {
    this.difficulty = difficulty;
    this.cfg = DIFFICULTY_PROFILES[difficulty];
    this.expanded = false;
    this.lo = ALL_4_LO.slice();
    this.hi = ALL_4_HI.slice();
    this.count = 58905;
    this.hyps = [];
    this.shotHistory = new Set();
    this.revealed = new Set();
    this.basesFound = 0;
    this.isFirstMove = true;
  }

  _expandIfNeeded(reqIdx) {
    if (this.expanded) return;
    this.expanded = true;
    const reqLo = reqIdx < 18 ? (1 << reqIdx) : 0;
    const reqHi = reqIdx >= 18 ? (1 << (reqIdx - 18)) : 0;
    const hyps = [];

    for (let i = 0; i < this.count; i++) {
      const lo = this.lo[i], hi = this.hi[i];
      if (!((lo & reqLo) || (hi & reqHi))) continue;
      const cells = [];
      let x = lo;
      while (x) { const lsb = x & -x; cells.push(31 - Math.clz32(lsb)); x ^= lsb; }
      x = hi;
      while (x) { const lsb = x & -x; cells.push(18 + 31 - Math.clz32(lsb)); x ^= lsb; }

      for (let p = 0; p < 4; p++) {
        for (let q = p + 1; q < 4; q++) {
          const b1 = cells[p], b2 = cells[q];
          const rem = cells.filter((_, idx) => idx !== p && idx !== q);
          hyps.push({ lo, hi, b1, b2, trap: rem[0], phantom: rem[1] });
          hyps.push({ lo, hi, b1, b2, trap: rem[1], phantom: rem[0] });
        }
      }
    }
    this.hyps = hyps;
    this.lo = null;
    this.hi = null;
    this.count = hyps.length;
  }

  // Точный байесовский пересчет гипотез после того, как игрок сдвинул одну фигуру на 1 клетку
  applyOpponentRelocate() {
    this.isFirstMove = false;
    this.revealed.clear();

    if (!this.expanded) {
      if (this.count === 58905) return;
      const seen = new Set();
      const cells = [0, 0, 0, 0];

      for (let i = 0; i < this.count; i++) {
        const lo = this.lo[i], hi = this.hi[i];
        let k = 0, x = lo;
        while (x) { const lsb = x & -x; cells[k++] = 31 - Math.clz32(lsb); x ^= lsb; }
        x = hi;
        while (x) { const lsb = x & -x; cells[k++] = 18 + 31 - Math.clz32(lsb); x ^= lsb; }

        for (let j = 0; j < 4; j++) {
          const c = cells[j];
          if (this.shotHistory.has(c)) continue;
          const baseLo = c < 18 ? (lo ^ (1 << c)) : lo;
          const baseHi = c >= 18 ? (hi ^ (1 << (c - 18))) : hi;

          for (const nb of NEIGHBORS[c]) {
            if (this.shotHistory.has(nb)) continue;
            if (nb < 18 ? (baseLo & (1 << nb)) : (baseHi & (1 << (nb - 18)))) continue;
            const nLo = nb < 18 ? (baseLo | (1 << nb)) : baseLo;
            const nHi = nb >= 18 ? (baseHi | (1 << (nb - 18))) : baseHi;
            seen.add(nHi * 262144 + nLo);
          }
        }
      }

      if (seen.size > 0) {
        this.lo = new Int32Array(seen.size);
        this.hi = new Int32Array(seen.size);
        let idx = 0;
        for (const key of seen) {
          this.lo[idx] = key & 0x3FFFF;
          this.hi[idx] = Math.floor(key / 262144);
          idx++;
        }
        this.count = seen.size;
      }
    } else {
      const seen = new Set();
      const nextHyps = [];

      const tryMove = (h, field, oldPos) => {
        if (this.shotHistory.has(oldPos)) return;
        const baseLo = oldPos < 18 ? (h.lo ^ (1 << oldPos)) : h.lo;
        const baseHi = oldPos >= 18 ? (h.hi ^ (1 << (oldPos - 18))) : h.hi;

        for (const nb of NEIGHBORS[oldPos]) {
          if (this.shotHistory.has(nb)) continue;
          if (nb < 18 ? (baseLo & (1 << nb)) : (baseHi & (1 << (nb - 18)))) continue;

          const b1 = field === 0 ? nb : h.b1;
          const b2 = field === 1 ? nb : h.b2;
          const trap = field === 2 ? nb : h.trap;
          const phantom = field === 3 ? nb : h.phantom;

          const a = b1 < b2 ? b1 : b2, b = b1 < b2 ? b2 : b1;
          const key = ((a * 36 + b) * 36 + trap) * 36 + phantom;
          if (seen.has(key)) continue;
          seen.add(key);

          const nLo = nb < 18 ? (baseLo | (1 << nb)) : baseLo;
          const nHi = nb >= 18 ? (baseHi | (1 << (nb - 18))) : baseHi;
          nextHyps.push({ lo: nLo, hi: nHi, b1: a, b2: b, trap, phantom });
        }
      };

      for (let i = 0; i < this.hyps.length; i++) {
        const h = this.hyps[i];
        tryMove(h, 0, h.b1);
        tryMove(h, 1, h.b2);
        tryMove(h, 2, h.trap);
        tryMove(h, 3, h.phantom);
      }

      if (nextHyps.length > 0) {
        this.hyps = nextHyps;
        this.count = nextHyps.length;
      }
    }
  }

  // Решение бота: стоит ли сейчас потратить свой единственный манёвр
  chooseRelocation(botBoard, playerShots, playerScans, revealedEnemy) {
    if (this.difficulty === 1 && Math.random() > 0.25) return null;

    const hotCells = new Set();
    for (const s of playerScans) {
      if (s.count > 0) s.cells.forEach(c => hotCells.add(c));
    }

    // Ищем нетронутую Базу, которая оказалась в зоне скана или раскрыта утечкой
    const endangeredBases = Object.keys(botBoard)
      .map(Number)
      .filter(c => botBoard[c] === "B" && !(c in playerShots) && (revealedEnemy.has(c) || hotCells.has(c)));

    if (!endangeredBases.length) return null;

    for (const from of endangeredBases) {
      const validTargets = NEIGHBORS[from].filter(nb => !(nb in botBoard) && !(nb in playerShots));
      if (!validTargets.length) continue;

      // Приоритет — уйти из всех «горячих» сканов
      const coldTargets = validTargets.filter(nb => !hotCells.has(nb));
      const pool = coldTargets.length ? coldTargets : validTargets;
      if (coldTargets.length || revealedEnemy.has(from)) {
        return { from, to: pool[Math.floor(Math.random() * pool.length)] };
      }
    }
    return null;
  }

  updateAfterScan(r, c, cnt) {
    this.isFirstMove = false;
    const sm = ALL_SCAN_MASKS[r * 5 + c];
    if (!this.expanded) {
      let k = 0;
      for (let i = 0; i < this.count; i++) {
        if (popcount18(this.lo[i] & sm.lo) + popcount18(this.hi[i] & sm.hi) === cnt) {
          this.lo[k] = this.lo[i];
          this.hi[k] = this.hi[i];
          k++;
        }
      }
      this.count = k;
    } else {
      this.hyps = this.hyps.filter(
        h => popcount18(h.lo & sm.lo) + popcount18(h.hi & sm.hi) === cnt
      );
      this.count = this.hyps.length;
    }
  }

  updateAfterShot(idx, result) {
    this.isFirstMove = false;
    this.shotHistory.add(idx);
    const bitLo = idx < 18 ? (1 << idx) : 0;
    const bitHi = idx >= 18 ? (1 << (idx - 18)) : 0;

    if (result === ".") {
      if (!this.expanded) {
        let k = 0;
        for (let i = 0; i < this.count; i++) {
          if (!((this.lo[i] & bitLo) || (this.hi[i] & bitHi))) {
            this.lo[k] = this.lo[i];
            this.hi[k] = this.hi[i];
            k++;
          }
        }
        this.count = k;
      } else {
        this.hyps = this.hyps.filter(h => !((h.lo & bitLo) || (h.hi & bitHi)));
        this.count = this.hyps.length;
      }
      return;
    }

    this._expandIfNeeded(idx);
    if (result === "B") {
      this.basesFound++;
      this.hyps = this.hyps.filter(h => h.b1 === idx || h.b2 === idx);
    } else if (result === "L") {
      this.hyps = this.hyps.filter(h => h.trap === idx);
    } else if (result === "F") {
      this.hyps = this.hyps.filter(h => h.phantom === idx);
    }
    this.count = this.hyps.length;
  }

  updateFromTrapReveal(idx) {
    this.isFirstMove = false;
    this.revealed.add(idx);
    const bitLo = idx < 18 ? (1 << idx) : 0;
    const bitHi = idx >= 18 ? (1 << (idx - 18)) : 0;
    if (!this.expanded) {
      let k = 0;
      for (let i = 0; i < this.count; i++) {
        if ((this.lo[i] & bitLo) || (this.hi[i] & bitHi)) {
          this.lo[k] = this.lo[i];
          this.hi[k] = this.hi[i];
          k++;
        }
      }
      this.count = k;
    } else {
      this.hyps = this.hyps.filter(h => (h.lo & bitLo) || (h.hi & bitHi));
      this.count = this.hyps.length;
    }
  }

  chooseSmartLeak(botBoard, playerShots, playerScans, alreadyRevealed) {
    const candidates = Object.keys(botBoard)
      .map(Number)
      .filter(i => !(i in playerShots) && !alreadyRevealed.has(i));
    if (!candidates.length) return null;
    if (this.difficulty === 1) return candidates[Math.floor(Math.random() * candidates.length)];

    const scanned = new Set();
    for (const s of playerScans) if (s.count > 0) s.cells.forEach(c => scanned.add(c));
    const partial = candidates.filter(c => scanned.has(c));
    if (partial.length) return partial[Math.floor(Math.random() * partial.length)];

    if (this.cfg.bluffLeak) {
      const weights = candidates.map(c => botBoard[c] === "F" ? 0.55 : (botBoard[c] === "L" ? 0.35 : 0.10));
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      for (let i = 0; i < candidates.length; i++) { r -= weights[i]; if (r <= 0) return candidates[i]; }
    }
    const nonBases = candidates.filter(c => botBoard[c] !== "B");
    const pool = nonBases.length ? nonBases : candidates;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  chooseAction(playerBasesFound = 0, playerScansCount = 0, botScansLeft = 5) {
    if (botScansLeft > 0 && this.isFirstMove && this.shotHistory.size === 0 && this.revealed.size === 0) {
      this.isFirstMove = false;
      const sm = ALL_SCAN_MASKS[Math.floor(Math.random() * 25)];
      return { type: "SCAN", r: sm.r, c: sm.c };
    }

    const total = this.count;
    if (total === 0) {
      const unshot = Array.from({ length: 36 }, (_, i) => i).filter(i => !this.shotHistory.has(i));
      return { type: "SHOT", idx: unshot[Math.floor(Math.random() * unshot.length)] };
    }

    const pB = new Float64Array(36), pT = new Float64Array(36), pF = new Float64Array(36);
    if (!this.expanded) {
      const occ = new Int32Array(36);
      for (let i = 0; i < total; i++) {
        let x = this.lo[i];
        while (x) { const lsb = x & -x; occ[31 - Math.clz32(lsb)]++; x ^= lsb; }
        x = this.hi[i];
        while (x) { const lsb = x & -x; occ[18 + 31 - Math.clz32(lsb)]++; x ^= lsb; }
      }
      for (let c = 0; c < 36; c++) {
        if (!this.shotHistory.has(c) && occ[c] > 0) {
          const p = occ[c] / total;
          pB[c] = p * 0.5; pT[c] = p * 0.25; pF[c] = p * 0.25;
        }
      }
    } else {
      for (const h of this.hyps) {
        pB[h.b1]++; pB[h.b2]++; pT[h.trap]++; pF[h.phantom]++;
      }
      for (let c = 0; c < 36; c++) {
        if (this.shotHistory.has(c)) { pB[c] = pT[c] = pF[c] = 0; }
        else { pB[c] /= total; pT[c] /= total; pF[c] /= total; }
      }
    }

    const noise = this.cfg.noise;
    let bestScan = null, bestEntropy = -1;

    if (botScansLeft > 0) {
      for (const sm of ALL_SCAN_MASKS) {
        const dist = [0, 0, 0, 0, 0];
        if (!this.expanded) {
          for (let i = 0; i < total; i++) {
            dist[popcount18(this.lo[i] & sm.lo) + popcount18(this.hi[i] & sm.hi)]++;
          }
        } else {
          for (let i = 0; i < total; i++) {
            const h = this.hyps[i];
            dist[popcount18(h.lo & sm.lo) + popcount18(h.hi & sm.hi)]++;
          }
        }
        let ent = 0;
        for (let k = 0; k < 5; k++) {
          if (dist[k] > 0) { const p = dist[k] / total; ent -= p * Math.log2(p); }
        }
        const noisy = ent + (noise ? (Math.random() * 2 - 1) * noise : 0);
        if (noisy > bestEntropy) { bestEntropy = ent; bestScan = sm; }
      }
    }

    let trapPen = this.basesFound === 1 ? this.cfg.trapPen1 : this.cfg.trapPen0;
    if (playerBasesFound === 1 && this.basesFound === 0) trapPen *= 0.50;
    else if (playerBasesFound === 1 && this.basesFound === 1) trapPen *= 0.65;

    let entW = this.basesFound === 0 ? this.cfg.entW0 : this.cfg.entW1;
    if (playerBasesFound === 1) entW *= 0.55;
    if (botScansLeft === 1) entW *= 0.78; // Экономит последний скан

    let bestShot = -1, bestUtil = -999, bestPB = 0, bestPT = 0;
    // Без бонусного хода за 1-ю Базу ее ценность ниже, а 2-я все еще сразу приносит победу
    const baseVal = this.basesFound === 1 ? 1.65 : 1.05;

    for (let c = 0; c < 36; c++) {
      if (pB[c] <= 0) continue;
      const pE = Math.max(0, 1 - pB[c] - pT[c] - pF[c]);
      let sEnt = 0;
      for (const p of [pB[c], pT[c], pF[c], pE]) if (p > 0) sEnt -= p * Math.log2(p);
      // Легкий штраф за попадание в Фантом (даст сопернику +1 скан)
      let util = pB[c] * baseVal - trapPen * pT[c] - 0.12 * pF[c] + sEnt * entW * 0.65;
      if (noise) util += (Math.random() * 2 - 1) * noise;
      if (util > bestUtil) { bestUtil = util; bestShot = c; bestPB = pB[c]; bestPT = pT[c]; }
    }

    // Если сканов нет — стреляем
    if (botScansLeft <= 0 || !bestScan) {
      return { type: "SHOT", idx: bestShot };
    }

    if (this.difficulty >= 2 && bestPT >= bestPB * 0.85 && bestPT >= 0.30 && bestEntropy >= 0.85 && playerBasesFound === 0) {
      return { type: "SCAN", r: bestScan.r, c: bestScan.c };
    }
    const thresh = this.cfg.shotThresh;
    if (bestPB >= thresh || (bestPB >= thresh - 0.14 && bestPT <= 0.08)) return { type: "SHOT", idx: bestShot };
    if (bestEntropy <= 0.05 && bestShot !== -1) return { type: "SHOT", idx: bestShot };
    if (bestEntropy * entW > bestUtil) return { type: "SCAN", r: bestScan.r, c: bestScan.c };
    return { type: "SHOT", idx: bestShot };
  }
}