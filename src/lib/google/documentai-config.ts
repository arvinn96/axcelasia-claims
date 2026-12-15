/** True when the Google Document AI settings are present (see documentai.ts). Safe to import anywhere. */
export function documentAiConfigured(): boolean {
  return !!(
    process.env.GOOGLE_CLOUD_PROJECT &&
    process.env.DOCAI_EXPENSE_PROCESSOR_ID &&
    (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS)
  );
}
