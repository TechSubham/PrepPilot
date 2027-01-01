// A layered landscape for the workspace. The balloon moves independently of the ridges.
export function Summit() {
  return (
    <svg
      aria-hidden="true"
      className="summit"
      viewBox="0 0 660 250"
      fill="none"
      preserveAspectRatio="xMaxYMax meet"
    >
      <defs>
        <linearGradient id="valley" x2="0" y2="1">
          <stop stopColor="#d48b63" />
          <stop offset="1" stopColor="#f4c099" />
        </linearGradient>
        <linearGradient id="silk" x2="1" y2=".2">
          <stop stopColor="#f5af76" />
          <stop offset=".5" stopColor="#cb6842" />
          <stop offset="1" stopColor="#a0442e" />
        </linearGradient>
        <path
          id="pine"
          d="M0 0l-6 16h3l-6 12h4l-8 14H13L5 28h4L3 16h3ZM-1 40h2v8h-2Z"
        />
        <g id="grove">
          <use href="#pine" x="0" y="15" />
          <use href="#pine" x="15" />
          <use href="#pine" x="33" y="10" />
        </g>
        <path
          id="birds"
          d="M0 0q5 -3 10 4q4 -8 12 -7M31 -14q3 -2 7 3q4 -6 9 -4"
          stroke="#85472f"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </defs>
      <circle cx="342" cy="153" r="94" fill="#ffe3ac" />
      <circle cx="342" cy="153" r="85" fill="#fff3ce" />
      <path
        d="M150 121h147c-5-6-14-9-26-8-3-11-12-14-24-10-13-21-46-16-50 5-12-4-22 1-24 6-12 0-18 2-23 7ZM528 86h156V62c-18-8-30-1-38 7-10-14-37-12-46 6-11-4-21-1-24 5-23-1-37 1-48 6Z"
        fill="#fffae9"
        opacity=".78"
      />
      <use href="#birds" x="263" y="72" />
      <use href="#birds" x="539" y="112" />
      <path
        d="M0 203Q122 169 203 150T310 143L372 114 410 134 475 107 552 144 660 75V250H0"
        fill="#ecc098"
      />
      <path
        d="M75 220L225 140 265 157 318 132 365 157 436 137 532 174 660 151V250H0"
        fill="#de9e79"
      />
      <path
        d="M138 190L225 140 246 160 220 151 207 164 199 161ZM339 130l33-16 38 20-30-7-8-6-7 8-9-2Z"
        fill="#f8debd"
      />
      <path
        d="M0 218Q115 171 230 175T355 186Q434 155 514 161T660 127V250H0"
        fill="url(#valley)"
      />
      <path
        d="M356 186Q412 195 344 201T274 226Q315 251 385 250H493Q393 239 367 219T382 201Q421 192 356 186"
        fill="#ffdfad"
      />
      <path d="M325 204Q450 235 660 108V250H453Z" fill="#bb714f" />
      <g fill="#99553f">
        <use href="#grove" transform="translate(552 147) scale(.64)" />
        <use href="#grove" transform="translate(591 114) scale(.96)" />
        <use href="#pine" x="577" y="132" />
        <use href="#grove" transform="translate(647 136) scale(.6)" />
        <path d="M277 240Q365 194 476 195T660 133V250H256Z" />
      </g>
      <path d="M0 185Q148 167 240 204T493 250H0Z" fill="#c38161" />
      <g fill="#693e32">
        <use href="#grove" transform="translate(467 200) scale(.75)" />
        <use href="#grove" transform="translate(531 173) scale(1.1)" />
        <use href="#grove" transform="translate(599 166) scale(.9)" />
        <use href="#pine" transform="translate(644 100) scale(1.9)" />
        <path d="M318 250Q420 240 493 214T604 186L660 147V250Z" />
      </g>
      <g transform="translate(394 26)">
        <g className="float">
          <path
            d="M34 90l5 16h13l5-16m-14 1 2 15"
            stroke="#7b4332"
            strokeWidth="1.4"
          />
          <path
            d="M34 91C31 79 0 63 0 39 0-14 91-14 91 39c0 24-31 40-34 52Z"
            fill="url(#silk)"
          />
          <path
            d="M34 91C31 79 10 62 10 39 10 14 26 0 45 0 29 5 24 20 24 39c0 26 15 45 15 52ZM52 91c2-13 15-28 15-52C67 19 59 2 45 0c25 0 36 19 36 39 0 24-22 44-24 52Z"
            fill="#ffdfa3"
          />
          <path
            d="M44 91C44 73 36 59 36 39 36 17 41 1 45 0c7 3 10 21 10 39 0 23-7 40-7 52Z"
            fill="#fff1cc"
          />
          <path d="M34 89h23v5H34ZM37 104h17l-2 10H39Z" fill="#62372a" />
          <path d="M38 106h15" stroke="#e69a5d" strokeWidth="2" />
        </g>
      </g>
    </svg>
  );
}
