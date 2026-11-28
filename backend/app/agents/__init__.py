"""Person A's area. These signatures are the agreed interface (see CLAUDE.md)."""

from app.agents.coverage import LiveCoverage, Matcher, match_segment
from app.agents.extractor import extract_facts
from app.agents.parser import parse_slides
from app.agents.question_prep import prepare_questions, prepare_spoken_question
from app.agents.reviewer import review_facts
from app.agents.speech import spoken_facts, transcribe
from app.agents.timing import Timing

__all__ = ["parse_slides", "extract_facts", "review_facts", "transcribe", "spoken_facts", "prepare_questions", "prepare_spoken_question", "match_segment", "Matcher", "LiveCoverage", "Timing"]
