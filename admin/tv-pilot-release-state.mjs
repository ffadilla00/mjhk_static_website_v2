// Pure UI classifier. Never infer publication success from the legacy release gate alone.
// Only a server-generated, exact snapshot attestation may claim PUBLISHED · SYNCED.
export function derivePilotReleaseState(gate, attestation) {
  const sameRevision = Boolean(gate?.pilot_desired_revision_id &&
    gate.pilot_desired_revision_id === gate.pilot_applied_revision_id &&
    gate.pilot_desired_revision_id === attestation?.revision_id);
  const safeScope = gate?.active_pages === 2 &&
    gate?.global_active_revision_id == null &&
    gate?.tv_masjid_desired_revision_id == null &&
    gate?.tv_masjid_applied_revision_id == null;
  const mixedVerified = gate?.phase === "M2-B2" && gate?.published_synced===true &&
    gate?.pilot_desired_revision_id && gate.pilot_desired_revision_id===gate.pilot_applied_revision_id &&
    gate?.finance_snapshot_count===2 && safeScope;
  const published = mixedVerified || (attestation?.published_synced === true && sameRevision && safeScope &&
    attestation?.tv_masjid_unchanged === true &&
    attestation?.global_active_unchanged === true &&
    Array.isArray(attestation?.validated_items) && attestation.validated_items.length === 2 &&
    attestation.validated_items.every(item => item.snapshot_match === true));
  if (published) {
    return {
      code: 'PUBLISHED_SYNCED',
      title: 'PUBLISHED · SYNCED',
      message: `Publikasi pilot selesai. Dua laporan keuangan sudah masuk revision ${attestation?.revision_number ?? 'terverifikasi'} dan disinkronkan. Aktivasi ulang tidak diperlukan.`,
      canActivate: false,
      canCancel: false,
    };
  }
  if (gate?.activated === true) {
    return {
      code: 'PRE_PUBLISH',
      title: 'ACTIVATED · PRE-PUBLISH',
      message: 'Dua playlist aktif di database, tetapi belum masuk revision Player. Lanjut ke Publish & Revision.',
      canActivate: false,
      canCancel: true,
    };
  }
  if (gate?.ready === true) {
    return {
      code: 'READY',
      title: 'READY',
      message: 'Pemeriksaan pra-aktivasi READY. Aktivasi hanya setelah Gateway dan Player telah diuji.',
      canActivate: true,
      canCancel: false,
    };
  }
  return {
    code: 'BLOCKED',
    title: 'BLOCKED',
    message: `Aktivasi ditahan: ${Array.isArray(gate?.errors) && gate.errors.length ? gate.errors.join(', ') : 'perlu pemeriksaan server'}.`,
    canActivate: false,
    canCancel: false,
  };
}
