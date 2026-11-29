// Draws the app icons and the link-preview image into public/.
// Everything is hand-drawn SVG rendered to PNG by headless Chrome.
// Run with: node scripts/make-icons.mjs   (needs Google Chrome installed)
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CHROME =
  process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = resolve("public");

const INK = "#1f2b2e";
const PAPER = "#f6f1e4";

// A galloping horse and jockey facing right, in a 220x160 box.
// Silk colours come from --silk / --silk-2 so each horse can differ.
const horse = (id, num) => `
<symbol id="${id}" viewBox="0 0 220 160">
  <g stroke-linecap="round" stroke-linejoin="round">
    <!-- tail -->
    <path d="M64 66 C46 56 28 60 12 78 C30 72 44 74 62 80 Z" fill="${INK}"/>
    <!-- far legs -->
    <path d="M132 84 L150 106 L172 110" fill="none" stroke="#5e3119" stroke-width="9"/>
    <path d="M84 86 L70 108 L46 118" fill="none" stroke="#5e3119" stroke-width="9"/>
    <path d="M172 110 l7 1" stroke="${INK}" stroke-width="9"/>
    <path d="M46 118 l-6 3" stroke="${INK}" stroke-width="9"/>
    <!-- body, neck, head -->
    <path d="M60 72 C58 56 80 50 106 52 C126 53 136 52 142 48 C150 40 158 30 164 22
             C170 14 182 16 188 26 L203 44 C207 51 199 57 192 53 L178 46
             C170 56 160 70 152 80 C146 90 132 94 112 94 C86 95 62 92 60 72 Z" fill="#8a4b2a"/>
    <!-- belly shade -->
    <path d="M70 86 C90 94 124 95 146 86 C136 93 120 95 108 95 C90 95 76 93 70 86 Z" fill="#6e3a1f"/>
    <!-- near legs -->
    <path d="M140 82 L160 100 L184 98" fill="none" stroke="#8a4b2a" stroke-width="10"/>
    <path d="M74 84 L56 102 L32 108" fill="none" stroke="#8a4b2a" stroke-width="10"/>
    <path d="M184 98 l7 -1" stroke="${INK}" stroke-width="10"/>
    <path d="M32 108 l-7 1" stroke="${INK}" stroke-width="10"/>
    <!-- ear, mane, eye, blaze, nostril -->
    <path d="M166 22 L167 8 L176 20 Z" fill="#6e3a1f"/>
    <path d="M168 20 C158 26 148 38 138 52" fill="none" stroke="${INK}" stroke-width="7"/>
    <circle cx="181" cy="30" r="2.6" fill="${INK}"/>
    <path d="M186 26 L200 44" stroke="${PAPER}" stroke-width="3"/>
    <circle cx="198" cy="50" r="1.6" fill="${INK}"/>
    <!-- saddle cloth with number -->
    <path d="M78 53 L108 52 L106 76 L80 77 Z" fill="${PAPER}" stroke="var(--silk)" stroke-width="3"/>
    <text x="92" y="71" font-family="Righteous, Rockwell, Georgia, serif" font-size="17"
          text-anchor="middle" fill="${INK}">${num}</text>
    <!-- jockey: leg, torso, arm, head -->
    <path d="M104 42 L120 52 L112 66" fill="none" stroke="${PAPER}" stroke-width="9"/>
    <path d="M112 66 l-2 5" stroke="${INK}" stroke-width="9"/>
    <path d="M100 42 L124 28" stroke="var(--silk)" stroke-width="16"/>
    <path d="M108 37 L116 32" stroke="var(--silk-2)" stroke-width="6"/>
    <path d="M124 30 L140 40 L150 42" fill="none" stroke="var(--silk)" stroke-width="7"/>
    <path d="M150 42 L193 50" stroke="${INK}" stroke-width="1.6"/>
    <circle cx="151" cy="42" r="3.5" fill="${PAPER}"/>
    <circle cx="134" cy="20" r="8" fill="#e8b98f"/>
    <path d="M125 20 A9 9 0 0 1 143 18 L146 19 L126 22 Z" fill="var(--silk-2)"/>
  </g>
</symbol>`;

