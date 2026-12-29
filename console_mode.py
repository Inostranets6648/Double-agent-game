import itertools
import math
import os
import random

os.system("")

ROWS = "123456"
COLS = "АБВГДЕ"

EMPTY = "."
BASE = "Б"
TRAP = "Л"
PHANTOM = "Ф"

C_RESET = "\033[0m"
C_GREEN = "\033[92m"
C_RED = "\033[91m"
C_YELLOW = "\033[93m"
C_CYAN = "\033[96m"
C_GRAY = "\033[90m"
C_MAGENTA = "\033[95m"

DIFFICULTY_PROFILES = {
    1: {
        "name": "Новичок (Азартный)",
        "bait_prob": 0.15,
        "entropy_w0": 0.18,
        "entropy_w1": 0.14,
        "trap_pen0": 0.40,
        "trap_pen1": 0.25,
        "shot_thresh": 0.30,
        "noise": 0.14,       # Заметный шум в оценке — бот иногда ошибается и палит наугад
        "bluff_leak": False,
    },
    2: {
        "name": "Аналитик (Сбалансированный)",
        "bait_prob": 0.50,
        "entropy_w0": 0.30,
        "entropy_w1": 0.24,
        "trap_pen0": 0.80,
        "trap_pen1": 0.45,
        "shot_thresh": 0.42,
        "noise": 0.04,       # Легкая вариативность
        "bluff_leak": False,
    },
    3: {
        "name": "Гроссмейстер (Оптимальный)",
        "bait_prob": 0.5,
        "entropy_w0": 0.28,
        "entropy_w1": 0.18,
        "trap_pen0": 0.65,
        "trap_pen1": 0.35,
        "shot_thresh": 0.44,
        "noise": 0.0,        # Чистый математический оптимум без ошибок
        "bluff_leak": True,
    },
}


def parse_coord(coord_str: str) -> tuple[int, int] | None:
    s = coord_str.strip().upper()
    if len(s) != 2:
        return None
    col_ch, row_ch = s[0], s[1]
    if col_ch not in COLS or row_ch not in ROWS:
        return None
    return (ROWS.index(row_ch), COLS.index(col_ch))


def format_coord(r: int, c: int) -> str:
    return f"{COLS[c]}{ROWS[r]}"


def get_scan_cells(top_r: int, left_c: int) -> set[tuple[int, int]]:
    return {
        (top_r, left_c),
        (top_r, left_c + 1),
        (top_r + 1, left_c),
        (top_r + 1, left_c + 1),
    }


def generate_bot_board(difficulty: int = 3) -> dict[tuple[int, int], str]:
    all_cells = [(r, c) for r in range(6) for c in range(6)]
    bait_prob = DIFFICULTY_PROFILES[difficulty]["bait_prob"]

    if random.random() < bait_prob:
        for _ in range(500):
            top_r, left_c = random.randint(0, 4), random.randint(0, 4)
            bait_zone = list(get_scan_cells(top_r, left_c))
            trap, phantom = random.sample(bait_zone, 2)

            remaining = [cell for cell in all_cells if cell not in bait_zone]
            b1, b2 = random.sample(remaining, 2)
            if abs(b1[0] - b2[0]) + abs(b1[1] - b2[1]) >= 4:
                return {b1: BASE, b2: BASE, trap: TRAP, phantom: PHANTOM}

    b1, b2, trap, phantom = random.sample(all_cells, 4)
    return {b1: BASE, b2: BASE, trap: TRAP, phantom: PHANTOM}


CELL_BITS = [1 << i for i in range(36)]
BIT_TO_CELL = {1 << (r * 6 + c): (r, c) for r in range(6) for c in range(6)}

def cell_to_bit(cell: tuple[int, int]) -> int:
    return 1 << (cell[0] * 6 + cell[1])

def get_scan_mask(top_r: int, left_c: int) -> int:
    return (
        (1 << (top_r * 6 + left_c))
        | (1 << (top_r * 6 + left_c + 1))
        | (1 << ((top_r + 1) * 6 + left_c))
        | (1 << ((top_r + 1) * 6 + left_c + 1))
    )

