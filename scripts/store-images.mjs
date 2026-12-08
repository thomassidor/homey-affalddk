/**
 * The store PNGs at their other sizes, with sharp:
 *  - assets/images/large.png (500x350) and small.png (250x175) from xlarge.png,
 *    which `node scripts/render.mjs store` renders from dev/store-art.html (direction D, Mosaik)
 *  - drivers/address/assets/images/{small,large,xlarge}.png: a house with its bin
 */
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const img = (...p) => join(ROOT, ...p);

const xlarge = img('assets', 'images', 'xlarge.png');
for (const [name, w, h] of [['large', 500, 350], ['small', 250, 175]]) {
  await sharp(xlarge).resize(w, h, { kernel: 'lanczos3' }).png().toFile(img('assets', 'images', `${name}.png`));
  console.log(`wrote assets/images/${name}.png`);
}

// Driver images: a house with its bin at the kerb, on white. Homey's guidelines don't allow
// the app icon (or the driver icon) here, so this is its own drawing.
const driverSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
  <rect width="1000" height="1000" fill="#ffffff"/>
  <rect x="50" y="850" width="900" height="26" rx="13" fill="#C9D6C8"/>
  <rect x="560" y="190" width="80" height="170" fill="#8F3B2E"/>
  <path d="M150 430L430 190l280 240v420H150z" fill="#F3E3C3"/>
  <path d="M70 478L430 160l360 318" fill="none" stroke="#B5493A" stroke-width="64" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="215" y="560" width="150" height="290" rx="10" fill="#37566B"/>
  <circle cx="335" cy="710" r="11" fill="#F3E3C3"/>
  <g stroke="#ffffff" stroke-width="14"><rect x="430" y="520" width="150" height="130" fill="#A9D3E6"/><path d="M505 520v130"/></g>
  <path d="M600 590h270l-28 250a12 12 0 0 1-12 10H640a12 12 0 0 1-12-10z" fill="#2E7D32"/>
  <path d="M770 590h100l-28 250a12 12 0 0 1-12 10h-80z" fill="#256629"/>
  <rect x="575" y="545" width="320" height="52" rx="20" fill="#1B5E20"/>
  <rect x="655" y="660" width="90" height="70" rx="8" fill="#ffffff"/>
  <circle cx="815" cy="832" r="42" fill="#263238"/><circle cx="815" cy="832" r="16" fill="#B0BEC5"/>
</svg>`;
for (const [name, size] of [['xlarge', 1000], ['large', 500], ['small', 75]]) {
  await sharp(Buffer.from(driverSvg), { density: 300 }).resize(size, size).png().toFile(img('drivers', 'address', 'assets', 'images', `${name}.png`));
  console.log(`wrote drivers/address/assets/images/${name}.png`);
}
