export function ArcText({ text = "BLACKJACK PAYS 3 TO 2 · DEALER MUST STAND ON 17 · DOUBLE ON ANY TWO CARDS" }: { text?: string }) {
  return (
    <svg viewBox="0 0 1000 230" className="pointer-events-none w-full select-none" aria-label={text}>
      <defs>
        <path id="arc-legend" d="M 60 30 Q 500 290 940 30" fill="none" />
      </defs>
      <path d="M 30 22 Q 500 318 970 22" fill="none" stroke="#D4AF37" strokeOpacity="0.55" strokeWidth="1.6" />
      <path d="M 95 50 Q 500 262 905 50" fill="none" stroke="#D4AF37" strokeOpacity="0.3" strokeWidth="1" />
      <text fill="#E8C766" fontFamily="Playfair Display, Georgia, serif" fontWeight="700" fontSize="25" letterSpacing="0.2em"
        style={{ filter: "drop-shadow(0 1px 1px rgba(0,0,0,.6))" }}>
        <textPath href="#arc-legend" startOffset="50%" textAnchor="middle">{text}</textPath>
      </text>
    </svg>
  );
}
