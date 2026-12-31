// The fixed country of what is not yet selected by company: time zone and wallets. General modules in shared/
// read it; every other file uses those modules. Light on purpose: places are selected apart, in locations.ts.
// Relative imports: the landing loads this through phone.ts while reading its config, where @shared does not resolve.
export { peru as country } from "./peru/settings.js";
export { peruWallets as wallets } from "./peru/wallets.js";
