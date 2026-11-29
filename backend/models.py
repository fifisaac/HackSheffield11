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
    display_name: str  # empty for a guest: guests are anonymous
    lecture_id: str | None = None  # a guest who joined by QR code: the one lecture they can use


class LoginIn(Model):
    username: str
    password: str


# ---------- Games ----------
# In every game the student gives each item one response, so one function marks them all.

GameType = Literal["crossword", "odd_one_out", "sequence"]  # true / false is asked as a live poll, not a game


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
CHOICE_TRIES = 2  # items with 3 or more options; with only two (true or false) there is 1 try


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
        "coverage", "question_prep", "timing", "topic_summary",
    ]
    message: str
    at: str  # ISO 8601, UTC


# ---------- Live check-ins ----------
# Questions are prepared before the lecture from reviewer-approved facts and checked by code
# and a quick AI clarity review. During the lecture the transcript only marks which facts were
# covered. The timing agent sends auto polls at strong moments and suggests polls to the
# lecturer at others. Students get feedback at once; the lecturer only ever sees totals.

# Live poll totals are shown from the first answer. MIN_GROUP_SIZE in .env (default 0 = off) can
# hide small counts again: a count from 1 to MIN_GROUP_SIZE - 1 is then sent as null.
MIN_ANSWERS = 3  # the alert and the topic summary wait for this many answers before judging a topic

PollMode = Literal["auto_and_suggestions", "suggestions_only", "off"]


class LiveSettings(Model):
    lecture_id: str
    mode: PollMode = "auto_and_suggestions"


class Feedback(Model):
    """Written before class from the reviewer-approved fact. Server only until the student answers."""

    explanation: str  # one or two short sentences on why the right answer is right
    quote: str  # the fact's quote, exactly as on the slide (or as said, for spoken points)
    slide: int | None  # the slide it is on; None for a point only said aloud


class QuestionCheck(Model):
    """The automatic check every question gets. Only "pass" questions can be sent as auto polls."""

    verdict: Literal["pass", "borderline"]
    reasons: list[str]  # why it is borderline; empty for pass
    ai_reviewed: bool  # false if the AI clarity review could not run (then it is borderline)


class CheckInQuestion(Model):
    """Prepared before the lecture. Stored on the server; `key` and `feedback` never reach
    students before they answer."""

    id: str
    lecture_id: str
    fact_id: str
    slide: int = Field(ge=1)  # for a spoken point: the slide on screen when it was said
    kind: Literal["multiple_choice", "true_false"]
    item: Item  # prompt and options, safe to send to students
    key: Answer  # the correct option id and the fact id
    feedback: Feedback
    check: QuestionCheck
    source: Literal["slide", "speech"] = "slide"  # speech: only ever suggested, never auto or Ask now
    seconds: int = Field(default=60, ge=5)  # a poll lasts max(this, POLL_SECONDS)
    stopped: bool = False  # the lecturer stopped a poll of it: never used again


class Coverage(Model):
    """Part of the live transcript matched to the current slide's facts."""

    lecture_id: str
    segment_id: str  # the last segment the match covers
    slide: int | None  # the slide it is about, if any
    fact_ids: list[str]  # facts it covered
    on_topic: bool  # false for admin, jokes, stories: never becomes a question


Signal = Literal["slide_change", "slide_covered", "signpost", "pause", "weak_result", "topic_change"]  # topic_change: a new topic starts (slide titles)


class PollSuggestion(Model):
    """Shown to the lecturer as a card: ask, edit, or reject. Expires after about 30 s."""

    id: str
    lecture_id: str
    question_id: str
    topic: str  # the X in "Good moment for a check-in on X?"
    reason: Literal["moment", "follow_up", "spoken", "borderline"]
    signals: list[Signal]
    alternatives: list[str]  # other ready question ids for what was just covered
    at: str  # ISO 8601, UTC
    expires_at: str


