import type { ComponentType } from "react";
import type { GameType } from "../shared/contracts";
import type { GameProps } from "../shared/game";
import Crossword from "./crossword";
import OddOneOut from "./odd_one_out";
import Sequence from "./sequence";
import TrueFalse from "./true_false";

export const GAMES: Record<GameType, ComponentType<GameProps>> = {
  crossword: Crossword,
  odd_one_out: OddOneOut,
  sequence: Sequence,
  true_false: TrueFalse,
};