// Sky, rail and striped turf like the game's track.
function track(w, h, top) {
  const stripe = Math.max(8, Math.round((h - top) / 5));
  const rail = Math.max(3, Math.round(h / 60));
  let s = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0.4" stop-color="#a9c8bd"/><stop offset="1" stop-color="#93b8ab"/></linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#sky)"/>`;
  for (let i = 0, y = top; y < h; i++, y += stripe)
    s += `<rect y="${y}" width="${w}" height="${stripe}" fill="${i % 2 ? "#679c4c" : "#6fa553"}"/>`;
  for (let x = rail * 3; x < w; x += rail * 12)
    s += `<rect x="${x}" y="${top - rail * 5}" width="${rail}" height="${rail * 5}" fill="${PAPER}"/>`;
  s += `<rect y="${top - rail}" width="${w}" height="${rail}" fill="${PAPER}"/>`;
  return s;
}

const useHorse = (id, x, y, w, silk, silk2) =>
  `<use href="#${id}" x="${x}" y="${y}" width="${w}" height="${(w * 160) / 220}"
        style="--silk:${silk};--silk-2:${silk2}"/>`;

function iconSvg(size, scale) {
  const w = size * scale;
  const h = (w * 160) / 220;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    ${horse("h", 1)}${track(size, size, Math.round(size * 0.76))}
    ${useHorse("h", size / 2 - (w * 106) / 220, size * 0.86 - h * 0.76, w, "#c8442f", "#e3a92b")}</svg>`;
}

function shareSvg() {
  // [x, y, width, silk, cap, saddle number] — colours from the game's horses.
  const field = [
    [70, 353, 330, "#2f5d8a", PAPER, 3],
    [430, 325, 380, "#c8442f", "#e3a92b", 1],
    [830, 353, 330, "#3f7d4a", PAPER, 5],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    ${track(1200, 630, 500)}
    ${field.map(([, , , , , n]) => horse("h" + n, n)).join("")}
    ${field.map(([x, y, w, s1, s2, n]) => useHorse("h" + n, x, y, w, s1, s2)).join("")}
    <g font-family="Righteous, Rockwell, Georgia, serif" font-size="150" text-anchor="middle">
      <text x="600" y="190" fill="${INK}">HORSE RACE</text>
      <text x="600" y="182" fill="${INK}">HORSE RACE</text>
      <text x="600" y="176" fill="#c8442f">HORSE RACE</text>
    </g>
    <text x="600" y="262" text-anchor="middle" font-size="40" fill="${INK}"
      font-family="'Josefin Sans', system-ui, sans-serif" font-weight="600">Bet on six horses with friends, then race them</text>
  </svg>`;
}

const page = (svg) => `<!doctype html><html><head>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans:wght@600&family=Righteous&display=block">
<style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`;

const dir = mkdtempSync(join(tmpdir(), "icons-"));
function render(name, svg, w, h) {
  const html = join(dir, name + ".html");
  writeFileSync(html, page(svg));
  execFileSync(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
    `--window-size=${w},${h}`, "--virtual-time-budget=5000",
    `--screenshot=${join(OUT, name)}`, `file://${html}`,
  ], { stdio: "ignore" });
  console.log("wrote public/" + name);
}

render("apple-touch-icon.png", iconSvg(180, 1.08), 180, 180);
render("icon-192.png", iconSvg(192, 1.08), 192, 192);
render("icon-512.png", iconSvg(512, 1.08), 512, 512);
render("icon-maskable-512.png", iconSvg(512, 0.8), 512, 512);
render("favicon-32.png", iconSvg(32, 1.08), 32, 32);
render("og-image.png", shareSvg(), 1200, 630);
rmSync(dir, { recursive: true });