class Poll(Model):
    """A question sent to the students. At most one is open at a time."""

    id: str
    lecture_id: str
    question_id: str
    kind: Literal["auto", "suggested", "ask_now"]
    prompt: str  # what the students saw: the lecturer may have edited it
    sent_at: str
    closes_at: str
    status: Literal["open", "closed", "stopped"] = "open"


class StudentPoll(Model):
    """What the student's browser receives. No answer."""

    poll_id: str
    item: Item
    closes_at: str


class PollAnswerIn(Model):
    response: str  # the option id


class PollAnswerOut(Model):
    """What the student sees straight after answering."""

    correct: bool
    answer: str  # the correct option id
    answer_text: str  # its words, for "The answer is X"
    explanation: str


class PollPress(Model):
    """A Why? or Still confused press. Stored with the student, like Attempts; the lecturer only
    sees totals. At most one of each per student per poll."""

    user_id: str  # taken from the login session, never from the browser
    poll_id: str
    kind: Literal["why", "confused"]
    at: str


class PollDecision(Model):
    """Every lecturer action and every expired suggestion, kept so the timing can be tuned."""

    lecture_id: str
    action: Literal["ask", "edit", "reject", "expired", "ask_now", "stop"]
    suggestion_id: str | None
    question_id: str | None
    poll_id: str | None = None  # for stop
    edited_text: str | None = None  # for edit: the prompt as the lecturer changed it
    signals: list[Signal]  # what the timing agent saw at that moment
    seconds_since_last_poll: float | None
    at: str


class PollResult(Model):
    """Live poll stats for the lecturer. Class totals only. Answers are stored as Attempts with
    game_id = poll id and item_id = question id. Counts are real from the first answer; only if
    MIN_GROUP_SIZE is set is a smaller count sent as null (hidden)."""

    poll_id: str
    question_id: str
    answered: int | None
    percent_correct: float | None  # null until at least 5 have answered
    options: dict[str, int | None]  # option id -> how many chose it
    why: int | None
    confused: int | None
    closed: bool


class PollAlert(Model):
    """Plain code, the moment it holds: at least 5 answered, and under 60% correct or at least
    20% pressed Still confused."""

    lecture_id: str
    poll_id: str
    question_id: str
    reasons: list[Literal["low_correct", "confused"]]
    percent_correct: float | None
    percent_confused: float | None
    at: str


class TopicSummary(Model):
    """One or two sentences after a poll closes, only restating its numbers. Never a reason."""

    lecture_id: str
    poll_id: str
    fact_id: str
    text: str
    source: Literal["ai", "template"]  # template when the AI failed, was slow, or said too much
    at: str


# ---------- Joining by QR code ----------
# The lecturer starts a session; its code (in a QR code) lets anyone join that one lecture as an
# anonymous guest: no name, email or password. Ending the lecture closes it for good.

class JoinSession(Model):
    """A lecture's join code, for the lecturer."""

    lecture_id: str
    code: str  # 8 letters and digits without look-alikes, shown as XXXX-XXXX
    join_url: str | None  # PUBLIC_URL (or this laptop's network address) + /join/CODE
    joins_open: bool  # false after Stop new joins (guests already in stay)
    ended: bool  # the lecturer ended the lecture: guests can no longer use polls or games
    joined: int  # guests who joined with this code. A count only, never who.
    started_at: str
    ended_at: str | None = None


class JoinOut(Model):
    """POST /join/{code}: the lecture the new (or returning) guest belongs to."""

    lecture_id: str


class StudentLecture(Model):
    """The student page's view of its lecture."""

    lecture_id: str
    title: str
    live: bool  # a join session is running
    ended: bool  # the lecturer ended the lecture


class Slip(Model):
    """A finished item this student missed on the first try, to test themselves on again."""

    game_id: str
    item_id: str
    prompt: str
    answer: str  # in words; only sent once the item is finished
    explanation: str
    source: Source | None = None


class PollRecap(Model):
    """One poll this student answered, for their own recap. Never about other students."""

    poll_id: str
    prompt: str
    your_answer: str  # the option's words
    right_answer: str
    correct: bool
    explanation: str
    at: str
