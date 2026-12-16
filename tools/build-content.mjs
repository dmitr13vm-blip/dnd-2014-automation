import "./classes/spell-cards.mjs";
import "./classes/companions.mjs";
import "./classes/build.mjs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = async path => JSON.parse(await readFile(new URL(path, root), "utf8"));
const manifest = await read("module.json");

function describe(doc) {
  if (doc.system?.source?.rules !== "2014" || !Object.hasOwn(manifest.flags.dnd5e.sourceBooks, doc.system.source.book)) {
    throw new Error(`Invalid Legacy source for ${doc.name} (${doc._id})`);
  }
  const { name, description, oldName, oldDescription, oldBook, activities, oldActivities, languages, retiredActivities, previousDescriptions,
    previousNames, previousImage, previousImageAliases, previousTokenImage } =
    doc.flags[manifest.id].contentLocale;
  const system = doc.system;
  return {
    key: `${doc.type}:${system.identifier}`,
    names: { en: doc.name, ru: name },
    descriptions: { en: (system.description ?? system.details.biography).value, ru: description },
    previous: { name: oldName, names: previousNames, description: oldDescription, descriptions: previousDescriptions, book: oldBook },
    appearance: previousImage !== undefined || previousTokenImage !== undefined ? {
      img: doc.img, oldImg: previousImage, oldImgs: previousImageAliases, tokenImg: doc.prototypeToken?.texture?.src, oldTokenImg: previousTokenImage
    } : undefined,
    source: system.source,
    languages,
    retiredActivities,
    activities: Object.fromEntries(Object.entries(system.activities ?? {}).map(([id, activity]) => [
      id, { type: activity.type, en: activity.name || "", ru: activities?.[id], previous: oldActivities?.[id] }
    ])),
    items: doc.items && Object.fromEntries(doc.items.map(item => [item._id, describe(item)]))
  };
}

const content = {};
for (const pack of manifest.packs) {
  if (pack.flags?.dnd5e?.rulesVersion !== "legacy") throw new Error(`Non-Legacy pack ${pack.name}`);
  const path = `packs/_source/${pack.name}/`;
  content[pack.name] = {};
  for (const file of (await readdir(new URL(path, root))).sort()) {
    if (!file.endsWith(".json")) continue;
    const doc = await read(path + file);
    content[pack.name][doc._id] = describe(doc);
  }
}

const messages = { en: (await read("lang/en.json")).DLA, ru: (await read("lang/ru.json")).DLA };
const output = new URL("scripts/generated/", root);
await mkdir(output, { recursive: true });
await writeFile(new URL("content.mjs", output),
  `// Generated from the compendium sources and language files by tools/build-content.mjs.\nexport const books = ${JSON.stringify(manifest.flags.dnd5e.sourceBooks)};\nexport const content = ${JSON.stringify(content)};\nexport const messages = ${JSON.stringify(messages)};\n`);
