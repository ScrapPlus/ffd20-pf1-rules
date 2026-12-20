// Compile packs-src/<pack>/*.json into LevelDB packs under packs/ (Foundry v14 format).
import { compilePack } from "@foundryvtt/foundryvtt-cli";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "packs-src");
const dst = path.join(root, "packs");
fs.rmSync(dst, { recursive: true, force: true });
for (const pack of fs.readdirSync(src)) {
  await compilePack(path.join(src, pack), path.join(dst, pack), { log: false });
  console.log("built", pack);
}
