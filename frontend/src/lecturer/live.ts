/**
 * The live lecture (D6), lecturer side: the live socket and the check-in routes.
 * See contracts/CONTRACTS.md, "Live check-ins". The lecturer only ever gets class totals.
 */
import { api } from "../shared/api";
import type {
  CheckInQuestion,
  JoinSession,
  LiveOut,
  Poll,
  PollAlert,
  PollMode,
  PollResult,
  PollSuggestion,
  Slide,
  TopicSummary,
  TranscriptSegment,
} from "../shared/contracts";

export type Pace = "normal" | "demo";

/** GET /lectures/{id}/polls */
export type LivePolls = { polls: Poll[]; results: PollResult[]; alerts: PollAlert[]; summaries: TopicSummary[] };

const lecture = (id: string) => `/lectures/${encodeURIComponent(id)}`;

export const loadQuestions = (id: string) => api<CheckInQuestion[]>(`${lecture(id)}/questions`);
export const loadSlides = (id: string) => api<Slide[]>(`${lecture(id)}/slides`);
export const loadPolls = (id: string) => api<LivePolls>(`${lecture(id)}/polls`);

export const saveMode = (id: string, mode: PollMode) =>
  api(`${lecture(id)}/live-settings`, { method: "PUT", body: JSON.stringify({ lecture_id: id, mode }) });

export const askSuggestion = (id: string, suggestionId: string, editedText?: string) =>
  api<Poll>(`${lecture(id)}/suggestions/${encodeURIComponent(suggestionId)}/ask`, {
    method: "POST",
    body: JSON.stringify({ edited_text: editedText ?? null }),
  });

export const rejectSuggestion = (id: string, suggestionId: string) =>
  api(`${lecture(id)}/suggestions/${encodeURIComponent(suggestionId)}/reject`, { method: "POST" });

export const askNow = (id: string) => api<Poll>(`${lecture(id)}/ask-now`, { method: "POST" });

// ---------- Joining by QR code, and ending the lecture ----------

export const loadSession = (id: string) => api<JoinSession | null>(`${lecture(id)}/session`);
export const startSession = (id: string) => api<JoinSession>(`${lecture(id)}/start_session`, { method: "POST" });
export const stopJoins = (id: string) => api<JoinSession>(`${lecture(id)}/stop_joins`, { method: "POST" });
export const endLecture = (id: string) => api<JoinSession>(`${lecture(id)}/end`, { method: "POST" });

/** The link phones open: PUBLIC_URL from the server, or this page's own address as a fallback. */
export function joinLink(session: JoinSession): { url: string; phonesCanReach: boolean } {
  const url = session.join_url ?? `${location.origin}/join/${session.code}`;
  const host = new URL(url).hostname;
  return { url, phonesCanReach: !["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) };
}

/** "K7MPQ2XH" -> "K7MP-Q2XH" */
export const prettyCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export const stopPoll = (pollId: string) => api<Poll>(`/polls/${encodeURIComponent(pollId)}/stop`, { method: "POST" });

/** The server's reason, e.g. "409 Conflict" -> 409. */
export const statusOf = (e: unknown) => Number(/^(\d{3}) /.exec(e instanceof Error ? e.message : "")?.[1] ?? 0);

// ---------- Per-browser preferences (the server keeps the mode too) ----------

function remembered<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice still holds for this visit.
  }
}

const MODES = ["auto_and_suggestions", "suggestions_only", "off"] as const;
const PACES = ["normal", "demo"] as const;
export const rememberedMode = (id: string) => remembered<PollMode>(`live-mode:${id}`, MODES, "auto_and_suggestions");
export const rememberMode = (id: string, mode: PollMode) => remember(`live-mode:${id}`, mode);
// Demo by default (the hackathon demo); a new key so an old "normal" choice is not remembered.
export const rememberedPace = () => remembered<Pace>("live-pace-v2", PACES, "demo");
export const rememberPace = (pace: Pace) => remember("live-pace-v2", pace);

// ---------- The live socket ----------

export type LiveConnection = {
  sendAudio: (pcm: ArrayBuffer) => void;
  send: (message: object) => void;
  close: () => void;
};

/** Why the socket closed, in words for the lecturer, or null for a normal close. */
export function closeReason(code: number): string | null {
  if (code === 1000 || code === 1005) return null;
  if (code === 1008) return "You can only go live on your own lecture. Log in again and retry.";
  if (code === 1011) return "Live captions are not available right now (the speech service did not answer). Polls and Ask now still work.";
  return "The live connection dropped. Press Start again to carry on.";
}

export function connectLive(
  lectureId: string,
  handlers: { onOpen: () => void; onMessage: (m: LiveOut) => void; onClose: (code: number) => void },
): LiveConnection {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${scheme}://${location.host}/api${lecture(lectureId)}/live`);
  ws.binaryType = "arraybuffer";
  ws.onopen = handlers.onOpen;
  ws.onmessage = (e) => {
    if (typeof e.data !== "string") return;
    try {
      handlers.onMessage(JSON.parse(e.data) as LiveOut);
    } catch {
      // Not a LiveOut message: ignored.
    }
  };
  ws.onclose = (e) => handlers.onClose(e.code);
  const open = () => ws.readyState === WebSocket.OPEN;
  return {
    sendAudio: (pcm) => open() && ws.send(pcm),
    send: (message) => open() && ws.send(JSON.stringify(message)),
    close: () => ws.close(1000),
  };
}