# Предрасчитанные 58 905 масок (генерируются один раз при старте скрипта за ~0.05с)
ALL_4_MASKS = [
    a | b | c | d
    for a, b, c, d in itertools.combinations(CELL_BITS, 4)
]

ALL_SCAN_MASKS = [
    ((r, c), get_scan_mask(r, c)) for r in range(5) for c in range(5)
]


class BayesianBot:
    def __init__(self, difficulty: int = 3):
        self.difficulty = difficulty
        self.cfg = DIFFICULTY_PROFILES[difficulty]

        self.expanded = False
        self.masks: list[int] = list(ALL_4_MASKS)
        # После раскрытия: (all_mask, base_mask, trap_bit, phantom_bit)
        self.hypotheses: list[tuple[int, int, int, int]] = []

        self.shot_history: set[tuple[int, int]] = set()
        self.revealed_by_trap: set[tuple[int, int]] = set()
        self.bases_found = 0
        self.is_first_move = True

    @property
    def hypotheses_count(self) -> int:
        return len(self.hypotheses) if self.expanded else len(self.masks) * 12

    def _expand_if_needed(self, required_bit: int):
        if self.expanded:
            return
        self.expanded = True
        hyps = []
        for m in self.masks:
            if not (m & required_bit):
                continue
            # Извлекаем 4 установленных бита
            bits = []
            x = m
            while x:
                lsb = x & -x
                bits.append(lsb)
                x ^= lsb
            for b1, b2 in itertools.combinations(bits, 2):
                b_mask = b1 | b2
                rem = [b for b in bits if b != b1 and b != b2]
                hyps.append((m, b_mask, rem[0], rem[1]))
                hyps.append((m, b_mask, rem[1], rem[0]))
        self.hypotheses = hyps
        self.masks = []

    def update_after_scan(self, top_r: int, left_c: int, count: int):
        self.is_first_move = False
        zm = get_scan_mask(top_r, left_c)
        if not self.expanded:
            self.masks = [m for m in self.masks if (m & zm).bit_count() == count]
        else:
            self.hypotheses = [
                h for h in self.hypotheses if (h[0] & zm).bit_count() == count
            ]

    def update_after_shot(self, cell: tuple[int, int], result: str):
        self.is_first_move = False
        self.shot_history.add(cell)
        bit = cell_to_bit(cell)

        if result == EMPTY:
            if not self.expanded:
                self.masks = [m for m in self.masks if not (m & bit)]
            else:
                self.hypotheses = [h for h in self.hypotheses if not (h[0] & bit)]
            return

        self._expand_if_needed(bit)
        if result == BASE:
            self.bases_found += 1
            self.hypotheses = [h for h in self.hypotheses if h[1] & bit]
        elif result == TRAP:
            self.hypotheses = [h for h in self.hypotheses if h[2] == bit]
        elif result == PHANTOM:
            self.hypotheses = [h for h in self.hypotheses if h[3] == bit]

    def update_from_trap_reveal(self, cell: tuple[int, int]):
        self.is_first_move = False
        self.revealed_by_trap.add(cell)
        bit = cell_to_bit(cell)
        if not self.expanded:
            self.masks = [m for m in self.masks if m & bit]
        else:
            self.hypotheses = [h for h in self.hypotheses if h[0] & bit]

    def choose_smart_leak(
        self,
        bot_board: dict[tuple[int, int], str],
        player_shots: dict[tuple[int, int], str],
        player_scans: list[tuple[str, int, set[tuple[int, int]]]],
        already_revealed: set[tuple[int, int]],
    ) -> tuple[int, int] | None:
        candidates = [
            c for c in bot_board
            if c not in player_shots and c not in already_revealed
        ]
        if not candidates:
            return None

        # На 1 уровне бот не заморачивается и выдает случайную фигуру
        if self.difficulty == 1:
            return random.choice(candidates)

        scanned_cells = set()
        for _, cnt, zone in player_scans:
            if cnt > 0:
                scanned_cells.update(zone)
        partially_known = [c for c in candidates if c in scanned_cells]
        if partially_known:
            return random.choice(partially_known)

        # На 3 уровне бот блефует весами; на 2 уровне просто бережет Базы
        if self.cfg["bluff_leak"]:
            weights = []
            for c in candidates:
                obj = bot_board[c]
                weights.append(0.55 if obj == PHANTOM else (0.35 if obj == TRAP else 0.10))
            return random.choices(candidates, weights=weights, k=1)[0]

        non_bases = [c for c in candidates if bot_board[c] != BASE]
        return random.choice(non_bases) if non_bases else random.choice(candidates)

    def _compute_trap_penalty(self, player_bases_found: int, player_scans_count: int) -> float:
        base_penalty = self.cfg["trap_pen1"] if self.bases_found == 1 else self.cfg["trap_pen0"]

        if player_bases_found == 1 and self.bases_found == 0:
            base_penalty *= 0.45
        elif player_bases_found == 1 and self.bases_found == 1:
            base_penalty *= 0.60

        if player_scans_count >= 6 and self.bases_found == 0:
            base_penalty *= 0.70

        return base_penalty

    def choose_action(
        self, player_bases_found: int = 0, player_scans_count: int = 0
    ) -> tuple[str, tuple[int, int]]:
        # На самом первом ходу все 25 сканов симметричны — считаем за O(1)
        if self.is_first_move and not self.shot_history and not self.revealed_by_trap:
            self.is_first_move = False
            return ("SCAN", random.choice([(r, c) for r in range(5) for c in range(5)]))

        total = len(self.hypotheses) if self.expanded else len(self.masks)
        if total == 0:
            unshot = [
                (r, c) for r in range(6) for c in range(6) if (r, c) not in self.shot_history
            ]
            return ("SHOT", random.choice(unshot))

        # 1. Подсчет вероятностей по клеткам через битовые операции
        cell_probs: dict[tuple[int, int], tuple[float, float, float]] = {}
        if not self.expanded:
            occ_counts: dict[int, int] = {}
            for m in self.masks:
                x = m
                while x:
                    lsb = x & -x
                    occ_counts[lsb] = occ_counts.get(lsb, 0) + 1
                    x ^= lsb
            for bit, cnt in occ_counts.items():
                cell = BIT_TO_CELL[bit]
                if cell not in self.shot_history:
                    p_occ = cnt / total
                    cell_probs[cell] = (p_occ * 0.5, p_occ * 0.25, p_occ * 0.25)
        else:
            b_counts: dict[int, int] = {}
            t_counts: dict[int, int] = {}
            p_counts: dict[int, int] = {}
            for _, b_mask, t_bit, p_bit in self.hypotheses:
                x = b_mask
                while x:
                    lsb = x & -x
                    b_counts[lsb] = b_counts.get(lsb, 0) + 1
                    x ^= lsb
                t_counts[t_bit] = t_counts.get(t_bit, 0) + 1
                p_counts[p_bit] = p_counts.get(p_bit, 0) + 1
            for bit, cnt in b_counts.items():
                cell = BIT_TO_CELL[bit]
                if cell not in self.shot_history:
                    cell_probs[cell] = (
                        cnt / total,
                        t_counts.get(bit, 0) / total,
                        p_counts.get(bit, 0) / total,
                    )

        # 2. Быстрый расчет энтропии сканов через bit_count()
        noise = self.cfg["noise"]
        best_scan = None
        best_entropy = -1.0
        masks_iter = self.masks if not self.expanded else [h[0] for h in self.hypotheses]

        for coord, zm in ALL_SCAN_MASKS:
            dist = [0, 0, 0, 0, 0]
            for m in masks_iter:
                dist[(m & zm).bit_count()] += 1

            entropy = 0.0
            for c_bin in dist:
                if c_bin > 0:
                    p = c_bin / total
                    entropy -= p * math.log2(p)

            noisy_entropy = entropy + (random.uniform(-noise, noise) if noise > 0 else 0.0)
            if noisy_entropy > best_entropy:
                best_entropy = entropy
                best_scan = coord

        # 3. Оценка выстрелов (обновленная формула с энтропией выстрела)
        trap_penalty = self._compute_trap_penalty(player_bases_found, player_scans_count)
        entropy_weight = self.cfg["entropy_w0"] if self.bases_found == 0 else self.cfg["entropy_w1"]
        if player_bases_found == 1:
            entropy_weight *= 0.55

        best_shot_cell = None
        best_shot_utility = -999.0
        best_p_base = 0.0
        best_p_trap = 0.0
        base_value = 1.65 if self.bases_found == 1 else 1.25

        for cell, (p_b, p_t, p_f) in cell_probs.items():
            p_empty = max(0.0, 1.0 - p_b - p_t - p_f)
            shot_entropy = 0.0
            for p in (p_b, p_t, p_f, p_empty):
                if p > 0:
                    shot_entropy -= p * math.log2(p)

            utility = (
                p_b * base_value
                - trap_penalty * p_t
                + shot_entropy * entropy_weight * 0.65
            )
            if noise > 0:
                utility += random.uniform(-noise, noise)

            if utility > best_shot_utility:
                best_shot_utility = utility
                best_shot_cell = cell
                best_p_base = p_b
                best_p_trap = p_t

        if (
            self.difficulty >= 2
            and best_p_trap >= best_p_base * 0.85
            and best_p_trap >= 0.30
            and best_entropy >= 0.85
            and player_bases_found == 0
        ):
            return ("SCAN", best_scan)  # type: ignore

        thresh = self.cfg["shot_thresh"]
        if best_p_base >= thresh or (best_p_base >= thresh - 0.14 and best_p_trap <= 0.08):
            return ("SHOT", best_shot_cell)  # type: ignore

        if best_entropy <= 0.05 and best_shot_cell is not None:
            return ("SHOT", best_shot_cell)

        if best_entropy * entropy_weight > best_shot_utility and best_scan is not None:
            return ("SCAN", best_scan)

        return ("SHOT", best_shot_cell)  # type: ignore


