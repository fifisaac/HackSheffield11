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

// display_name is empty for a guest; lecture_id is set only for a guest (the one lecture they joined)
export type User = { id: string; role: "student" | "lecturer"; display_name: string; lecture_id?: string | null };
export type LoginIn = { username: string; password: string };

export type GameType = "crossword" | "odd_one_out" | "sequence"; // true / false is asked as a live poll, not a game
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
  agent:
    | "parser"
    | "extractor"
    | "grounding"
    | "reviewer"
    | "router"
    | "builder"
    | "system"
    | "coverage"
    | "question_prep"
    | "timing"
    | "topic_summary";
  message: string;
  at: string;
};

// ---------- Live check-ins ----------

// Live poll counts are real from the first answer. Only if MIN_GROUP_SIZE is set on the server do
// smaller counts arrive as null (show them as hidden). The alert and the topic summary wait for
// at least MIN_ANSWERS answers before calling a topic weak.
export const MIN_ANSWERS = 3;

export type PollMode = "auto_and_suggestions" | "suggestions_only" | "off";
export type LiveSettings = { lecture_id: string; mode: PollMode };

export type Answer = { response: string; fact_id: string; explanation: string };
export type Feedback = { explanation: string; quote: string; slide: number | null };
export type QuestionCheck = { verdict: "pass" | "borderline"; reasons: string[]; ai_reviewed: boolean };

export type CheckInQuestion = {
  id: string;
  lecture_id: string;
  fact_id: string;
  slide: number;
  kind: "multiple_choice" | "true_false";
  item: Item;
  key: Answer; // lecturer only, never sent to students
  feedback: Feedback; // sent to a student only after they answer
  check: QuestionCheck;
  source: "slide" | "speech";
  seconds: number;
  stopped: boolean;
};

export type Coverage = {
  lecture_id: string;
  segment_id: string;
  slide: number | null;
  fact_ids: string[];
  on_topic: boolean;
};

export type Signal = "slide_change" | "slide_covered" | "signpost" | "pause" | "weak_result" | "topic_change";

export type PollSuggestion = {
  id: string;
  lecture_id: string;
  question_id: string;
  topic: string;
  reason: "moment" | "follow_up" | "spoken" | "borderline";
  signals: Signal[];
  alternatives: string[];
  at: string;
  expires_at: string;
};

export type Poll = {
  id: string;
  lecture_id: string;
  question_id: string;
  kind: "auto" | "suggested" | "ask_now";
  prompt: string;
  sent_at: string;
  closes_at: string;
  status: "open" | "closed" | "stopped";
};

export type StudentPoll = { poll_id: string; item: Item; closes_at: string };
export type PollAnswerIn = { response: string };
export type PollAnswerOut = { correct: boolean; answer: string; answer_text: string; explanation: string };
export type PollPress = { user_id: string; poll_id: string; kind: "why" | "confused"; at: string };

export type PollDecision = {
  lecture_id: string;
  action: "ask" | "edit" | "reject" | "expired" | "ask_now" | "stop";
  suggestion_id: string | null;
  question_id: string | null;
  poll_id: string | null;
  edited_text: string | null;
  signals: Signal[];
  seconds_since_last_poll: number | null;
  at: string;
};

export type PollResult = {
  poll_id: string;
  question_id: string;
  answered: number | null;
  percent_correct: number | null;
  options: Record<string, number | null>;
  why: number | null;
  confused: number | null;
  closed: boolean;
};

export type PollAlert = {
  lecture_id: string;
  poll_id: string;
  question_id: string;
  reasons: ("low_correct" | "confused")[];
  percent_correct: number | null;
  percent_confused: number | null;
  at: string;
};

export type TopicSummary = {
  lecture_id: string;
  poll_id: string;
  fact_id: string;
  text: string;
  source: "ai" | "template";
  at: string;
};

// Messages on WS /api/lectures/{id}/live (binary frames from the browser are 16 kHz mono 16-bit PCM)
// pace: "demo" shortens the waits between polls for rehearsals (agents/timing.py PACES)
export type LiveIn =
  | { type: "slide"; number: number }
  | { type: "mode"; mode: PollMode }
  | { type: "pace"; pace: "normal" | "demo" };
export type LiveOut =
  | { type: "partial"; text: string }
  | { type: "segment"; segment: TranscriptSegment }
  | { type: "coverage"; coverage: Coverage }
  | { type: "suggestion"; suggestion: PollSuggestion; question: CheckInQuestion }
  | { type: "suggestion_expired"; suggestion_id: string }
  | { type: "poll_opened"; poll: Poll }
  | { type: "poll_results"; result: PollResult }
  | { type: "alert"; alert: PollAlert }
  | { type: "summary"; summary: TopicSummary }
  | { type: "slide"; number: number; auto: true }; // the slide followed the talk (agents/slide_follow.py)

// ---------- Joining by QR code ----------

export type JoinSession = {
  lecture_id: string;
  code: string; // shown as XXXX-XXXX
  join_url: string | null; // PUBLIC_URL (or this laptop's network address) + /join/CODE
  joins_open: boolean;
  ended: boolean;
  joined: number;
  started_at: string;
  ended_at: string | null;
};
export type JoinOut = { lecture_id: string };
export type StudentLecture = { lecture_id: string; title: string; live: boolean; ended: boolean };
export type Slip = {
  game_id: string;
  item_id: string;
  prompt: string;
  answer: string;
  explanation: string;
  source: Source | null;
};

export type PollRecap = {
  poll_id: string;
  prompt: string;
  your_answer: string;
  right_answer: string;
  correct: boolean;
  explanation: string;
  at: string;
};
