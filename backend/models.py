"""Shared data shapes. This file is the source of truth; contracts/types.ts mirrors it."""

from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------- Source material ----------

class Slide(Model):
    number: int = Field(ge=1)
    text: str


class TranscriptSegment(Model):
    id: str
    start: float  # seconds from the start of the recording
    end: float
    text: str


class Source(Model):
    kind: Literal["slide", "speech"]
    ref: str  # slide number ("3") or transcript segment id ("t2")
    quote: str = Field(min_length=1)  # copied exactly from that slide or segment


# ---------- Facts ----------

class DefinitionData(Model):
    term: str
    meaning: str


class ProcessData(Model):
    title: str
    steps: list[str] = Field(min_length=3)  # in the correct order


class Category(Model):
    name: str
    members: list[str] = Field(min_length=1)


class CategoryData(Model):
    title: str
    categories: list[Category] = Field(min_length=2)


class ClaimData(Model):
    statement: str
    is_true: bool
    explanation: str


class Review(Model):
    verdict: Literal["pass", "flag", "reject"]
    reason: str


class FactBase(Model):
    id: str
    lecture_id: str
    source: Source
    review: Review | None = None  # filled by the reviewer agent
    approval: Literal["pending", "approved", "rejected"] = "pending"  # lecturer only
    edited: bool = False  # true if the lecturer changed it
    difficulty: Literal["easy", "medium", "hard"] | None = None  # unused for now


class DefinitionFact(FactBase):
    type: Literal["definition"]
    data: DefinitionData


class ProcessFact(FactBase):
    type: Literal["process"]
    data: ProcessData


class CategoryFact(FactBase):
    type: Literal["category"]
    data: CategoryData


class ClaimFact(FactBase):
    type: Literal["claim"]
    data: ClaimData


Fact = Annotated[
    Union[DefinitionFact, ProcessFact, CategoryFact, ClaimFact],
    Field(discriminator="type"),
]


# ---------- Users ----------

class User(Model):
    id: str
    role: Literal["student", "lecturer"]
    display_name: str


class LoginIn(Model):
    username: str
    password: str


# ---------- Games ----------
# In every game the student gives each item one response, so one function marks them all.

GameType = Literal["crossword", "odd_one_out", "sequence", "true_false"]


class Option(Model):
    id: str  # random, so it never reveals the answer
    text: str


class GridSlot(Model):
    """Where a crossword word sits. Holds the length, never the letters."""

    number: int
    row: int = Field(ge=0)
    col: int = Field(ge=0)
    direction: Literal["across", "down"]
    length: int = Field(ge=2)


class Item(Model):
    id: str
    prompt: str  # clue, question or statement
    options: list[Option] = []  # empty means the student types the answer
    grid: GridSlot | None = None  # crossword only


class StudentGame(Model):
    """What the student's browser receives. No answers."""

    game_id: str
    type: GameType
    title: str
    items: list[Item]


class Answer(Model):
    response: str  # the correct option id, or the correct word
    fact_id: str
    explanation: str = ""


class Game(StudentGame):
    """Stored on the server and shown to the lecturer."""

    lecture_id: str
    key: dict[str, Answer]  # item id -> correct answer
    released: bool = False


# ---------- Student answers and engagement ----------

class AnswerIn(Model):
    game_id: str
    item_id: str
    response: str  # compared ignoring case and outer spaces


# Typed answers get three tries. Items with options get one.
TYPED_TRIES = 3
CHOICE_TRIES = 1


class AnswerOut(Model):
    correct: bool
    tries_left: int = Field(ge=0)  # 0 once the item is finished, right or wrong
    hint: str | None = None  # after the second wrong try; never contains the answer
    # The three below stay empty until the item is finished.
    answer: str | None = None  # the correct word or option id
    explanation: str | None = None
    source: Source | None = None


class ItemProgress(Model):
    """Lets the page restore itself after a refresh."""

    item_id: str
    last_response: str
    result: AnswerOut


class Attempt(Model):
    """Every answer is kept, so difficulty and personalisation can be added later."""

    user_id: str  # taken from the login session, never from the browser
    game_id: str
    item_id: str
    fact_id: str
    response: str
    correct: bool
    try_number: int = Field(ge=1)
    at: str  # ISO 8601, UTC


class FactResult(Model):
    """Counts first tries only, so retries do not flatter the class."""

    fact_id: str
    attempts: int
    correct: int


class GameEngagement(Model):
    game_id: str
    opened: int  # students who opened it
    completed: int  # students who answered every item


class Dashboard(Model):
    """Lecturer view. Class totals only, no individual students."""

    students_total: int
    students_active: int
    games: list[GameEngagement]
    facts: list[FactResult]


# ---------- Pipeline ----------

Stage = Literal[
    "uploaded",
    "extracting",
    "reviewing",
    "awaiting_approval",  # the pipeline stops here until the lecturer acts
    "building",
    "ready",
    "failed",
]


class Lecture(Model):
    id: str
    title: str
    stage: Stage


class Event(Model):
    """One line of the live progress stream and the agent log."""

    lecture_id: str
    stage: Stage
    agent: Literal[
        "parser", "extractor", "grounding", "reviewer", "router", "builder", "system",
        "coverage", "question_prep", "timing",
    ]
    message: str
    at: str  # ISO 8601, UTC


# ---------- Live check-ins ----------
# Questions are prepared before the lecture from approved facts. During the lecture the
# transcript only marks which facts were covered, and the timing agent suggests when to ask.

class CheckInQuestion(Model):
    """Prepared before the lecture. Stored on the server; `key` never reaches students."""

    id: str
    lecture_id: str
    fact_id: str
    slide: int = Field(ge=1)
    kind: Literal["multiple_choice", "true_false"]
    item: Item  # prompt and options, safe to send to students
    key: Answer  # the correct option id, the fact id and an explanation
    source: Literal["slide", "speech"] = "slide"  # speech: can be suggested, never sent by Ask now
    seconds: int = Field(default=20, ge=5)


class Coverage(Model):
    """One finished sentence of the live transcript, matched to the slide facts."""

    lecture_id: str
    segment_id: str
    slide: int | None  # the slide the sentence is about, if any
    fact_ids: list[str]  # facts this sentence covered
    on_topic: bool  # false for admin, jokes, stories: never becomes a question


Signal = Literal["slide_change", "slide_covered", "signpost", "pause"]


class PollSuggestion(Model):
    """The timing agent thinks now is a good moment. Shown on the lecturer's live page."""

    id: str
    lecture_id: str
    question_id: str
    topic: str  # the X in "Good moment for a check-in on X?"
    signals: list[Signal]
    alternatives: list[str]  # other ready question ids for what was just covered
    at: str  # ISO 8601, UTC


class Poll(Model):
    """A question sent to the students."""

    id: str
    lecture_id: str
    question_id: str
    trigger: Literal["suggested", "picked", "ask_now"]
    sent_at: str
    closes_at: str


class StudentPoll(Model):
    """What the student's browser receives. No answer."""

    poll_id: str
    item: Item
    closes_at: str


class PollAnswerIn(Model):
    response: str  # the option id


class PollDecision(Model):
    """Every lecturer action on a suggestion or Ask now, kept so the timing can be tuned."""

    lecture_id: str
    action: Literal["send", "skip", "pick_other", "ask_now"]
    suggestion_id: str | None
    question_id: str | None
    signals: list[Signal]  # what the timing agent saw at that moment
    seconds_since_last_poll: float | None
    at: str


class PollResult(Model):
    """Lecturer view. Class totals only. Answers are stored as Attempts with game_id = poll id."""

    poll_id: str
    answered: int
    correct: int