def build_scanned_status(
    scans: list[tuple[str, int, set[tuple[int, int]]]]
) -> dict[tuple[int, int], bool]:
    status: dict[tuple[int, int], bool] = {}
    for _, count, cells in scans:
        for cell in cells:
            if count == 0:
                status[cell] = False
            elif status.get(cell) is not False:
                status[cell] = True
    return status


def render_boards(
    player_board: dict[tuple[int, int], str],
    bot_shots: dict[tuple[int, int], str],
    player_shots: dict[tuple[int, int], str],
    player_scans: list[tuple[str, int, set[tuple[int, int]]]],
    bot_scans: list[tuple[str, int, set[tuple[int, int]]]],
    revealed_bot_cells: set[tuple[int, int]],
    revealed_player_cells: set[tuple[int, int]],
    hypotheses_left: int,
    difficulty: int,
):
    p_scanned = build_scanned_status(player_scans)
    b_scanned = build_scanned_status(bot_scans)
    diff_name = DIFFICULTY_PROFILES[difficulty]["name"]

    print("\n" + "=" * 56)
    print(f"  {C_CYAN}ВАШЕ ПОЛЕ (атаки врага){C_RESET}        {C_YELLOW}ПОЛЕ ВРАГА (ваши атаки){C_RESET}")
    print("     А Б В Г Д Е                  А Б В Г Д Е")

    for r in range(6):
        left_row = f"  {r+1}  "
        for c in range(6):
            cell = (r, c)
            obj = player_board.get(cell, EMPTY)
            if cell in bot_shots:
                if obj == BASE:
                    left_row += f"{C_RED}Б{C_RESET} "
                elif obj == TRAP:
                    left_row += f"{C_YELLOW}Л{C_RESET} "
                elif obj == PHANTOM:
                    left_row += f"{C_GRAY}Ф{C_RESET} "
                else:
                    left_row += f"{C_GRAY}×{C_RESET} "
            elif obj != EMPTY:
                color = C_MAGENTA if cell in revealed_player_cells else C_GREEN
                left_row += f"{color}{obj}{C_RESET} "
            elif cell in b_scanned:
                color = C_CYAN if b_scanned[cell] else C_GRAY
                left_row += f"{color}*{C_RESET} "
            else:
                left_row += "· "

        right_row = f"              {r+1}  "
        for c in range(6):
            cell = (r, c)
            if cell in player_shots:
                res = player_shots[cell]
                if res == BASE:
                    right_row += f"{C_GREEN}Б{C_RESET} "
                elif res == TRAP:
                    right_row += f"{C_RED}Л{C_RESET} "
                elif res == PHANTOM:
                    right_row += f"{C_YELLOW}Ф{C_RESET} "
                else:
                    right_row += f"{C_GRAY}×{C_RESET} "
            elif cell in revealed_bot_cells:
                right_row += f"{C_MAGENTA}?{C_RESET} "
            elif cell in p_scanned:
                color = C_CYAN if p_scanned[cell] else C_GRAY
                right_row += f"{color}*{C_RESET} "
            else:
                right_row += "· "

        print(left_row + right_row)

    print("-" * 56)
    print(
        f"Легенда: {C_CYAN}*{C_RESET} скан (>0) | {C_GRAY}*{C_RESET} пустой скан (0) | "
        f"{C_MAGENTA}?{C_RESET} разведданные | {C_GRAY}×{C_RESET} мимо"
    )
    p_sc_str = ", ".join(f"{z}:{cnt}" for z, cnt, _ in player_scans if cnt > 0) or "нет"
    b_sc_str = ", ".join(f"{z}:{cnt}" for z, cnt, _ in bot_scans if cnt > 0) or "нет"
    print(f"Ваши сканы: {p_sc_str}")
    print(f"Сканы бота: {b_sc_str}")
    print(f"{C_GRAY}[Уровень: {diff_name} | Гипотез у бота: {hypotheses_left} из 706 860]{C_RESET}")
    print("=" * 56)