// ---------- Live state, built from the socket's messages ----------

export type Card = { suggestion: PollSuggestion; question: CheckInQuestion | null };

export type LiveState = {
  captions: TranscriptSegment[];
  partial: string;
  covered: Set<string>;
  card: Card | null;
  polls: Poll[]; // every poll in this lecture, oldest first
  results: Record<string, PollResult>;
  alerts: Record<string, PollAlert>;
  summaries: Record<string, TopicSummary>;
  extraQuestions: Record<string, CheckInQuestion>; // questions made during class (spoken points)
  captionTotal: number; // finished sentences so far, including ones scrolled out of `captions`
  slideMarks: { at: number; slide: number; auto: boolean }[]; // slide changes, placed among the captions
};

export const emptyLive = (): LiveState => ({
  captions: [],
  partial: "",
  covered: new Set(),
  card: null,
  polls: [],
  results: {},
  alerts: {},
  summaries: {},
  extraQuestions: {},
  captionTotal: 0,
  slideMarks: [],
});

const MAX_CAPTIONS = 60;

const byId = <T>(items: T[], key: (t: T) => string) => Object.fromEntries(items.map((t) => [key(t), t]));

export type LiveAction =
  | { kind: "socket"; message: LiveOut }
  | { kind: "polls"; polls: LivePolls }
  | { kind: "poll"; poll: Poll } // a poll this screen opened or stopped
  | { kind: "card_gone"; suggestionId: string }
  | { kind: "slide"; number: number; auto: boolean }; // the slide changed (by itself, or by the lecturer)

function upsertPoll(polls: Poll[], poll: Poll): Poll[] {
  const i = polls.findIndex((p) => p.id === poll.id);
  if (i === -1) return [...polls, poll];
  const next = polls.slice();
  next[i] = poll;
  return next;
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  if (action.kind === "polls") {
    const { polls, results, alerts, summaries } = action.polls;
    return {
      ...state,
      polls,
      results: byId(results, (r) => r.poll_id),
      alerts: byId(alerts, (a) => a.poll_id),
      summaries: byId(summaries, (s) => s.poll_id),
    };
  }
  if (action.kind === "poll") {
    const card = action.poll.status === "open" ? null : state.card; // a new poll replaces any card
    return { ...state, card, polls: upsertPoll(state.polls, action.poll) };
  }
  if (action.kind === "slide") {
    const mark = { at: state.captionTotal, slide: action.number, auto: action.auto };
    return { ...state, slideMarks: [...state.slideMarks.filter((m) => m.at !== mark.at), mark].slice(-50) };
  }
  if (action.kind === "card_gone") {
    return state.card?.suggestion.id === action.suggestionId ? { ...state, card: null } : state;
  }
  const m = action.message;
  switch (m.type) {
    case "partial":
      return { ...state, partial: m.text };
    case "segment":
      return { ...state, partial: "", captions: [...state.captions, m.segment].slice(-MAX_CAPTIONS), captionTotal: state.captionTotal + 1 };
    case "coverage": {
      if (!m.coverage.fact_ids.length) return state;
      const covered = new Set(state.covered);
      m.coverage.fact_ids.forEach((f) => covered.add(f));
      return { ...state, covered };
    }
    case "suggestion": {
      const extra = m.question ? { ...state.extraQuestions, [m.question.id]: m.question } : state.extraQuestions;
      return { ...state, card: { suggestion: m.suggestion, question: m.question }, extraQuestions: extra };
    }
    case "suggestion_expired":
      return state.card?.suggestion.id === m.suggestion_id ? { ...state, card: null } : state;
    case "poll_opened":
      return { ...state, card: null, polls: upsertPoll(state.polls, m.poll) };
    case "poll_results": {
      const results = { ...state.results, [m.result.poll_id]: m.result };
      // A closed result means the poll is over, even if this screen missed why.
      const polls = m.result.closed
        ? state.polls.map((p) => (p.id === m.result.poll_id && p.status === "open" ? { ...p, status: "closed" as const } : p))
        : state.polls;
      return { ...state, results, polls };
    }
    case "alert":
      return { ...state, alerts: { ...state.alerts, [m.alert.poll_id]: m.alert } };
    case "summary":
      return { ...state, summaries: { ...state.summaries, [m.summary.poll_id]: m.summary } };
    default:
      return state;
  }
}

// ---------- Showing totals ----------

/** A count; null only when the server hides small counts (MIN_GROUP_SIZE). */
export const shown = (n: number | null) => (n === null ? "a few" : String(n));

/** Seconds left until an ISO time, never below 0. */
export const secondsUntil = (iso: string, now: number) => Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
