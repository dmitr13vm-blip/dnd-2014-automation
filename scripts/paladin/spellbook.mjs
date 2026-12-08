import { MODULE, paladinLevel, preparationLimit } from "./rules.mjs";
import { escape, form, local, warn } from "./foundry.mjs";

export const OATH_SPELLS = {
  "oath-of-devotion": [
    ["protection-from-evil-and-good", "sanctuary"], ["lesser-restoration", "zone-of-truth"]
  ],
  "oath-of-the-ancients": [
    ["ensnaring-strike", "speak-with-animals"], ["moonbeam", "misty-step"]
  ],
  "oath-of-vengeance": [
    ["bane", "hunters-mark"], ["hold-person", "misty-step"]
  ],
  "oathbreaker": [
    ["hellish-rebuke", "inflict-wounds"], ["crown-of-madness", "darkness"]
  ],
  "oath-of-the-crown": [
    ["command", "compelled-duel"], ["warding-bond", "zone-of-truth"]
  ],
  "oath-of-conquest": [
    ["armor-of-agathys", "command"], ["hold-person", "spiritual-weapon"]
  ],
  "oath-of-redemption": [
    ["sanctuary", "sleep"], ["calm-emotions", "hold-person"]
  ],
  "oath-of-glory": [
    ["guiding-bolt", "heroism"], ["enhance-ability", "magic-weapon"]
  ],
  "oath-of-the-watchers": [
    ["alarm", "detect-magic"], ["moonbeam", "see-invisibility"]
  ]
};

let catalogue;

async function getCatalogue() {
  const pack = game.packs.get(`${MODULE}.paladin-spells-2014`);
  if (!pack) return [];
  catalogue ??= pack.getDocuments().catch(error => {
    catalogue = undefined;
    throw error;
  });
  return catalogue;
}

function isPaladinSpell(item) {
  return item.system.sourceItem === "class:paladin";
}

function spellData(document, prepared) {
  const data = document.toObject();
  delete data._id;
  data._stats = { compendiumSource: document.uuid };
  data.system = { ...data.system, sourceItem: "class:paladin", ability: "cha", method: "spell", prepared };
  return data;
}

export async function syncOathSpells(actor) {
  if (!actor.isOwner) return;
  const level = paladinLevel(actor);
  const subclass = actor.itemTypes.subclass.find(item => item.system.classIdentifier === "paladin");
  const oath = OATH_SPELLS[subclass?.system.identifier];
  if (!oath || level < 3) return;
  const keys = new Set([...oath[0], ...(level >= 5 ? oath[1] : [])]);
  const current = actor.itemTypes.spell.filter(isPaladinSpell);
  const documents = await getCatalogue();
  const updates = [], items = [];
  for (const key of keys) {
    const known = current.find(item => item.system.identifier === key);
    if (known) {
      if (known.system.prepared !== 2) updates.push({ _id: known.id, "system.prepared": 2 });
      continue;
    }
    const document = documents.find(spell => spell.system.identifier === key);
    if (document) items.push(spellData(document, 2));
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (items.length) await actor.createEmbeddedDocuments("Item", items);
}

export async function preparePaladinSpells(actor) {
  const level = paladinLevel(actor);
  if (level < 2) return;
  await syncOathSpells(actor);
  const limit = preparationLimit(actor);
  const maxLevel = Math.min(5, Math.ceil(level / 4));
  const existing = actor.itemTypes.spell.filter(isPaladinSpell);
  const always = new Set(existing.filter(item => item.system.prepared === 2).map(item => item.system.identifier));
  const candidates = (await getCatalogue()).filter(spell =>
    spell.getFlag(MODULE, "paladinSpell") && spell.system.level <= maxLevel && !always.has(spell.system.identifier));
  const prepared = new Set(existing.filter(spell => spell.system.prepared === 1).map(spell => spell.system.identifier));
  const switches = candidates.map(spell => {
    const key = spell.system.identifier;
    return `<label class="form-group"><input type="checkbox" name="spell" value="${escape(key)}"
      ${prepared.has(key) ? "checked" : ""}>${escape(spell.name)} · ${spell.system.level}</label>`;
  }).join("");
  const choice = await form(local("PrepareSpells"), `<p>${escape(local("PrepLimit", { limit }))}</p><div style="max-height:22rem;overflow:auto">${switches}</div>`);
  if (!choice) return;

  const selected = new Set(choice.getAll("spell"));
  const validKeys = new Set(candidates.map(spell => spell.system.identifier));
  if (selected.size > limit || [...selected].some(key => !validKeys.has(key))) return warn("PrepLimit", { limit });
  const updates = existing.flatMap(spell => {
    if (spell.system.prepared === 2) return [];
    const desired = selected.has(spell.system.identifier) ? 1 : 0;
    return desired !== spell.system.prepared ? [{ _id: spell.id, "system.prepared": desired }] : [];
  });
  const newSpells = candidates.filter(spell => selected.has(spell.system.identifier)
    && !existing.some(item => item.system.identifier === spell.system.identifier)).map(spell => spellData(spell, 1));
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (newSpells.length) await actor.createEmbeddedDocuments("Item", newSpells);
  ui.notifications.info(local("SpellsPrepared", { count: selected.size, limit }));
}