def select_difficulty() -> int:
    print("=== ДВОЙНОЙ АГЕНТ (6x6) ===")
    print("Выберите уровень сложности бота:")
    print("  1 — Новичок (азартный, часто стреляет наугад и ошибается)")
    print("  2 — Аналитик (сбалансированный поиск и атака)")
    print("  3 — Гроссмейстер (оптимальный расчёт энтропии и блеф)")

    while True:
        raw = input("\nСложность (1-3, по умолчанию 3) > ").strip()
        if raw == "":
            return 3
        if raw in ("1", "2", "3"):
            return int(raw)
        print("Введите 1, 2 или 3.")


def setup_player_board() -> dict[tuple[int, int], str]:
    print("\nРасставьте 4 фигуры: 2 Базы, 1 Ловушка, 1 Фантом (например: А2 В5 Г1 Е4).")
    print("Введите 'авто' для случайной расстановки или 4 координаты через пробел.")

    while True:
        raw = input("\nВаш выбор > ").strip().lower()
        if raw == "авто":
            all_cells = [(r, c) for r in range(6) for c in range(6)]
            b1, b2, trap, phantom = random.sample(all_cells, 4)
            return {b1: BASE, b2: BASE, trap: TRAP, phantom: PHANTOM}

        parts = raw.split()
        if len(parts) != 4:
            print("Нужно ровно 4 координаты через пробел (или слово 'авто').")
            continue

        coords = [parse_coord(p) for p in parts]
        if any(c is None for c in coords) or len(set(coords)) != 4:
            print("Ошибка: проверьте, что координаты в диапазоне А1–Е6 и не повторяются.")
            continue

        return {
            coords[0]: BASE,  # type: ignore
            coords[1]: BASE,  # type: ignore
            coords[2]: TRAP,  # type: ignore
            coords[3]: PHANTOM,  # type: ignore
        }


