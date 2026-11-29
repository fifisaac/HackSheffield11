import type { GameType } from "../shared/contracts";

/** A small line icon for each game type. Decorative: the game's name is always shown beside it. */
export function GameIcon({ type, className = "game-icon" }: { type: GameType; className?: string }) {
  const common = {
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true,
  };
  switch (type) {
    case "crossword":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="4.5" height="4.5" rx="1" />
          <rect x="7.75" y="3" width="4.5" height="4.5" rx="1" />
          <rect x="12.5" y="3" width="4.5" height="4.5" rx="1" />
          <rect x="7.75" y="7.75" width="4.5" height="4.5" rx="1" />
          <rect x="7.75" y="12.5" width="4.5" height="4.5" rx="1" />
        </svg>
      );
    case "odd_one_out":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="2.5" />
          <circle cx="14" cy="6" r="2.5" />
          <circle cx="6" cy="14" r="2.5" />
          <rect x="11.5" y="11.5" width="5" height="5" rx="1" />
        </svg>
      );
    case "sequence":
      return (
        <svg {...common}>
          <circle cx="4.5" cy="5" r="1.5" />
          <circle cx="4.5" cy="10" r="1.5" />
          <circle cx="4.5" cy="15" r="1.5" />
          <path d="M8.5 5h8.5M8.5 10h6M8.5 15h7.5" />
        </svg>
      );
    case "true_false":
      return (
        <svg {...common}>
          <path d="M2.75 6.5l2 2 3.5-4" />
          <path d="M12 3.5l4.5 4.5M16.5 3.5L12 8" />
          <path d="M3 13.5h14M3 16.5h9" />
        </svg>
      );
  }
}
