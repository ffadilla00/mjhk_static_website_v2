// Phase 4F-C1C.4: pure URL normalization for private Supabase Storage media.
// Never log the resulting URL: the query contains an expiring bearer token.
export function normalizeSupabaseSignedUrl(supabaseUrl, signedURL, bucket = "tv-content") {
  const base = new URL(String(supabaseUrl));
  if (base.protocol !== "https:" || base.username || base.password ||
      !/^[a-z0-9-]+\.supabase\.co$/i.test(base.hostname) ||
      (base.pathname !== "/" && base.pathname !== "")) {
    throw new Error("signed_media_project_origin_invalid");
  }
  if (typeof signedURL !== "string" || !signedURL || /[\x00-\x1f\x7f]/.test(signedURL)) {
    throw new Error("signed_media_path_invalid");
  }
  if (!/^[a-z0-9_-]+$/i.test(bucket)) throw new Error("signed_media_bucket_invalid");

  let url;
  if (signedURL.startsWith("/object/sign/")) {
    // Standard Supabase Storage signing API returns a path relative to /storage/v1.
    url = new URL(`/storage/v1${signedURL}`, base);
  } else if (signedURL.startsWith("/storage/v1/object/sign/")) {
    url = new URL(signedURL, base);
  } else if (/^https:\/\//i.test(signedURL)) {
    // Some clients/backends return the fully qualified signed URL.
    url = new URL(signedURL);
  } else {
    throw new Error("signed_media_path_unexpected");
  }

  if (url.origin !== base.origin || url.username || url.password ||
      !url.pathname.startsWith(`/storage/v1/object/sign/${bucket}/`) ||
      !url.searchParams.get("token") || url.hash) {
    throw new Error("signed_media_response_untrusted");
  }
  return url.href;
}
