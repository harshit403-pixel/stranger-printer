import { MongoClient } from "mongodb";
import sharp from "sharp";
import { supabase } from "../lib/db.mjs";

if (!process.env.MONGODB_URI) {
  throw new Error("Set MONGODB_URI");
}

const client = await new MongoClient(
  process.env.MONGODB_URI,
  { maxPoolSize: 2 }
).connect();

const db = client.db(
  process.env.MONGODB_DB || "pixel_printer"
);

try {
  let batch = [];
  let count = 0;

  async function flush() {
    if (!batch.length) return;

    await supabase(
      "photos?on_conflict=id",
      batch,
      "resolution=merge-duplicates,return=minimal"
    );

    count += batch.length;
    batch = [];
  }

  for await (const p of db.collection("photos").find().batchSize(25)) {
    const m = await sharp(
      Buffer.from(p.image.split(",")[1], "base64")
    ).metadata();

    batch.push({
      id: String(p._id),
      by: String(p.by),
      image: p.image,
      claimed_by: p.claimedBy ?? null,
      created_at: p.createdAt,
      claimed_at: p.claimedAt ?? null,
      duration_ms: Math.ceil(
        (Math.min(
          1200,
          Math.max(1, Math.round(192 * m.height / m.width))
        ) + 70) / 90 * 1000
      ),
    });

    if (batch.length >= 25) await flush();
  }

  await flush();

  console.log(`Successfully migrated ${count} photos.`);
} finally {
  await client.close();
}