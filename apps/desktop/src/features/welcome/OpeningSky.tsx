import type { CSSProperties } from "react";
import { openingDesktop, openingPortrait } from "./crew-paths";
import blue from "./previews/bot0.png";
import orange from "./previews/bot1.png";
import violet from "./previews/bot2.png";

// Display the same cast while the optional WebGL bundle loads, or if it cannot load.
export function OpeningCrew() {
  return (
    <div className="mates" aria-hidden="true">
      {[blue, orange, violet].map((src, index) => {
        const [x, y, scale] = openingDesktop[index]!;
        const [compactX, compactY, compactScale] = openingPortrait[index]!;
        const style = {
          "--start-x": `${x * 100}vw`,
          "--start-y": `${y * 100}dvh`,
          "--size": scale * 1.06,
          "--compact-x": `${compactX * 100}vw`,
          "--compact-y": `${compactY * 100}dvh`,
          "--compact-size": compactScale * 1.06,
        } as CSSProperties;
        return <img key={src} src={src} alt="" style={style} />;
      })}
    </div>
  );
}

const stars = [
  [14, 35, 22],
  [76, 19, 14],
  [83, 68, 27],
  [32, 74, 13],
  [27, 24, 10],
  [60, 77, 11],
  [7, 61, 8],
  [53, 17, 8],
  [92, 42, 15],
] as const;

export function OpeningSky() {
  return (
    <div className="opening-sky" aria-hidden="true">
      <div className="sky" />
      <div className="clouds" />
      <div className="haze" />
      <div className="orbit">
        <svg viewBox="0 0 840 700" fill="none">
          <g transform="rotate(-22 420 350)">
            <ellipse cx="420" cy="350" rx="396" ry="146" stroke="white" strokeWidth="1.7" />
            <ellipse cx="420" cy="350" rx="412" ry="159" stroke="white" strokeDasharray="3 7" />
            <circle r="5" fill="white">
              <animateMotion
                dur="17s"
                repeatCount="indefinite"
                path="M24 350a396 146 0 1 0 792 0a396 146 0 1 0 -792 0"
              />
            </circle>
          </g>
        </svg>
        {stars.map(([left, top, size], index) => (
          <svg
            key={left}
            className="sparkle"
            viewBox="0 0 24 24"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: size,
              height: size,
              animationDelay: `${-index * 0.47}s`,
            }}
          >
            <path fill="white" d="M12 0Q12 12 24 12Q12 12 12 24Q12 12 0 12Q12 12 12 0" />
          </svg>
        ))}
      </div>
    </div>
  );
}
