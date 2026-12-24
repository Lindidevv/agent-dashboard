// The sun rises calmly over layered botanical hills as today's list is checked off.
export function Horizon({ value }: { value: number }) {
  return (
    <svg className="horizon" viewBox="0 0 400 240" aria-hidden="true" preserveAspectRatio="xMaxYMax meet">
      <g fill="none" stroke="currentColor" strokeWidth=".75" opacity=".24">
        {[64, 80, 96, 112, 128].map((r, idx) => (
          <circle key={r} cx="268" cy="124" r={r} strokeDasharray={idx % 2 === 1 ? "2 6" : undefined} />
        ))}
        <path d="M268 0V224M0 124H400" strokeDasharray="2 6" opacity=".65" />
      </g>
      <circle
        className="day-sun"
        style={{ transform: `translateY(${-value * 64}px)` }}
        cx="268"
        cy="146"
        r="51"
        fill="currentColor"
      />
      {Array.from({ length: 3 }, (_, i) => {
        const d = [
          "M-20 167 Q80 74 208 151 T430 86",
          "M-20 186 Q80 220 248 160 T430 153",
          "M-20 207 Q115 123 248 202 T430 180",
        ][i];
        const valleyFill = ["#1b2217", "#181e15", "#161b13"][i];
        return (
          <g key={i}>
            <path d={`${d} V300H-20Z`} fill={valleyFill} />
            {Array.from({ length: 18 }, (_, j) => (
              <path
                key={j}
                d={d}
                transform={`translate(0 ${j * 5.2})`}
                fill="none"
                stroke={i === 1 ? "#96b885" : "currentColor"}
                strokeWidth=".85"
                opacity={Math.max(0.08, 0.74 - j * 0.036)}
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}
