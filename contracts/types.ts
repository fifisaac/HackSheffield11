// Mirrors backend/models.py. Change both together.

export type Slide = { number: number; text: string };
export type TranscriptSegment = { id: string; start: number; end: number; text: string };
export type Source = { kind: "slide" | "speech"; ref: string; quote: string };

export type Review = { verdict: "pass" | "flag" | "reject"; reason: string };
export type Approval = "pending" | "approved" | "rejected";

type FactBase = {
  id: string;
  lecture_id: string;
  source: Source;
  review: Review | null;
  approval: Approval;
  edited: boolean;
  difficulty: "easy" | "medium" | "hard" | null;
};

export type Fact = FactBase &
  (
    | { type: "definition"; data: { term: string; meaning: string } }
    | { type: "process"; data: { title: string; steps: string[] } }
    | { type: "category"; data: { title: string; categories: { name: string; members: string[] }[] } }
    | { type: "claim"; data: { statement: string; is_true: boolean; explanation: string } }
  );

export type User = { id: string; role: "student" | "lecturer"; display_name: string };
export type LoginIn = { username: string; password: string };

export type GameType = "crossword" | "odd_one_out" | "sequence" | "true_false";
export type Option = { id: string; text: string };
export type GridSlot = { number: number; row: number; col: number; direction: "across" | "down"; length: number };
export type Item = { id: string; prompt: string; options: Option[]; grid: GridSlot | null };

export type StudentGame = { game_id: string; type: GameType; title: string; items: Item[] };

export type Game = StudentGame & {
  lecture_id: string;
  key: Record<string, { response: string; fact_id: string; explanation: string }>;
  released: boolean;
};

export type AnswerIn = { game_id: string; item_id: string; response: string };
export type AnswerOut = {
  correct: boolean;
  tries_left: number;
  hint: string | null;
  answer: string | null;
  explanation: string | null;
  source: Source | null;
};
export type ItemProgress = { item_id: string; last_response: string; result: AnswerOut };
export type Attempt = AnswerIn & { user_id: string; fact_id: string; correct: boolean; try_number: number; at: string };
export type FactResult = { fact_id: string; attempts: number; correct: number };
export type GameEngagement = { game_id: string; opened: number; completed: number };
export type Dashboard = {
  students_total: number;
  students_active: number;
  games: GameEngagement[];
  facts: FactResult[];
};

export type Stage =
  | "uploaded"
  | "extracting"
  | "reviewing"
  | "awaiting_approval"
  | "building"
  | "ready"
  | "failed";

export type Lecture = { id: string; title: string; stage: Stage };

export type Event = {
  lecture_id: string;
  stage: Stage;
  agent: "parser" | "extractor" | "grounding" | "reviewer" | "router" | "builder" | "system";
  message: string;
  at: string;
};
