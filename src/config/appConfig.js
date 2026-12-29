/**
 * Branding and the few constants the code itself branches on.
 *
 * Deliberately almost empty: every dropdown list, threshold and factor lives in
 * the Settings tab of the Google Sheet and is read through SettingsContext, so
 * Chintan can change them without a code change (section 17.4).
 *
 * The keys below are structural — the permission logic compares against them —
 * so they are not configuration and stay here.
 */

import logoAsset from "../assets/chintan-logo.jpg";

const env = import.meta.env ?? {};

export const APP = {
  name: "Waste Operations Tracking System",
  org: "Chintan Environmental Research and Action Group",
  shortOrg: "Chintan",
  /*
   * The logo ships with the app. chintan-india.org serves its uploads without
   * an Access-Control-Allow-Origin header, so a PDF could never read the
   * hosted copy, and the screens could not show it offline either.
   */
  logoUrl: env.VITE_LOGO_URL || logoAsset,
  specVersion: "v2.2 Final",
};

/** The user types of section 3. Access control compares against these. */
export const ROLES = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  SUPERVISOR: "Supervisor",
};

/**
 * What each role may reach, as a rank rather than a set of flags.
 *
 * A higher rank sees everything the rank below it sees and more, so one
 * comparison answers every question about access:
 *
 *   Supervisor  — the operations screens, limited to assigned source types.
 *   Admin       — everything from the Dashboard down to Reports: the full
 *                 data of every source, but not the Administration section.
 *   Super Admin — the above, plus Administration (users, approvals, deleted
 *                 items, waste categories, master lists, settings, audit log).
 *
 * An unknown or missing role ranks 0, which reaches nothing beyond the
 * Dashboard — a row typed into the Sheet by hand must not widen access.
 */
export const ROLE_RANK = {
  [ROLES.SUPERVISOR]: 1,
  [ROLES.ADMIN]: 2,
  [ROLES.SUPER_ADMIN]: 3,
};

/**
 * Rank a Role cell, forgiving how it was typed.
 *
 * The Role column is a dropdown, so it normally reads exactly "Super Admin",
 * "Admin" or "Supervisor". A row added by hand can say "super admin" or
 * "SuperAdmin" instead, and matching that strictly would rank it 0 — locking
 * the person out of everything rather than only out of Administration. So the
 * comparison ignores case, spacing and punctuation.
 */
const roleKey = (role) => String(role || "").toLowerCase().replace(/[^a-z]/g, "");

const ROLE_RANK_BY_KEY = Object.fromEntries(
  Object.entries(ROLE_RANK).map(([role, rank]) => [roleKey(role), rank])
);

export const rankOf = (role) => ROLE_RANK_BY_KEY[roleKey(role)] || 0;

/** Whether `role` reaches at least as far as `needed`. */
export const roleReaches = (role, needed) => rankOf(role) >= rankOf(needed);

/**
 * Source-type keys. These are stored in the Sheet (Source_Type columns) and
 * matched in code, so the key is fixed; the label shown on screen comes from
 * here only because it is a translation of the key, not a configurable list.
 */
export const SOURCE_TYPE_LABEL = {
  MMRF: "MMRF / RRR Centres",
  RRR: "RRR on Wheels",
  BWG: "BWGs",
  SPECIAL: "Special collection",
};

/**
 * The order source types are shown in, everywhere they are shown.
 *
 * Inward, Stock and Dispatch each used to keep their own list, and the three
 * had drifted into three different orders — BWG was first on Stock, last on
 * Dispatch and third on Inward. Moving between the pages meant finding the
 * same tab in a new place each time. They all read this now, so the order is
 * decided once: the specification's own, which is also the order of the
 * Source_Type list in the Sheet.
 */
export const SOURCE_TYPES = Object.keys(SOURCE_TYPE_LABEL);

/** Settings keys the application reads, so a typo is caught in one place. */
export const SETTING = {
  areas: "areas",
  wasteStreams: "wasteStreams",
  vendorTypes: "vendorTypes",
  bwgTypes: "bwgTypes",
  operationTypes: "operationTypes",
  collectionFrequencies: "collectionFrequencies",
  agreementTypes: "agreementTypes",
  mouTypes: "mouTypes",
  dispatchPurposes: "dispatchPurposes",
  financials: "financials",
  vehicleTypes: "vehicleTypes",
  sourceTypes: "sourceTypes",
  collectedByOptions: "collectedByOptions",
  states: "states",
  litreToKgFactor: "litreToKgFactor",
  maxUploadMb: "maxUploadMb",
  maxPhotoMb: "maxPhotoMb",
  supervisorBackdateDays: "supervisorBackdateDays",
  supervisorEditWindowDays: "supervisorEditWindowDays",
  documentExpiryWarnDays: "documentExpiryWarnDays",
  certificatePendingDays: "certificatePendingDays",
  deletedItemsRetentionDays: "deletedItemsRetentionDays",
  // Printed under the signature line of every PDF (Annex D).
  authorisedSignatoryName: "authorisedSignatoryName",
  authorisedSignatoryDesignation: "authorisedSignatoryDesignation",
};

/** Yes / No is a boolean, not a configurable list. */
export const YES_NO = ["Yes", "No"];
