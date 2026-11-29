"""Slide parser: a text-based PDF becomes numbered slide text, one slide per page.

The text is untrusted data. It is only extracted here, never interpreted.
"""

import io
import re

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from app.agents.slide_notes import why_hard
from models import Slide

_SPACES = re.compile(r"[ \t ]+")


def _clean(text: str) -> str:
    """Tidy whitespace while keeping one line per line of slide text."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    lines = (_SPACES.sub(" ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


def _keep_layout(text: str) -> str:
    """For code slides: keeps indentation, which carries meaning. Drops blank lines and the
    margin every line shares."""
    lines = [line.rstrip() for line in text.replace("\r", "").replace("\x00", "").split("\n") if line.strip()]
    margin = min((len(line) - len(line.lstrip()) for line in lines), default=0)
    return "\n".join(line[margin:] for line in lines)


def _page_text(page) -> str:
    text = _clean(page.extract_text() or "")
    if why_hard(text) != "code":
        return text
    try:
        return _keep_layout(page.extract_text(extraction_mode="layout") or "") or text
    except Exception:  # layout mode is less forgiving than the plain one
        return text


def parse_slides(pdf: bytes) -> list[Slide]:
    """Return one Slide per page that has text. `number` is the page number in the PDF,
    so hints like "slide 3" match what the lecturer sees. Pages with no text
    (for example image-only slides) are left out.

    Raises ValueError if the bytes are not a readable PDF.
    """
    try:
        reader = PdfReader(io.BytesIO(pdf))
        if reader.is_encrypted:
            reader.decrypt("")
        pages = list(reader.pages)
    except (PdfReadError, ValueError, OSError) as exc:
        raise ValueError(f"Could not read PDF: {exc}") from exc

    texts: list[str] = []
    for page in pages:
        try:
            texts.append(_page_text(page))
        except Exception:  # one broken page should not lose the rest of the deck
            texts.append("")
    texts = _drop_repeated_lines(texts)
    return [Slide(number=n, text=t) for n, t in enumerate(texts, start=1) if t]


_TRAILING_NUMBER = re.compile(r"\s*\d+\s*$")
REPEAT_SHARE = 0.6  # a line on at least this share of pages is a header or footer
MIN_PAGES = 4       # too few pages to tell a footer from a repeated point


def _line_key(line: str) -> str:
    """A footer usually ends in the page number, so "Autumn term 3" and "Autumn term 4" match."""
    return " ".join(_TRAILING_NUMBER.sub("", line).split()).casefold() or "#"


def _drop_repeated_lines(texts: list[str]) -> list[str]:
    """Removes headers and footers that repeat on most pages, such as a module name, an
    attendance code or a bare page number. They are not lecture content and would end up in facts."""
    pages = [t for t in texts if t]
    if len(pages) < MIN_PAGES:
        return texts
    counts: dict[str, int] = {}
    for t in pages:
        for key in {_line_key(line) for line in t.split("\n")}:
            counts[key] = counts.get(key, 0) + 1
    repeated = {k for k, n in counts.items() if n >= REPEAT_SHARE * len(pages)}
    if not repeated:
        return texts
    return ["\n".join(line for line in t.split("\n") if _line_key(line) not in repeated) for t in texts]
