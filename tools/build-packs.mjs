import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("module.json", root), "utf8"));

for (const pack of manifest.packs) {
  const sources = fileURLToPath(new URL(`packs/_source/${pack.name}/`, root));
  const destination = fileURLToPath(new URL(`${pack.path}/`, root));
  await compilePack(sources, destination, { log: true });
}
