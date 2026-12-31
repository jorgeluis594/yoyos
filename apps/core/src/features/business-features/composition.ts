import { businessFeatureRepository } from "@core/src/features/business-features/infrastructure/business-feature-repository";

/** For code without a person (public pages, webhooks, workers). A person's request reads `access.features`. */
export const isFeatureOn = businessFeatureRepository.isFeatureOn;
export const findFeatureSwitchedOnAt = businessFeatureRepository.findSwitchedOnAt;

export { automaticRepliesFeature, branchesFeature, inStoreSalesFeature, messagingConnectionFeature, whatsappHistoryFeature } from "@core/src/features/business-features/domain/feature";
