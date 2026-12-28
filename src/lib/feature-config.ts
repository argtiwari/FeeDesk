// Configurable feature eligibility registry.
// Pricing decisions are intentionally deferred until product completion:
// do NOT hardcode plan names or permanently assign features to tiers here.
export type FeatureKey =
  | "customReceiptBranding"
  | "thermalReceipt80mm"
  | "a5Receipt"
  | "studentFeeStatement"
  | "splitPayments"
  | "lateFees"
  | "advanceDiscounts"
  | "waivers"
  | "correctionRequests"
  | "whatsappReminderPreview"
  | "effectiveDatedRevisions";

export type FeatureEligibility = Record<FeatureKey, boolean>;

export const DEFAULT_PROTOTYPE_FEATURES: FeatureEligibility = {
  customReceiptBranding: true,
  thermalReceipt80mm: true,
  a5Receipt: true,
  studentFeeStatement: true,
  splitPayments: true,
  lateFees: true,
  advanceDiscounts: true,
  waivers: true,
  correctionRequests: true,
  whatsappReminderPreview: true,
  effectiveDatedRevisions: true,
};

export function isFeatureEnabled(
  config: FeatureEligibility,
  key: FeatureKey,
): boolean {
  return Boolean(config[key]);
}
