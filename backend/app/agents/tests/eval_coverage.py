# Run from the repo root: .venv/bin/python backend/app/agents/tests/eval_coverage.py  (needs GEMINI_API_KEY in .env)
# Compares three ways to match what the lecturer says to slide facts, on hand-written paraphrases
# of three real lectures (fixtures/). Every method only gets the current slide's facts.
#   words      coverage.Matcher: rare-word overlap, no AI
#   embeddings coverage.EmbeddingMatcher: Gemini embeddings; thresholds tuned on the sample deck only
#   llm        coverage.LLMMatcher: one model call per 20-30 s of speech (up to 4 sentences on one slide)
import asyncio, json, sys, time
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
from pydantic import TypeAdapter
from models import Fact, Slide, TranscriptSegment
from app.agents import llm
from app.agents.coverage import EmbeddingMatcher, LLMMatcher, Matcher

F = "backend/app/agents/tests/fixtures/"
decks = json.load(open(F + "coverage_eval_facts.json"))
cases = json.load(open(F + "coverage_eval_sentences.json"))["sentences"]
for d in decks.values():
    d["facts"] = TypeAdapter(list[Fact]).validate_python(d["facts"])
    d["slides"] = TypeAdapter(list[Slide]).validate_python(d["slides"])
seg = lambda i, text: TranscriptSegment(id=f"s{i}", start=i * 7, end=i * 7 + 6, text=text)

# Dev set for tuning embedding thresholds: the sample deck sentences from test_coverage.py.
DEV = [(1, "A port is just a number that identifies which application on the host gets the data.", ["f1"], True),
       (1, "Latency is how long it takes data to get from the sender to the receiver.", ["f3"], True),
       (1, "Throughput, on the other hand, is how much data gets delivered every second.", ["f4"], True),
       (2, "First the client sends a SYN, then the server replies with a SYN-ACK.", ["f6"], True),
       (2, "And only once the handshake is done do we exchange any application data.", ["f10"], True),
       (3, "So HTTP and DNS sit at the application layer, while TCP and UDP are transport.", ["f7"], True),
       (4, "UDP doesn't guarantee delivery, so packets can just get lost.", ["f8"], True),
       (4, "TCP gives you your bytes in order.", ["f9"], True),
       (3, "Let's look at how these protocols compare in practice.", [], True),
       (4, "TCP is really important, you'll use it all the time.", [], True),
       (4, "Remember the exam is on the twelfth of December and coursework is due Friday.", [], False),
       (4, "My cat once unplugged my router during a video call, which was hilarious.", [], False),
       (2, "Office hours are moved to Thursday this week.", [], False)]


def score(preds):
    tp = fp = fn = 0
    topic_ok = blocked = missed_off = 0
    for c, (ids, on) in zip(cases, preds):
        gold, ok = set(c["facts"]), set(c["facts"]) | set(c.get("also_ok", []))
        tp += len(set(ids) & gold); fp += len(set(ids) - ok); fn += len(gold - set(ids))
        topic_ok += on == c["on_topic"]
        blocked += c["on_topic"] and not on
        missed_off += not c["on_topic"] and on
    p = tp / (tp + fp) if tp + fp else 0; r = tp / (tp + fn) if tp + fn else 0
    return {"precision": p, "recall": r, "f1": 2 * p * r / (p + r) if p + r else 0,
            "topic_acc": topic_ok / len(cases), "wrongly_off": blocked, "missed_off": missed_off}


def run_words():
    out, t = [], time.perf_counter()
    m = {k: Matcher(d["facts"], d["slides"]) for k, d in decks.items()}
    for i, c in enumerate(cases):
        cov = m[c["deck"]].match(c["deck"], seg(i, c["text"]), c["slide"])
        ids = [f for f in cov.fact_ids if f in {x.id for x in decks[c["deck"]]["facts"] if x.source.ref == str(c["slide"])}]
        out.append((ids, cov.on_topic))
    return out, (time.perf_counter() - t) / len(cases) * 1000, 0


