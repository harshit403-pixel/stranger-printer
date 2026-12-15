import { deliverImage } from '../../../../lib/image-delivery.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

function publicIdFrom(request) {
  return new URL(request.url).pathname.split('/').pop();
}

export function GET(request) {
  return deliverImage(request, publicIdFrom(request));
}

export function HEAD(request) {
  return deliverImage(request, publicIdFrom(request));
}
