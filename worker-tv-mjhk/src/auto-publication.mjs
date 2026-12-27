import { adaptPresentationConfig } from "../../tv-player/assets/js/presentation-adapter.js";
import { validatePilotPrayerConfig } from "../../tv-player/assets/js/production-prayer-scheduler.mjs";
import { DEDICATED_STATE_CODES, findDedicatedScreenMedia } from "../../tv-player/assets/js/dedicated-screen-media.mjs";

export const AUTO_PILOT_CODE = "MJHK-6A1CCCFD7F842D6F";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function processAutoPublication(rpc) {
  const candidate = await rpc("tv_m2b33b_auto_prepare", {});
  if (candidate?.state !== "candidate") return candidate;
  const { generation, base_revision_id, base_revision_number, fingerprint, snapshot } = candidate;
  if (!Number.isSafeInteger(generation) || generation < 1 ||
      !UUID.test(base_revision_id || "") || !Number.isSafeInteger(base_revision_number) ||
      !/^[a-f0-9]{64}$/.test(fingerprint || "")) throw Error("AUTO_INVALID_CANDIDATE_ENVELOPE");
  const args = { p_generation: generation, p_base_revision_id: base_revision_id, p_fingerprint: fingerprint };
  try {
    const config = adaptPresentationConfig({ revision_id: base_revision_id,
      revision_number: base_revision_number, config: snapshot }, AUTO_PILOT_CODE);
    if (!config.pilot_schedule_eligible || !config.display_profile?.is_default ||
        (config.display_profile.home_content_id && !config.home_content_id)) throw Error("AUTO_CONFIG_INVALID");
    for (const [state, code] of Object.entries(DEDICATED_STATE_CODES)) {
      const linked = config.state_assets.some(a => a.state_code === code && a.enabled);
      if (linked && !findDedicatedScreenMedia(config, state)) throw Error("AUTO_DEDICATED_INVALID");
    }
    validatePilotPrayerConfig(config);
  } catch {
    return rpc("tv_m2b33b_auto_reject", args);
  }
  return rpc("tv_m2b33b_auto_commit", args);
}
