// Apart from `composition.ts`: the guard needs authentication, which the modules that only ask about a feature must not load.
export { requireApiFeature } from "@core/src/features/business-features/presentation/feature-guard";
