import { MODULE, paladinLevel, preparationLimit } from "./rules.mjs";
import { escape, form, local, warn } from "./foundry.mjs";

export const OATH_SPELLS = {
  "oath-of-devotion": [
    ["protection-from-evil-and-good", "sanctuary"], ["lesser-restoration", "zone-of-truth"], ["beacon-of-hope", "dispel-magic"],
    ["freedom-of-movement", "guardian-of-faith"], ["commune", "flame-strike"]
  ],
  "oath-of-the-ancients": [
    ["ensnaring-strike", "speak-with-animals"], ["moonbeam", "misty-step"], ["plant-growth", "protection-from-energy"],
    ["ice-storm", "stoneskin"], ["commune-with-nature", "tree-stride"]
  ],
  "oath-of-vengeance": [
    ["bane", "hunters-mark"], ["hold-person", "misty-step"], ["haste", "protection-from-energy"],
    ["banishment", "dimension-door"], ["hold-monster", "scrying"]
  ],
  "oathbreaker": [
    ["hellish-rebuke", "inflict-wounds"], ["crown-of-madness", "darkness"], ["animate-dead", "bestow-curse"],
    ["blight", "confusion"], ["contagion", "dominate-person"]
  ],
  "oath-of-the-crown": [
    ["command", "compelled-duel"], ["warding-bond", "zone-of-truth"], ["aura-of-vitality", "spirit-guardians"],
    ["banishment", "guardian-of-faith"], ["circle-of-power", "geas"]
  ],
  "oath-of-conquest": [
    ["armor-of-agathys", "command"], ["hold-person", "spiritual-weapon"], ["bestow-curse", "fear"],
    ["dominate-beast", "stoneskin"], ["cloudkill", "dominate-person"]
  ],
  "oath-of-redemption": [
    ["sanctuary", "sleep"], ["calm-emotions", "hold-person"], ["counterspell", "hypnotic-pattern"],
    ["otilukes-resilient-sphere", "stoneskin"], ["hold-monster", "wall-of-force"]
  ],
  "oath-of-glory": [
    ["guiding-bolt", "heroism"], ["enhance-ability", "magic-weapon"], ["haste", "protection-from-energy"],
    ["compulsion", "freedom-of-movement"], ["commune", "flame-strike"]
  ],
  "oath-of-the-watchers": [
    ["alarm", "detect-magic"], ["moonbeam", "see-invisibility"], ["counterspell", "nondetection"],
    ["aura-of-purity", "banishment"], ["hold-monster", "scrying"]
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
  const keys = new Set((oath ?? []).flatMap((tier, i) => level >= [3, 5, 9, 13, 17][i] ? tier : []));
  const current = actor.itemTypes.spell.filter(isPaladinSpell);
  const documents = await getCatalogue();
  const updates = current.filter(item => item.getFlag(MODULE, "paladinOathSpell") && !keys.has(item.system.identifier))
    .map(item => ({ _id: item.id, "system.prepared": 0, [`flags.${MODULE}.-=paladinOathSpell`]: null }));
  const items = [];
  for (const key of keys) {
    const known = current.find(item => item.system.identifier === key);
    if (known) {
      if (known.system.prepared !== 2 || !known.getFlag(MODULE, "paladinOathSpell")) {
        updates.push({ _id: known.id, "system.prepared": 2, [`flags.${MODULE}.paladinOathSpell`]: true });
      }
      continue;
    }
    const document = documents.find(spell => spell.system.identifier === key);
    if (document) {
      const data = spellData(document, 2);
      data.flags[MODULE].paladinOathSpell = true;
      items.push(data);
    }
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
    spell.getFlag(MODULE, "paladinSpell") && spell.system.level <= maxLevel && !always.has(spell.system.identifier)
    && (!spell.getFlag(MODULE, "paladinTceSpell") || game.settings.get(MODULE, "paladinOptions")));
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
