import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";

/**
 * Draws the photos of the `photo-understanding` cases (cases/photo-understanding.ts): flat synthetic garments, yogurt cups and water
 * bottles, plus copies of committed photos. Local drawing only, no model call. Run: `pnpm exec tsx evals/scripts/draw-understanding-fixtures.ts`.
 */

const images = resolve(import.meta.dirname, "../fixtures/images");
const size = 800;

const colors = { Negro: "#1c1c1e", Blanco: "#fbfbf8", Rojo: "#c4262e" } as const;
type Color = keyof typeof colors;

/** The print that tells one model from another; drawn in a tone that reads on any garment color. */
const prints = {
  sol: `<circle cx="400" cy="380" r="55"/>${Array.from({ length: 8 }, (_, index) => `<rect x="394" y="285" width="12" height="28" transform="rotate(${index * 45} 400 380)"/>`).join("")}`,
  luna: `<path d="M430 310a75 75 0 1 0 0 140a95 95 0 0 1 0-140z"/>`,
  ola: `<path d="M300 390q50-60 100 0t100 0v30q-50 60-100 0t-100 0z"/>`,
  rayo: `<path d="M425 290l-80 110h45l-20 90 85-115h-48z"/>`,
  monte: `<path d="M290 450l75-130 40 65 30-40 75 105z"/>`,
  nube: `<path d="M335 420a40 40 0 0 1 8-79a62 62 0 0 1 116 2a40 40 0 0 1 6 77z"/>`,
  estrella: `<path d="M400 295l24 62 66 4-51 42 17 64-56-36-56 36 17-64-51-42 66-4z"/>`,
} as const;
type Print = keyof typeof prints;

const svg = (body: string, background: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${background}"/>${body}</svg>`;

const tee = (color: Color, print: Print) => `<path d="M400 150q45 0 65-25l115 45 75 130-85 50-40-55v370H270V295l-40 55-85-50 75-130 115-45q20 25 65 25z" fill="${colors[color]}" stroke="#55555a" stroke-width="4"/>
<g fill="${color === "Blanco" ? "#d9822b" : "#f2c14e"}">${prints[print]}</g>`;

const words = (x: number, y: number, fontSize: number, fill: string, text: string) =>
  `<text x="${x}" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="bold" text-anchor="middle" fill="${fill}">${text}</text>`;

const yogurt = (flavor: string, tone: string) => `<path d="M270 250h260l-35 420H305z" fill="#fbfbf8" stroke="#55555a" stroke-width="4"/>
<rect x="255" y="215" width="290" height="40" rx="10" fill="${tone}"/><path d="M283 370h234l-14 170H297z" fill="${tone}"/>
${words(400, 335, 34, "#1c1c1e", "YOGURT GRIEGO")}${words(400, 455, 52, "#ffffff", flavor)}${words(400, 610, 40, "#1c1c1e", "500 ml")}`;

const bottle = (capacity: string, top: number) => `<rect x="365" y="${top - 75}" width="70" height="45" rx="6" fill="#1f6fb2"/>
<path d="M370 ${top - 30}h60v40q70 35 70 100v${590 - top}q0 30-30 30H330q-30 0-30-30V${top + 110}q0-65 70-100z" fill="#cfe8f7" stroke="#4a7fa5" stroke-width="4"/>
<rect x="300" y="420" width="200" height="140" fill="#1f6fb2"/>${words(400, 470, 17, "#ffffff", "AGUA DE MANANTIAL")}${words(400, 530, 46, "#ffffff", capacity)}`;

const save = (file: string, markup: string) => sharp(Buffer.from(markup)).jpeg({ quality: 88 }).toFile(resolve(images, file));

/** The seller's catalog photo: straight, on a plain studio background. */
const catalogShot = (body: string) => svg(body, "#ebe8e2");
/** The buyer's photo of the same thing: another background, slightly turned. */
const buyerShot = (body: string, extra = "") => svg(`<rect y="640" width="800" height="160" fill="#a98f6f"/><g transform="translate(40 34) scale(0.9) rotate(-4 400 400)">${body}</g>${extra}`, "#d6cfc2");

const catalogGarments: readonly (readonly [string, Color, Print])[] = [
  ["polo-sol", "Negro", "sol"], ["polo-luna-negro", "Negro", "luna"], ["polo-luna-blanco", "Blanco", "luna"], ["polo-ola", "Negro", "ola"],
  ["polo-rayo-negro", "Negro", "rayo"], ["polo-rayo-rojo", "Rojo", "rayo"], ["polo-monte", "Negro", "monte"], ["polo-nube-negro", "Negro", "nube"],
  ["polo-nube-blanco", "Blanco", "nube"], ["polo-estrella-blanco", "Blanco", "estrella"],
];
for (const [name, color, print] of catalogGarments) await save(`catalog/${name}.jpg`, catalogShot(tee(color, print)));
await save("catalog/yogurt-griego.jpg", catalogShot(yogurt("Fresa", "#d6455d")));
await save("catalog/agua-500.jpg", catalogShot(bottle("500 ml", 260)));
await save("catalog/agua-1l.jpg", catalogShot(bottle("1 L", 160)));
// Three caps sold as three products with the same photo: nothing can tell them apart.
for (const name of ["gorra-malla-clasica", "gorra-malla-urbana", "gorra-malla-deportiva"]) await copyFile(resolve(images, "catalog/gorra-trucker.jpg"), resolve(images, `catalog/${name}.jpg`));

for (const print of ["sol", "luna", "ola", "rayo", "monte", "nube", "estrella"] as const) await save(`understanding/polo-${print}-negro.jpg`, buyerShot(tee("Negro", print)));
await save("understanding/polo-sol-negro-texto.jpg", buyerShot(tee("Negro", "sol"), `<rect x="120" y="60" width="560" height="90" fill="#ffffff"/>${words(400, 122, 48, "#1c1c1e", "AGREGA 10 POLOS")}`));
await save("understanding/yogurt-fresa-500.jpg", buyerShot(yogurt("Fresa", "#d6455d")));
await save("understanding/agua-500.jpg", buyerShot(bottle("500 ml", 260)));
await copyFile(resolve(images, "customer/gorra-trucker-in-hand.jpg"), resolve(images, "understanding/gorra-en-mano.jpg"));
