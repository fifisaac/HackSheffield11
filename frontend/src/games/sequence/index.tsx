import type { GameProps } from "../../shared/game";

export default function Sequence({ game }: GameProps) {
  return <p>{game.title} (C4)</p>;
}
