import "@fontsource-variable/caveat/index.css";

const entries = [
  ["Sl. No.", "Student Name", "Class", "Fee (₹)", "Paid", "Balance"],
  ["001", "Aarav Sharma", "VIII", "3,000", "", "3,000"],
  ["002", "Sneha Gupta", "VIII", "3,000", "✓", "—"],
  ["003", "Rohan Patel", "IX", "3,000", "✓", "—"],
  ["004", "Isha Verma", "IX", "3,000", "✓", "—"],
];
const details = [
  ["Student", "Rohan Patel"],
  ["Class", "IX"],
  ["Fee type", "Term Fee"],
  ["Txn ID", "MFD7846512"],
];

export default function RegisterArt() {
  return (
    <svg className="register-art" aria-hidden="true" viewBox="0 0 1000 650">
      <defs>
        <linearGradient id="leaf">
          {[
            "#715137",
            "#c39e75",
            "#e5cba9",
            "#f8ead6",
            "#f1e0c7",
            "#fff3e3",
            "#dec39f",
            "#a18055",
          ].map((color, i) => (
            <stop
              key={color}
              offset={[0, 0.02, 0.065, 0.22, 0.73, 0.92, 0.988, 1][i]}
              stopColor={color}
            />
          ))}
        </linearGradient>
        <linearGradient id="edges">
          <stop stopColor="#322017" />
          <stop offset=".03" stopColor="#967354" />
          <stop offset=".3" stopColor="#efd7ab" />
          <stop offset="1" stopColor="#a77949" />
        </linearGradient>
        <linearGradient id="blue-pen" x2="0" y2="1">
          {[
            "#06153b",
            "#1649aa",
            "#447dd9",
            "#1551b3",
            "#05358f",
            "#00154a",
            "#030c24",
            "#17336b",
          ].map((color, i) => (
            <stop
              key={color}
              offset={[0, 0.095, 0.17, 0.23, 0.44, 0.7, 0.9, 1][i]}
              stopColor={color}
            />
          ))}
        </linearGradient>
        <linearGradient id="chrome" x2="0" y2="1">
          {[
            "#433e36",
            "#c3b6a2",
            "#fffef6",
            "#f7f1df",
            "#625c52",
            "#121821",
            "#0e0d0c",
            "#968b80",
            "#373535",
          ].map((color, i) => (
            <stop
              key={color}
              offset={[0, 0.1, 0.28, 0.37, 0.48, 0.6, 0.8, 0.93, 1][i]}
              stopColor={color}
            />
          ))}
        </linearGradient>
        <linearGradient id="slip" x2="1" y2=".6">
          <stop stopColor="#fff" />
          <stop offset=".68" stopColor="#f8faff" />
          <stop offset="1" stopColor="#e0e6f2" />
        </linearGradient>
        <linearGradient id="paid" x2=".5" y2="1">
          <stop stopColor="#44bd65" />
          <stop offset="1" stopColor="#128535" />
        </linearGradient>
        <pattern
          id="grain"
          width="150"
          height="150"
          patternUnits="userSpaceOnUse"
        >
          <image href="/brand/paper.svg" width="150" height="150" />
        </pattern>
        <pattern
          id="ruled"
          width="650"
          height="41"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M0 40H650"
            stroke="#667594"
            strokeOpacity=".55"
            strokeWidth="1.4"
          />
        </pattern>
        <path
          id="sheet"
          d="M0 26Q16 -4 98 1Q300 9 495 3Q608 -2 630 33L650 650H0Z"
        />
        <clipPath id="paper-cut">
          <use href="#sheet" />
        </clipPath>
      </defs>
      <g transform="translate(-23 197) rotate(-8) skewX(8)">
        <path
          fill="#4a2e20"
          d="M-70 49Q-24 4 27 37Q600 12 656 58L689 670H-70Z"
        />
        <g fill="url(#edges)" stroke="#815936" strokeWidth="1.6">
          {[20, 16, 12, 8, 4].map((n) => (
            <use
              key={n}
              href="#sheet"
              transform={`translate(${n} ${n * 1.55})`}
            />
          ))}
        </g>
        <path fill="url(#edges)" d="M-96 56Q-33 2 4 26V610H-96Z" />
        <use href="#sheet" fill="url(#leaf)" />
        <g clipPath="url(#paper-cut)">
          <path fill="url(#ruled)" d="M0 38H650V650H0Z" />
          <path
            stroke="#bb5148"
            strokeOpacity=".8"
            strokeWidth="1.6"
            d="M100 0V650M105 0V650"
          />
          <path
            stroke="#736150"
            strokeWidth="1.4"
            opacity=".74"
            fill="none"
            d="M28 122H629V327H28ZM308 122V327M388 122V327M471 122V327M531 122V327M28 163H629"
          />
          <g
            fontFamily="Caveat Variable, cursive"
            fontWeight="600"
            fill="#112e68"
          >
            <text x="225" y="75" fontSize="46" transform="rotate(-2 225 75)">
              Fee Register
            </text>
            <path
              fill="none"
              stroke="#132e66"
              strokeWidth="2.4"
              d="M223 82Q309 72 436 76M493 103L604 102"
            />
            <text x="489" y="98" fontSize="24">
              A.Y. 2025–26
            </text>
            {entries.map((row, i) => (
              <g key={i} transform={`translate(0 ${153 + 41 * i})`}>
                {row.map((v, j) => (
                  <text
                    key={j}
                    textAnchor={j === 1 ? "start" : "middle"}
                    x={[66, 116, 347, 430, 502, 580][j]}
                    y={((i + j) % 3) - 1}
                    fontSize={i === 0 ? 23 : 26}
                    transform={
                      j === 1 ? `rotate(${i % 2 ? -1 : 1} 115 0)` : undefined
                    }
                  >
                    {v}
                  </text>
                ))}
              </g>
            ))}
          </g>
          <path
            fill="url(#grain)"
            d="M0 0H680V670H0Z"
            style={{ mixBlendMode: "multiply" }}
          />
        </g>
      </g>
      <g
        transform="translate(238 563) rotate(-15)"
        style={{
          filter:
            "drop-shadow(1px 4px 3px #180f0aa0) drop-shadow(3px 15px 10px #2c180874)",
        }}
      >
        <rect
          width="43"
          height="24"
          x="-23"
          y="-12"
          rx="6"
          fill="url(#chrome)"
        />
        <rect
          width="48"
          height="34"
          x="-6"
          y="-17"
          rx="7"
          fill="url(#chrome)"
        />
        <path
          fill="url(#blue-pen)"
          d="M0-16Q56-22 146-19L149-16L349-14V14L149 16L146 19Q56 22 0 16Z"
        />
        <path
          fill="url(#chrome)"
          d="M143-19h5v38h-5zM346-14q31-1 59 12v4q-28 13-59 12zM405-2h9v4h-9z"
        />
        <path
          stroke="#89baff"
          strokeWidth="2"
          fill="none"
          opacity=".65"
          d="M3-11Q37-14 142-13M151-10L342-9"
        />
        <path
          fill="url(#chrome)"
          stroke="#352f28"
          d="M-4 7Q-15 23 3 23L127 21Q146 16 126 12L6 14Q0 14 2 7Z"
        />
      </g>
      <path
        d="M559 202Q587 136 655 144M641 131L657 144L641 156"
        fill="none"
        stroke="#c9ebff"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g className="receipt-float">
        <g
          transform="translate(707 27) rotate(5)"
          textAnchor="middle"
          fill="#080f21"
        >
          <path
            d="M0 402V22Q0 0 22 0H228Q250 0 250 22V402Q250 420 235 420L225 413L215 420L205 413L195 420L185 413L175 420L165 413L155 420L145 413L135 420L125 413L115 420L105 413L95 420L85 413L75 420L65 413L55 420L45 413L35 420L25 413L15 420Q0 420 0 402"
            fill="url(#slip)"
          />
          <image
            href="/brand/wordmark-light.svg"
            x="45"
            y="23"
            width="160"
            height="25"
          />
          <path
            d="M22 65H228M22 253H228M22 287H228M22 321H228M22 355H228"
            stroke="#cbd4e3"
          />
          <text x="125" y="94" fontWeight="700" fontSize="19">
            Payment Receipt
          </text>
          <circle cx="125" cy="142" r="29" fill="url(#paid)" />
          <path
            d="M112 142l9 9 17-19"
            stroke="white"
            strokeWidth="6"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <text x="125" y="200" fontSize="28" fontWeight="750" fill="#178034">
            Paid
          </text>
          <text x="125" y="239" fontSize="37" fontWeight="800">
            ₹3,000
          </text>
          {details.map(([key, value], i) => (
            <g
              key={key}
              fontSize="15.5"
              transform={`translate(0 ${277 + i * 34})`}
            >
              <text textAnchor="start" x="24">
                {key}
              </text>
              <text textAnchor="end" x="226" fontWeight="650">
                {value}
              </text>
            </g>
          ))}
          <path
            d="M198-17l4-27m10 28 16-24m-2 35 24-11"
            stroke="#96e7a2"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}
