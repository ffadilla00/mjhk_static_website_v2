import { DEDICATED_STATE_CODES } from "./dedicated-screen-media.mjs";

// The database FK uses canonical codes, not the UI's state names.
export const RUNTIME_TO_DATABASE_STATE = Object.freeze({
  NORMAL: "NORMAL",
  PRE_ADHAN: "ADHAN_COUNTDOWN",
  IQAMAH_COUNTDOWN: "IQAMAH_COUNTDOWN",
  FRIDAY_PRE_ADHAN: "JUMAT_PRE_ADHAN",
  ...DEDICATED_STATE_CODES,
});

const DATABASE_CODES = new Set([
  ...Object.values(RUNTIME_TO_DATABASE_STATE), "MAINTENANCE", "TARHIM",
]);

export function toDatabaseStateCode(value) {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(RUNTIME_TO_DATABASE_STATE, code)) {
    return RUNTIME_TO_DATABASE_STATE[code];
  }
  return DATABASE_CODES.has(code) ? code : null;
}
