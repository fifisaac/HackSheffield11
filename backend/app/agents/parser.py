"""Slide parser: a text-based PDF becomes numbered slide text, one slide per page.

The text is untrusted data. It is only extracted here, never interpreted.
"""

import io
import re

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from models import Slide

_SPACES = re.compile(r"[ \t ]+")


def _clean(text: str) -> str:
    """Tidy whitespace while keeping one line per line of slide text."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    lines = (_SPACES.sub(" ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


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

    slides: list[Slide] = []
    for number, page in enumerate(pages, start=1):
        try:
            text = _clean(page.extract_text() or "")
        except Exception:  # one broken page should not lose the rest of the deck
            text = ""
        if text:
            slides.append(Slide(number=number, text=text))
    return slides
