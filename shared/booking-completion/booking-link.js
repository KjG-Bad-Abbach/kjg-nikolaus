function normalizePublicHttpUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      // Keep the accepted spelling rather than reserializing the URL.
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function buildBookingUrl(baseUrl, bookingId) {
  const base = normalizePublicHttpUrl(baseUrl);
  if (base === null) return null;
  return `${base.replace(/\/+$/, '')}/?id=${encodeURIComponent(bookingId)}`;
}

exports.normalizePublicHttpUrl = normalizePublicHttpUrl;
exports.buildBookingUrl = buildBookingUrl;
