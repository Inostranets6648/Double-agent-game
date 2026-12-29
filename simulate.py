import time
import console_mode as game


def simulate_match(diff_a: int, diff_b: int) -> tuple[str, int, int, int]:
    """Играет одну партию: Бот A (ходит первым) против Бота B."""
    board_a = game.generate_bot_board(diff_a)
    board_b = game.generate_bot_board(diff_b)

    bot_a = game.BayesianBot(diff_a)
    bot_b = game.BayesianBot(diff_b)

    shots_a: dict[tuple[int, int], str] = {}
    shots_b: dict[tuple[int, int], str] = {}
    scans_a: list = []
    scans_b: list = []
    rev_a: set[tuple[int, int]] = set()
    rev_b: set[tuple[int, int]] = set()

    bases_a = bases_b = 0
    skip_a = skip_b = False
    turn = "A"
    turns = 0
    traps_a = traps_b = 0

    while bases_a < 2 and bases_b < 2:
        turns += 1
        if turn == "A":
            if skip_a:
                skip_a = False
                turn = "B"
                continue
            action, coord = bot_a.choose_action(bases_b, len(scans_b))
            if action == "SCAN":
                zone = game.get_scan_cells(*coord)
                cnt = sum(1 for c in board_b if c in zone)
                bot_a.update_after_scan(coord[0], coord[1], cnt)
                scans_a.append(("", cnt, zone))
                turn = "B"
            else:
                hit = board_b.get(coord, game.EMPTY)
                shots_a[coord] = hit
                rev_b.discard(coord)
                bot_a.update_after_shot(coord, hit)
                if hit == game.BASE:
                    bases_a += 1
                elif hit == game.TRAP:
                    traps_a += 1
                    skip_a = True
                    leaked = bot_a.choose_smart_leak(board_a, shots_b, scans_b, rev_a)
                    if leaked:
                        rev_a.add(leaked)
                        bot_b.update_from_trap_reveal(leaked)
                    turn = "B"
                else:
                    turn = "B"
        else:
            if skip_b:
                skip_b = False
                turn = "A"
                continue
            action, coord = bot_b.choose_action(bases_a, len(scans_a))
            if action == "SCAN":
                zone = game.get_scan_cells(*coord)
                cnt = sum(1 for c in board_a if c in zone)
                bot_b.update_after_scan(coord[0], coord[1], cnt)
                scans_b.append(("", cnt, zone))
                turn = "A"
            else:
                hit = board_a.get(coord, game.EMPTY)
                shots_b[coord] = hit
                rev_a.discard(coord)
                bot_b.update_after_shot(coord, hit)
                if hit == game.BASE:
                    bases_b += 1
                elif hit == game.TRAP:
                    traps_b += 1
                    skip_b = True
                    leaked = bot_b.choose_smart_leak(board_b, shots_a, scans_a, rev_b)
                    if leaked:
                        rev_b.add(leaked)
                        bot_a.update_from_trap_reveal(leaked)
                    turn = "A"
                else:
                    turn = "A"

    winner = "A" if bases_a >= 2 else "B"
    return winner, turns, traps_a, traps_b


def run_benchmark(n_games: int = 100, diff_a: int = 3, diff_b: int = 2):
    t0 = time.perf_counter()
    wins_a = 0
    total_turns = 0
    total_traps_a = 0
    total_traps_b = 0

    for i in range(n_games):
        # Меняем право первого хода через раз для честной статистики
        if i % 2 == 0:
            w, turns, ta, tb = simulate_match(diff_a, diff_b)
            if w == "A":
                wins_a += 1
            total_traps_a += ta
            total_traps_b += tb
        else:
            w, turns, tb, ta = simulate_match(diff_b, diff_a)
            if w == "B":
                wins_a += 1
            total_traps_a += ta
            total_traps_b += tb
        total_turns += turns

    dt = time.perf_counter() - t0
    print(f"=== Тест: Уровень {diff_a} vs Уровень {diff_b} ({n_games} партий) ===")
    print(f"Побед Уровня {diff_a}: {wins_a}/{n_games} ({wins_a / n_games * 100:.1f}%)")
    print(f"Средняя длина партии: {total_turns / n_games:.1f} полуходов")
    print(f"Ловушек поймано (A / B): {total_traps_a / n_games:.2f} / {total_traps_b / n_games:.2f}")
    print(f"Время симуляции: {dt:.2f} сек ({dt / n_games * 1000:.1f} мс/партия)")


if __name__ == "__main__":
    run_benchmark(n_games=100, diff_a=3, diff_b=1)
    run_benchmark(n_games=100, diff_a=3, diff_b=2)