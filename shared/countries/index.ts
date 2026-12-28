// The one place where the product's country is chosen. General modules in shared/ read it; every other
// file uses those modules. Light on purpose: pages without places must not load a place catalog.
// Relative imports: the landing loads this through phone.ts while reading its config, where @shared does not resolve.
export { peru as country } from "./peru/settings.js";
export { peruWallets as wallets } from "./peru/wallets.js";