def choose_player_leak(
    player_board: dict[tuple[int, int], str],
    bot_shots: dict[tuple[int, int], str],
    already_revealed: set[tuple[int, int]],
) -> tuple[int, int] | None:
    candidates = [
        c for c in player_board
        if c not in bot_shots and c not in already_revealed
    ]
    if not candidates:
        return None
    if len(candidates) == 1:
        return candidates[0]

    names = {BASE: "База", TRAP: "Ловушка", PHANTOM: "Фантом"}
    options_str = ", ".join(f"{format_coord(*c)} ({names[player_board[c]]})" for c in candidates)
    print(f"{C_YELLOW}Выберите, какую из ваших фигур раскрыть врагу [{options_str}]:{C_RESET}")

    while True:
        choice = parse_coord(input("Координата утечки > "))
        if choice in candidates:
            return choice
        print("Ошибка: выберите одну из доступных нераскрытых координат.")


def play_game():
    difficulty = select_difficulty()
    player_board = setup_player_board()
    bot_board = generate_bot_board(difficulty)
    bot_ai = BayesianBot(difficulty)

    player_shots: dict[tuple[int, int], str] = {}
    bot_shots: dict[tuple[int, int], str] = {}
    player_scans: list[tuple[str, int, set[tuple[int, int]]]] = []
    bot_scans: list[tuple[str, int, set[tuple[int, int]]]] = []

    revealed_bot_cells: set[tuple[int, int]] = set()
    revealed_player_cells: set[tuple[int, int]] = set()

    player_bases_found = 0
    bot_bases_found = 0

    skip_player = False
    skip_bot = False
    turn = "PLAYER"
    need_render = True

    while player_bases_found < 2 and bot_bases_found < 2:
        if turn == "PLAYER":
            if skip_player:
                print(f"\n{C_RED}>>> Вы пропускаете ход из-за Ловушки!{C_RESET}")
                skip_player = False
                turn = "BOT"
                continue

            if need_render:
                render_boards(
                    player_board,
                    bot_shots,
                    player_shots,
                    player_scans,
                    bot_scans,
                    revealed_bot_cells,
                    revealed_player_cells,
                    bot_ai.hypotheses_count,
                    difficulty,
                )
                need_render = False

            print("\nВаш ход ('В3' — выстрел | 'скан Б2' — квадрат 2x2):")
            cmd = input("> ").strip().lower()

            if cmd.startswith("скан "):
                coord_part = cmd.replace("скан ", "").strip()
                top_left = parse_coord(coord_part)
                if not top_left or top_left[0] > 4 or top_left[1] > 4:
                    print("Ошибка: для скана 2x2 укажите верхний левый угол от А1 до Д5.")
                    continue
                zone = get_scan_cells(*top_left)
                count = sum(1 for cell in bot_board if cell in zone)
                zone_name = f"{format_coord(*top_left)}-{format_coord(top_left[0]+1, top_left[1]+1)}"
                player_scans.append((zone_name, count, zone))
                print(f"\n{C_CYAN}[ВЫ] Скан {zone_name}: обнаружено объектов — {count}.{C_RESET}")
                turn = "BOT"

            else:
                target = parse_coord(cmd)
                if not target:
                    print("Непонятная команда. Введите координату (А1..Е6) или 'скан А1'.")
                    continue
                if target in player_shots:
                    print("Вы уже стреляли в эту клетку!")
                    continue

                hit = bot_board.get(target, EMPTY)
                player_shots[target] = hit
                revealed_bot_cells.discard(target)
                c_str = format_coord(*target)

                if hit == BASE:
                    player_bases_found += 1
                    print(f"\n{C_GREEN}[ВЫ] Выстрел в {c_str} — ПОПАДАНИЕ В БАЗУ! Бонусный ход!{C_RESET}")
                    need_render = True
                elif hit == TRAP:
                    print(f"\n{C_RED}[ВЫ] Выстрел в {c_str} — ЛОВУШКА! Вы пропускаете следующий ход!{C_RESET}")
                    skip_player = True
                    leaked = choose_player_leak(player_board, bot_shots, revealed_player_cells)
                    if leaked:
                        revealed_player_cells.add(leaked)
                        bot_ai.update_from_trap_reveal(leaked)
                        print(f"{C_YELLOW}     Утечка данных: бот узнал, что на {format_coord(*leaked)} есть ваша фигура.{C_RESET}")
                    turn = "BOT"
                elif hit == PHANTOM:
                    print(f"\n{C_YELLOW}[ВЫ] Выстрел в {c_str} — ФАНТОМ (пустышка).{C_RESET}")
                    turn = "BOT"
                else:
                    print(f"\n[ВЫ] Выстрел в {c_str} — мимо.")
                    turn = "BOT"

        else:
            if skip_bot:
                print(f"{C_GREEN}[БОТ] Пропускает ход из-за вашей Ловушки!{C_RESET}")
                skip_bot = False
                turn = "PLAYER"
                need_render = True
                continue

            action_type, coord = bot_ai.choose_action(
                player_bases_found=player_bases_found,
                player_scans_count=len(player_scans),
            )

            if action_type == "SCAN":
                zone = get_scan_cells(*coord)
                count = sum(1 for cell in player_board if cell in zone)
                bot_ai.update_after_scan(coord[0], coord[1], count)
                zone_name = f"{format_coord(*coord)}-{format_coord(coord[0]+1, coord[1]+1)}"
                bot_scans.append((zone_name, count, zone))
                print(f"{C_CYAN}[БОТ] Сканирует {zone_name} -> ответ: {count}.{C_RESET}")
                turn = "PLAYER"
                need_render = True

            else:
                hit = player_board.get(coord, EMPTY)
                bot_shots[coord] = hit
                revealed_player_cells.discard(coord)
                bot_ai.update_after_shot(coord, hit)
                c_str = format_coord(*coord)

                if hit == BASE:
                    bot_bases_found += 1
                    print(f"{C_RED}[БОТ] Стреляет в {c_str} — УНИЧТОЖАЕТ ВАШУ БАЗУ! Бонусный ход бота!{C_RESET}")
                elif hit == TRAP:
                    print(f"{C_GREEN}[БОТ] Стреляет в {c_str} — ПОПАДАЕТ В ЛОВУШКУ! Бот пропустит ход.{C_RESET}")
                    skip_bot = True
                    leaked = bot_ai.choose_smart_leak(
                        bot_board, player_shots, player_scans, revealed_bot_cells
                    )
                    if leaked:
                        revealed_bot_cells.add(leaked)
                        print(f"{C_GREEN}      Разведка: у бота точно есть объект на {format_coord(*leaked)} (отмечено '?')!{C_RESET}")
                    turn = "PLAYER"
                    need_render = True
                elif hit == PHANTOM:
                    print(f"{C_YELLOW}[БОТ] Стреляет в {c_str} — попадает в ваш ФАНТОМ.{C_RESET}")
                    turn = "PLAYER"
                    need_render = True
                else:
                    print(f"[БОТ] Стреляет в {c_str} — мимо.")
                    turn = "PLAYER"
                    need_render = True

    render_boards(
        player_board,
        bot_shots,
        player_shots,
        player_scans,
        bot_scans,
        revealed_bot_cells,
        revealed_player_cells,
        len(bot_ai.hypotheses),
        difficulty,
    )
    if player_bases_found >= 2:
        print(f"\n{C_GREEN}ПОБЕДА! Вы нашли обе базы соперника!{C_RESET}")
    else:
        print(f"\n{C_RED}ПОРАЖЕНИЕ! Бот вычислил обе ваши базы.{C_RESET}")


if __name__ == "__main__":
    play_game()