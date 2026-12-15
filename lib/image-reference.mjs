export const PUBLIC_IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function imageUrl(publicId) {
  return PUBLIC_IMAGE_ID.test(publicId || '') ? `/api/images/${publicId}` : null;
}

export function validImageUrl(value) {
  if (typeof value !== 'string') return false;
  const match = /^\/api\/images\/([^/?#]+)$/.exec(value);
  return Boolean(match && imageUrl(match[1]) === value);
}
