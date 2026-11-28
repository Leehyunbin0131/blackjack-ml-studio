import { useId } from "react";
import { motion } from "framer-motion";
import type { CardView, Rank, Suit } from "../../api/types";

// Original SVG card art, viewBox 100×140 (5:7).
const SUIT_PATHS: Record<Suit, string> = {
  H: "M50 88 C20 65 2 45 12 25 C20 9 42 8 50 26 C58 8 80 9 88 25 C98 45 80 65 50 88 Z",
  D: "M50 4 L86 50 L50 96 L14 50 Z",
  S: "M50 6 C62 26 92 40 90 62 C88 78 68 82 56 70 C58 80 62 88 68 94 L32 94 C38 88 42 80 44 70 C32 82 12 78 10 62 C8 40 38 26 50 6 Z",
  C: "M33 30 a17 17 0 1 0 34 0 a17 17 0 1 0 -34 0 Z M11 60 a18 18 0 1 0 36 0 a18 18 0 1 0 -36 0 Z M53 60 a18 18 0 1 0 36 0 a18 18 0 1 0 -36 0 Z M46 46 C46 70 40 86 30 95 L70 95 C60 86 54 70 54 46 Z",
};

export const isRed = (s: Suit) => s === "H" || s === "D";
export const suitColor = (s: Suit) => (isRed(s) ? "var(--color-suit-red)" : "var(--color-suit-black)");
export const SUIT_CHAR: Record<Suit, string> = { S: "♠", H: "♥", D: "♦", C: "♣" };

export function SuitGlyph({ suit, x, y, size, flip, fill }: { suit: Suit; x: number; y: number; size: number; flip?: boolean; fill?: string }) {
  const s = size / 100;
  return (
    <path d={SUIT_PATHS[suit]} fill={fill ?? suitColor(suit)}
      transform={`translate(${x} ${y}) ${flip ? "rotate(180)" : ""} scale(${s}) translate(-50 -50)`} />
  );
}

const C1 = 30, C2 = 50, C3 = 70;
const PIPS: Record<string, [number, number][]> = {
  "2": [[C2, 30], [C2, 110]],
  "3": [[C2, 30], [C2, 70], [C2, 110]],
  "4": [[C1, 30], [C3, 30], [C1, 110], [C3, 110]],
  "5": [[C1, 30], [C3, 30], [C2, 70], [C1, 110], [C3, 110]],
  "6": [[C1, 30], [C3, 30], [C1, 70], [C3, 70], [C1, 110], [C3, 110]],
  "7": [[C1, 30], [C3, 30], [C2, 50], [C1, 70], [C3, 70], [C1, 110], [C3, 110]],
  "8": [[C1, 30], [C3, 30], [C2, 50], [C1, 70], [C3, 70], [C2, 90], [C1, 110], [C3, 110]],
  "9": [[C1, 30], [C3, 30], [C1, 56.7], [C3, 56.7], [C2, 70], [C1, 83.3], [C3, 83.3], [C1, 110], [C3, 110]],
  "10": [[C1, 30], [C3, 30], [C2, 43], [C1, 56.7], [C3, 56.7], [C1, 83.3], [C3, 83.3], [C2, 97], [C1, 110], [C3, 110]],
};

function CardFace({ rank, suit, uid }: { rank: Rank; suit: Suit; uid: string }) {
  const color = suitColor(suit);
  const face = rank === "J" || rank === "Q" || rank === "K";
  const ace = rank === "A";
  return (
    <svg viewBox="0 0 100 140" className="block h-full w-full" aria-label={`${rank}${SUIT_CHAR[suit]}`}>
      <defs>
        <linearGradient id={`iv-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFDF7" />
          <stop offset="1" stopColor="#F3EDDC" />
        </linearGradient>
        <linearGradient id={`gd-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F5DE8A" />
          <stop offset="0.5" stopColor="#D4AF37" />
          <stop offset="1" stopColor="#9C7A22" />
        </linearGradient>
        <pattern id={`lat-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill={isRed(suit) ? "#FBEFEF" : "#EEF0F4"} />
          <path d="M0 0 L0 8 M0 0 L8 0" stroke={color} strokeOpacity="0.18" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x="0.75" y="0.75" width="98.5" height="138.5" rx="7" fill={`url(#iv-${uid})`} stroke="#CFC6AE" strokeWidth="1.5" />
      {/* corner indices */}
      <g fill={color} fontFamily="Playfair Display, Georgia, serif" fontWeight="700" textAnchor="middle">
        <text x="11" y="19" fontSize={rank === "10" ? 13 : 16} letterSpacing={rank === "10" ? -1 : 0}>{rank}</text>
        <SuitGlyph suit={suit} x={11} y={28} size={10} />
        <g transform="rotate(180 50 70)">
          <text x="11" y="19" fontSize={rank === "10" ? 13 : 16} letterSpacing={rank === "10" ? -1 : 0}>{rank}</text>
          <SuitGlyph suit={suit} x={11} y={28} size={10} />
        </g>
      </g>
      {PIPS[rank]?.map(([x, y], i) => <SuitGlyph key={i} suit={suit} x={x} y={y} size={17} flip={y > 72} />)}
      {ace && (
        <g>
          <circle cx="50" cy="70" r="29" fill="none" stroke={`url(#gd-${uid})`} strokeWidth="2.2" />
          <circle cx="50" cy="70" r="25" fill="none" stroke={`url(#gd-${uid})`} strokeWidth="0.8" strokeDasharray="2 2" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <path key={a} d="M50 38 L52.5 42 L50 46 L47.5 42 Z" fill={`url(#gd-${uid})`} transform={`rotate(${a} 50 70)`} />
          ))}
          <SuitGlyph suit={suit} x={50} y={70} size={suit === "S" ? 36 : 30} />
        </g>
      )}
      {face && (
        <g>
          <rect x="20" y="24" width="60" height="92" rx="3" fill={`url(#lat-${uid})`} stroke={`url(#gd-${uid})`} strokeWidth="2.4" />
          <rect x="24" y="28" width="52" height="84" rx="2" fill="none" stroke={`url(#gd-${uid})`} strokeWidth="0.8" />
          {/* corner rosettes */}
          {[[24, 28], [76, 28], [24, 112], [76, 112]].map(([x, y], i) => (
            <path key={i} d={`M${x} ${y - 3} L${x + 3} ${y} L${x} ${y + 3} L${x - 3} ${y} Z`} fill={`url(#gd-${uid})`} />
          ))}
          {/* monogram medallion */}
          <ellipse cx="50" cy="70" rx="20" ry="27" fill="#FFFDF7" stroke={`url(#gd-${uid})`} strokeWidth="1.8" />
          <ellipse cx="50" cy="70" rx="16.5" ry="23.5" fill="none" stroke={color} strokeOpacity="0.35" strokeWidth="0.7" />
          {/* crown */}
          <g transform="translate(50 52)" fill={`url(#gd-${uid})`} stroke="#8B6B1C" strokeWidth="0.4">
            {rank === "K" && <path d="M-10 4 L-10 -3 L-5 1 L0 -7 L5 1 L10 -3 L10 4 Z" />}
            {rank === "Q" && <path d="M-9 4 L-8 -2 L-4 1.5 L0 -5 L4 1.5 L8 -2 L9 4 Z" />}
            {rank === "J" && <path d="M-8 4 L-8 -1 L-3 1 L0 -3 L3 1 L8 -1 L8 4 Z" />}
            <circle cx="0" cy={rank === "K" ? -7.5 : rank === "Q" ? -5.5 : -3.5} r="1.3" />
            <rect x="-10" y="4" width="20" height="2" rx="0.6" />
          </g>
          <text x="50" y="82" textAnchor="middle" fontFamily="Playfair Display, Georgia, serif" fontWeight="900" fontSize="26" fill={color}>{rank}</text>
          <SuitGlyph suit={suit} x={50} y={92} size={9} />
          <SuitGlyph suit={suit} x={33} y={36} size={9} />
          <SuitGlyph suit={suit} x={67} y={104} size={9} flip />
        </g>
      )}
    </svg>
  );
}

