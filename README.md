# Pixel Printer
A Next.js App Router + MongoDB anonymous photo exchange. Original CSS and animated paper feed retained; the existing color-photo rendering is preserved.

## Setup
1. Install Node.js 22+ and create a MongoDB Atlas database (or a local replica set). Transactions require a replica set or sharded cluster, not standalone MongoDB.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local` and fill in MongoDB credentials.
4. Seed the exchange with photos you have permission to share: `npm run seed -- ./photo.jpg ./another.jpg`. An empty exchange cannot start because uploads are locked until a print is completed.
5. Run `npm run dev` and open http://localhost:3000. For deployment, set the environment variables on your host and run `npm run build` then `npm start` (or deploy to Vercel).

## Rules
- Anonymous random HttpOnly cookie identifies a browser for one year. No accounts. Clearing cookies, another browser or device can bypass the per-browser limit; true per-human enforcement requires identity verification.
- The server atomically claims a random unclaimed photo from another visitor, stores the assignment, and prevents different photos being claimed by the same cookie. A reload can restore/resume the same receipt.
- Upload is unlocked only after the server-side print-duration check and completion request. This cannot prove a person actually watched the animation.
- One upload per visitor; transaction and unique photo ID enforce this even for concurrent requests. Each photo is delivered to one stranger only. Empty pool leaves print available for retries.
- Images are compressed, validated and re-encoded on the server, stripping metadata. No public gallery. The live auto-print toggle was replaced with a rule reminder; waiting count polls every 10 seconds.

## Before public launch
Add content moderation/reporting, rate limiting, retention/deletion policies, privacy notice and consent for sharing images. The sample has no moderation or account recovery. Images are retained in MongoDB (including claimed receipts). Test with two isolated browser profiles, concurrent requests, reload during animation, direct upload before printing, repeat uploads, and empty pool. No database credentials are bundled.
