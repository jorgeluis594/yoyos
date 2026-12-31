// Peru's places, ready to use: what the selector offers and what Peru's own modules read.
import { createLocations } from "../../locations.js";
import { peruCatalog } from "./geography.js";

export const peruPlaces = createLocations(peruCatalog);
