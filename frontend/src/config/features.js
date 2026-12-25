/**
 * Account changes: profile edit, password change, password reset, and saving/removing properties.
 *
 * OFF (decision 25 Dec 2026), matching backend/src/auth/features.js. Until separately approved, signing in and
 * registering must not change any existing record. The server refuses these requests (503 ACCOUNT_CHANGES_UNAVAILABLE)
 * whatever this says; this flag only keeps the controls out of the way so nobody fills in a form that can't be saved.
 * Deliberately a constant, not an environment variable.
 */
export const ACCOUNT_CHANGES_ENABLED = false;

export const ACCOUNT_CHANGES_OFF_MESSAGE = "Profile editing, password changes and saving properties aren't available yet. They'll be turned on after approval.";
