import type { Source } from "../shared/contracts";

/** Where an answer comes from. Only shown once the item is finished, since the quote gives the answer away. */
export default function SourceNote({ source }: { source: Source }) {
  const slide = source.kind === "slide";
  return (
    <figure className="source">
      <figcaption className="source-from">
        {slide ? (
          <svg aria-hidden viewBox="0 0 16 16" className="small-icon" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.5" />
            <path d="M8 11.25v2M5.5 13.25h5" strokeLinecap="round" />
          </svg>
        ) : (
          <svg aria-hidden viewBox="0 0 16 16" className="small-icon" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="5.75" y="1.75" width="4.5" height="8" rx="2.25" />
            <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25" strokeLinecap="round" />
          </svg>
        )}
        {slide ? `Slide ${source.ref}` : "Said in the lecture"}
      </figcaption>
      <blockquote className="source-quote">
        {source.quote}
      </blockquote>
    </figure>
  );
}
