// C1C3: auth-only signed URL fetch. Cache is MEMORY ONLY, never in revision LKG.
import { GatewayClient } from "./gateway-client.js";
import { DeviceSessionStore } from "./device-session.js";
import { PILOT_CODE } from "./pilot-playlist-scope.mjs";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function assertSignedPrivateUrl(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error("signed_media_url_invalid"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      !/^[a-z0-9-]+\.supabase\.co$/i.test(parsed.hostname) ||
      !parsed.pathname.startsWith("/storage/v1/object/sign/tv-content/") ||
      !parsed.searchParams.has("token")) throw new Error("signed_media_url_untrusted");
  return parsed.href;
}
export class PrivateMediaResolver {
  constructor({gatewayClient = null, sessionStore = null, now = () => Date.now()} = {}) {
    this.client = gatewayClient ?? new GatewayClient();
    this.sessions = sessionStore ?? new DeviceSessionStore();
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
    this.epoch = 0;
  }
  clear() { this.cache.clear(); this.inflight.clear(); this.epoch++; }
  async resolve(contentId, revisionId) {
    if (!UUID.test(String(contentId || "")) || !UUID.test(String(revisionId || "")))
      throw new Error("private_media_identity_invalid");
    const session = this.sessions.load();
    if (!session || session.deviceCode !== PILOT_CODE) throw new Error("pilot_media_session_required");
    const key = `${revisionId}:${contentId}`;
    const cached = this.cache.get(key);
    if (cached && cached.validUntil > this.now()) return cached.url;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const epoch = this.epoch;
    const request = (async () => {
      const response = await this.client.request(`/v1/device/media/${contentId}`, {
        method: "GET", session, auth: true,
      });
      const data = response.data;
      if (data?.content_id !== contentId || data?.source !== "signed_storage" ||
          !Number.isFinite(Number(data?.expires_in)) ||
          Number(data.expires_in) < 60 || Number(data.expires_in) > 3600)
        throw new Error("signed_media_response_invalid");
      const url = assertSignedPrivateUrl(data.url);
      const validUntil = this.now() + Math.max(1, Number(data.expires_in) - 90) * 1000;
      if (epoch === this.epoch) this.cache.set(key,{url,validUntil});
      return url;
    })();
    this.inflight.set(key,request);
    try { return await request; } finally { if (this.inflight.get(key) === request) this.inflight.delete(key); }
  }
}
