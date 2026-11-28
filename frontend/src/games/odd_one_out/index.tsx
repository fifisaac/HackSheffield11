import type { GameProps } from "../../shared/game";
import ChoiceQuiz from "../ChoiceQuiz";

// One try, then the answer, explanation and source.
export default function OddOneOut(props: GameProps) {
  return (
    <ChoiceQuiz
      {...props}
      empty="This game has no items."
      revealText={(answer) => `the odd one out is ${answer}.`}
      answerLabel="the odd one out"
      noun="Questions"
    />
  );
}
