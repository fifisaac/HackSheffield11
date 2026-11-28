import type { Source } from "../shared/contracts";

/** Where an answer comes from. Only shown once the item is finished, since the quote gives the answer away. */
export default function SourceNote({ source }: { source: Source }) {
  const where = source.kind === "slide" ? `Slide ${source.ref}` : "The lecturer said";
  return (
    <figure className="mt-2 border-l-2 border-slate-300 pl-2 text-xs text-slate-500">
      <figcaption className="font-medium">{where}</figcaption>
      <blockquote className="whitespace-pre-line">“{source.quote}”</blockquote>
    </figure>
  );
}
