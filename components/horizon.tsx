// The sun rises as today's list is checked off. Contours stay still between actions.
export function Horizon({ value }: { value: number }) {
  return (
    <svg className="horizon" viewBox="0 0 400 240" aria-hidden="true" preserveAspectRatio="xMaxYMax meet">
      <g fill="none" stroke="currentColor" strokeWidth=".7" opacity=".24">
        {[64, 79, 94, 109, 124].map((r) => (
          <circle key={r} cx="268" cy="124" r={r} />
        ))}
        <path d="M268 0V224M0 124H400" strokeDasharray="2 5" />
      </g>
      <circle className="day-sun" style={{ transform: "translateY(" + -value * 66 + "px)" }} cx="268" cy="145" r="53" fill="currentColor" />
      {Array.from({ length: 3 }, (_, i) => {
        const d = ["M-20 167 Q80 72 208 151 T430 84", "M-20 185 Q80 221 248 160 T430 153", "M-20 206 Q115 121 248 202 T430 179"][i];
        return (
          <g key={i}>
            <path d={d + " V300H-20Z"} fill="#151618" />
            {Array.from({ length: 20 }, (_, j) => (
              <path
                key={j}
                d={d}
                transform={"translate(0 " + j * 5 + ")"}
                fill="none"
                stroke="currentColor"
                strokeWidth=".85"
                opacity={0.83 - j * 0.035}
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}