export function CardBack({ uid }: { uid?: string }) {
  const rid = useId().replace(/:/g, "");
  const id = uid ?? rid;
  return (
    <svg viewBox="0 0 100 140" className="block h-full w-full" aria-label="카드 뒷면">
      <defs>
        <pattern id={`hatch-${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="#6E1423" />
          <path d="M0 0 L0 6 M0 0 L6 0" stroke="#A33A4A" strokeWidth="1.1" />
        </pattern>
        <radialGradient id={`vig-${id}`} cx="0.5" cy="0.5" r="0.7">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.45" />
        </radialGradient>
      </defs>
      <rect x="0.75" y="0.75" width="98.5" height="138.5" rx="7" fill="#FBF8F0" stroke="#CFC6AE" strokeWidth="1.5" />
      <rect x="6" y="6" width="88" height="128" rx="4" fill={`url(#hatch-${id})`} />
      <rect x="6" y="6" width="88" height="128" rx="4" fill={`url(#vig-${id})`} />
      <rect x="6" y="6" width="88" height="128" rx="4" fill="none" stroke="#D4AF37" strokeWidth="2" />
      <rect x="10" y="10" width="80" height="120" rx="3" fill="none" stroke="#D4AF37" strokeWidth="0.7" strokeDasharray="1.5 1.5" />
      <g transform="translate(50 70)">
        <path d="M0 -20 L14 0 L0 20 L-14 0 Z" fill="#4A0D18" stroke="#D4AF37" strokeWidth="1.5" />
        <path d="M0 -12 L8 0 L0 12 L-8 0 Z" fill="none" stroke="#F5DE8A" strokeWidth="0.8" />
        <circle r="2.5" fill="#D4AF37" />
      </g>
    </svg>
  );
}

/**
 * A card that flips in true 3D. Keyed by stable card id: when `hidden` turns false the same element
 * rotates Y 180→0 after `flipDelay` seconds. `mountHidden` makes a card that mounts already revealed (dealt and
 * revealed in the same response, e.g. an opening natural) start face-down so the flip still plays.
 */
export function PlayingCard({ card, width = 88, flipDelay = 0, mountHidden = false, className = "" }: {
  card: CardView; width?: number; flipDelay?: number; mountHidden?: boolean; className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  return (
    <div className={`card-3d ${className}`} style={{ width, height: width * 1.4 }}>
      <motion.div className="relative h-full w-full" style={{ transformStyle: "preserve-3d" }}
        initial={mountHidden ? { rotateY: 180 } : false} animate={{ rotateY: card.hidden ? 180 : 0 }}
        transition={{ delay: flipDelay, duration: 0.55, ease: [0.3, 0.7, 0.3, 1] }}>
        <div className="backface-hidden absolute inset-0 rounded-[7%] shadow-[0_8px_18px_-6px_rgba(0,0,0,0.7)]">
          {!card.hidden && <CardFace rank={card.rank} suit={card.suit} uid={uid} />}
        </div>
        <div className="backface-hidden absolute inset-0 rounded-[7%] shadow-[0_8px_18px_-6px_rgba(0,0,0,0.7)]" style={{ transform: "rotateY(180deg)" }}>
          <CardBack uid={`b${uid}`} />
        </div>
      </motion.div>
    </div>
  );
}