async def tune_embeddings():
    from app.agents.coverage import _fact_text
    sample_f = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
    sample_s = TypeAdapter(list[Slide]).validate_python(json.load(open("contracts/samples/slides.json")))
    em = EmbeddingMatcher(sample_f, sample_s)
    await em.prepare()
    vecs = await llm.embed([t for _, t, _, _ in DEV])
    best = None
    for cover in [x / 100 for x in range(60, 92, 2)]:
        for topic in [x / 100 for x in range(40, 80, 2)]:
            EmbeddingMatcher.COVER, EmbeddingMatcher.TOPIC = cover, topic
            tp = fp = fn = ok = 0
            for (slide, text, gold, on), v in zip(DEV, vecs):
                c = em._decide("d", seg(0, text), v, slide)
                tp += len(set(c.fact_ids) & set(gold)); fp += len(set(c.fact_ids) - set(gold)); fn += len(set(gold) - set(c.fact_ids))
                ok += c.on_topic == on
            f1 = 2 * tp / (2 * tp + fp + fn) if tp else 0
            key = (f1 + ok / len(DEV), -abs(cover - 0.75))
            if best is None or key > best[0]:
                best = (key, cover, topic)
    EmbeddingMatcher.COVER, EmbeddingMatcher.TOPIC = best[1], best[2]
    return best[1], best[2]


async def run_embeddings():
    ms = {k: EmbeddingMatcher(d["facts"], d["slides"]) for k, d in decks.items()}
    for m in ms.values():
        await m.prepare()
    out = []
    lat = []
    for i, c in enumerate(cases):
        t = time.perf_counter()
        cov = (await ms[c["deck"]].match_many(c["deck"], [seg(i, c["text"])], c["slide"]))[0]
        lat.append(time.perf_counter() - t)
        out.append((cov.fact_ids, cov.on_topic))
    return out, sum(lat) / len(lat) * 1000, len(cases)


async def run_llm():
    chunks, cur = [], []
    for i, c in enumerate(cases):
        if cur and (len(cur) == 4 or (cases[cur[-1]]["deck"], cases[cur[-1]]["slide"]) != (c["deck"], c["slide"])):
            chunks.append(cur); cur = []
        cur.append(i)
    chunks.append(cur)
    ms = {k: LLMMatcher(d["facts"], d["slides"]) for k, d in decks.items()}
    out = [None] * len(cases)
    lat = []
    for ch in chunks:
        c0 = cases[ch[0]]
        for attempt in range(4):  # free tier: pace the calls and wait out per-minute limits
            try:
                t = time.perf_counter()
                covs = await ms[c0["deck"]].match_many(c0["deck"], [seg(i, cases[i]["text"]) for i in ch], c0["slide"])
                lat.append(time.perf_counter() - t)
                break
            except RuntimeError as e:
                if "429" not in str(e) or attempt == 3:
                    raise
                print(f"  (rate limited, waiting 40 s)", flush=True)
                await asyncio.sleep(40)
        await asyncio.sleep(4)
        for i, cov in zip(ch, covs):
            out[i] = (cov.fact_ids, cov.on_topic)
    return out, sum(lat) / len(lat) * 1000, len(chunks)


CACHE = "/tmp/eval_coverage_cache.json" if len(sys.argv) < 2 else sys.argv[1]


async def cached(name, fn):
    import os
    store = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    if name not in store:
        preds, ms, calls = await fn()
        store[name] = [preds, ms, calls]
        json.dump(store, open(CACHE, "w"))
    return tuple(store[name])


async def main():
    results = {}
    results["words"] = run_words()
    async def emb():
        cover, topic = await tune_embeddings()
        print(f"embedding thresholds tuned on the sample deck: cover >= {cover}, on topic >= {topic}")
        return await run_embeddings()
    results["embeddings"] = await cached("embeddings", emb)
    results["llm"] = await cached("llm", run_llm)
    print(f"\n{len(cases)} sentences, {sum(len(c['facts']) for c in cases)} fact mentions, "
          f"{sum(not c['on_topic'] for c in cases)} off-topic\n")
    print(f"{'method':<11} {'precision':>9} {'recall':>7} {'F1':>5} {'topic acc':>9} {'wrongly off':>11} {'missed off':>10} {'ms/decision':>11} {'calls':>5}")
    for name, (preds, ms, calls) in results.items():
        s = score(preds)
        print(f"{name:<11} {s['precision']:>9.2f} {s['recall']:>7.2f} {s['f1']:>5.2f} {s['topic_acc']:>9.2f} "
              f"{s['wrongly_off']:>11} {s['missed_off']:>10} {ms:>11.0f} {calls:>5}")
    print("\nPer sentence (gold | words | embeddings | llm):")
    for i, c in enumerate(cases):
        row = [",".join(results[k][0][i][0]) or "-" for k in results]
        offs = ["" if results[k][0][i][1] else " OFF" for k in results]
        gold = (",".join(c["facts"]) or "-") + ("" if c["on_topic"] else " OFF")
        print(f"  {gold:<18} | " + " | ".join(f"{r}{o}"[:18].ljust(18) for r, o in zip(row, offs)) + f" | {c['text'][:50]}")

asyncio.run(main())
