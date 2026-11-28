import type { Option } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import ChoiceQuiz from "../ChoiceQuiz";

// The response is "true" or "false". The server sends these as the item's options.
const FALLBACK: Option[] = [
  { id: "true", text: "True" },
  { id: "false", text: "False" },
];

// One try, then the answer, explanation and source.
export default function TrueFalse(props: GameProps) {
  return (
    <ChoiceQuiz
      {...props}
      empty="This game has no statements."
      fallbackOptions={FALLBACK}
      revealText={(answer) => `it is ${answer.toLowerCase()}.`}
      answerLabel="right answer"
      noun="Statements"
    />
  );
}
