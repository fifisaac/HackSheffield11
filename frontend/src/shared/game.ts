import type { AnswerOut, ItemProgress, StudentGame } from "./contracts";

export type GameProps = {
  game: StudentGame;
  progress: ItemProgress[];
  onAnswer: (itemId: string, response: string) => Promise<AnswerOut>;
};
