"""Checks a built game before it is saved (B3). The same rules as contracts/check.py, plus a few per type."""

import models as m
from app.games import crossword

OPTION_COUNT = {"odd_one_out": 4, "true_false": 2}


def problems(game: m.Game, approved: set[str]) -> list[str]:
    """Everything wrong with the game; empty if it is fine."""
    found = []
    ids = [i.id for i in game.items]
    if not game.items:
        found.append("has no questions")
    if len(set(ids)) != len(ids):
        found.append("repeats a question id")
    if set(game.key) != set(ids):
        found.append("answer key does not match the questions")
    if game.type == "crossword":
        slots = [(i.grid, game.key[i.id].response) for i in game.items if i.grid and i.id in game.key]
        found += crossword.grid_problems(slots) if len(slots) == len(game.items) else []
    cells: dict[tuple[int, int], str] = {}
    for item in game.items:
        answer = game.key.get(item.id)
        if answer is None:
            continue
        if answer.fact_id not in approved:
            found.append(f"{item.id} uses a fact that is not approved")
        option_ids = [o.id for o in item.options]
        if game.type == "crossword":
            word, slot = answer.response, item.grid
            if item.options or slot is None:
                found.append(f"{item.id} needs a grid slot and no options")
            elif not word.isalpha() or len(word) != slot.length:
                found.append(f"{item.id} does not fit its slot")
            else:
                down = slot.direction == "down"
                for n, letter in enumerate(word.upper()):
                    cell = (slot.row + n * down, slot.col + n * (not down))
                    if cells.setdefault(cell, letter) != letter:
                        found.append(f"letters clash at {cell}")
            continue
        if len(set(option_ids)) != len(option_ids):
            found.append(f"{item.id} repeats an option id")
        if answer.response not in option_ids:
            found.append(f"{item.id} answer is not one of its options")
        if game.type in OPTION_COUNT and len(item.options) != OPTION_COUNT[game.type]:
            found.append(f"{item.id} should have {OPTION_COUNT[game.type]} options")
        if game.type == "odd_one_out" and len({o.text.casefold() for o in item.options}) != len(item.options):
            found.append(f"{item.id} repeats an option")
    return found
