import type { GameProps } from "../../shared/game";

export default function Crossword({ game }: GameProps) {
  return <p>{game.title} (C3)</p>;
}
