import { indexSpells, resolveSpell, spellKey } from "../classes/spells.mjs";
import { originSpells, optionAllowed, sourceAllowed, revisedDocument } from "../sources.mjs";
import { extraRacialSpells } from "../species/spells.mjs";
import { automationEnabled } from "../rule-config.mjs";
import { MODULE, paladinLevel, preparationLimit } from "./rules.mjs";
import { confirmRule, enqueue, escape, form, local, warn } from "./foundry.mjs";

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
const spellbooks = new Map();

async function getCatalogue(actor) {
  const pack = game.packs.get(`${MODULE}.paladin-spells-2014`);
  if (!pack) return [];
  catalogue ??= Promise.all([pack.getDocuments(), extraRacialSpells()]).then(([moduleSpells, racial]) => {
    const registered = new Map(racial.map(spell => [spell.system.identifier, spell]));
    for (const spell of moduleSpells) registered.set(spell.system.identifier, spell);
    return [...registered.values()];
  }).catch(error => {
    catalogue = undefined;
    throw error;
  });
  const docs=await catalogue;
  const expanded=originSpells(actor);
  if (!expanded.size) return docs;
  const present=new Set(docs.filter(d=>sourceAllowed(d)).map(spellKey));
  const index=await indexSpells();
  const extra=await Promise.all([...expanded].filter(id=>!present.has(id) && index.get(id)?.level>0)
    .map(id=>resolveSpell(index.get(id))));
  return [...docs,...extra.filter(Boolean)];
}

function isPaladinSpell(item) {
  return item.system.sourceItem === "class:paladin" && !revisedDocument(item);
}

function spellData(document, prepared) {
  const data = document.toObject();
  delete data._id;
  data._stats = { compendiumSource: document.uuid };
  data.flags ??= {};
  data.flags[MODULE] ??= {};
  if (document.uuid?.startsWith("Compendium.dnd5e.spells.") && !data.system.source.book) data.system.source.book="PHB";
  data.system = { ...data.system, sourceItem: "class:paladin", ability: "cha", method: "spell", prepared };
  return data;
}

export function availablePaladinSpells(documents, actor) {
  const level = paladinLevel(actor);
  const maxLevel = level < 2 ? 0 : Math.min(5, Math.ceil(level / 4));
  const subclass = actor.itemTypes.subclass.find(item => item.system.classIdentifier === "paladin" && !revisedDocument(item));
  const oath = sourceAllowed(subclass) ? OATH_SPELLS[subclass?.system.identifier] : undefined;
  const oathKeys = new Set((oath ?? []).flatMap((tier, i) => level >= [3, 5, 9, 13, 17][i] ? tier : []));
  const expanded = originSpells(actor);
  return new Map(documents.flatMap(spell => {
    if (revisedDocument(spell) || !sourceAllowed(spell)) return [];
    const key = spellKey(spell);
    if (oathKeys.has(key)) return [[key, { spell, always: true }]];
    if (spell.getFlag(MODULE, "paladinSpell") && spell.system.level > 0 && spell.system.level <= maxLevel
      && !(spell.getFlag(MODULE, "paladinTceSpell") && (!optionAllowed("paladin", "additional-spells") || actor.getFlag?.(MODULE, "tashaExpandedSpells") === false))) {
      return [[key, { spell, always: false }]];
    }
    if (expanded.has(key) && spell.system.level > 0 && spell.system.level <= maxLevel) return [[key, { spell, always: false, mark: true }]];
    return [];
  }));
}

async function updateSpellbook(actor) {
  const documents = await getCatalogue(actor);
  if (!documents.length) return;
  const available = availablePaladinSpells(documents, actor);
  const current = actor.itemTypes.spell.filter(isPaladinSpell);
  const existing = new Map(current.map(item => [spellKey(item), item]));
  const retired = [];
  const updates = [];
  for (const known of current) {
    if (!sourceAllowed(known) || (known.getFlag(MODULE, "paladinTceSpell") && !optionAllowed("paladin", "additional-spells"))) continue;
    const entry = available.get(spellKey(known));
    if (!entry && known.getFlag(MODULE, "paladinCatalogue")) {
      retired.push(known.id);
    } else if (!entry?.always && known.getFlag(MODULE, "paladinOathSpell")) {
      updates.push({ _id: known.id, "system.prepared": 0, [`flags.${MODULE}.-=paladinOathSpell`]: null });
    }
  }
  const items = [];
  for (const [key, { spell, always, mark }] of available) {
    const known = existing.get(key);
    if (known) {
      if (known.getFlag(MODULE, "paladinCatalogue") &&
          (!!known.getFlag(MODULE, "paladinMarkSpell") !== !!mark || (mark && known.getFlag(MODULE, "paladinOriginSpell")!==key))) {
        updates.push({ _id: known.id, [`flags.${MODULE}.paladinMarkSpell`]: !!mark,
          [`flags.${MODULE}.paladinOriginSpell`]: mark?key:null });
      }
      if (always && (known.system.prepared !== 2 || !known.getFlag(MODULE, "paladinOathSpell"))) {
        updates.push({ _id: known.id, "system.prepared": 2, [`flags.${MODULE}.paladinOathSpell`]: true });
      }
      continue;
    }
    const data = spellData(spell, always ? 2 : 0);
    data.flags[MODULE].paladinCatalogue = true;
    if (always) data.flags[MODULE].paladinOathSpell = true;
    if (mark) Object.assign(data.flags[MODULE], {paladinMarkSpell:true,paladinOriginSpell:key});
    items.push(data);
  }
  if (retired.length) await actor.deleteEmbeddedDocuments("Item", retired);
  if (updates.length) {
    const byId = new Map();
    for (const update of updates) byId.set(update._id, { ...byId.get(update._id), ...update });
    await actor.updateEmbeddedDocuments("Item", [...byId.values()]);
  }
  if (items.length) await actor.createEmbeddedDocuments("Item", items);
}

export async function syncOathSpells(actor) {
  if (!automationEnabled("spells", actor?.classes?.paladin ?? actor)) return;
  if (actor?.isOwner) return enqueue(spellbooks, actor.uuid, () => updateSpellbook(actor));
}

export async function preparePaladinSpells(actor) {
  const document = actor.classes?.paladin ?? actor;
  if (!automationEnabled("spells", document) || paladinLevel(actor) < 2) return;
  await syncOathSpells(actor);
  const limit = preparationLimit(actor);
  const existing = actor.itemTypes.spell.filter(isPaladinSpell);
  const always = new Set(existing.filter(item => item.system.prepared === 2).map(spellKey));
  const candidates = [...availablePaladinSpells(await getCatalogue(actor), actor).values()]
    .map(({ spell }) => spell).filter(spell => !always.has(spellKey(spell)));
  const prepared = new Set(existing.filter(spell => spell.system.prepared === 1).map(spellKey));
  const switches = candidates.map(spell => {
    const key = spellKey(spell);
    return `<label class="form-group"><input type="checkbox" name="spell" value="${escape(key)}"
      ${prepared.has(key) ? "checked" : ""}>${escape(spell.name)} · ${spell.system.level}</label>`;
  }).join("");
  const choice = await form(local("PrepareSpells"), `<p>${escape(local("PrepLimit", { limit }))}</p><div style="max-height:22rem;overflow:auto">${switches}</div>`);
  if (!choice) return;

  const selected = new Set(choice.getAll("spell"));
  const validKeys = new Set(candidates.map(spellKey));
  if ([...selected].some(key => !validKeys.has(key))) return warn("InvalidTarget");
  if (!await confirmRule(selected.size <= limit, "PrepLimit", { limit }, document)) return;
  const updates = existing.flatMap(spell => {
    if (spell.system.prepared === 2) return [];
    const desired = selected.has(spellKey(spell)) ? 1 : 0;
    return desired !== spell.system.prepared ? [{ _id: spell.id, "system.prepared": desired }] : [];
  });
  if (updates.length) {
    const byId = new Map();
    for (const update of updates) byId.set(update._id, { ...byId.get(update._id), ...update });
    await actor.updateEmbeddedDocuments("Item", [...byId.values()]);
  }
  ui.notifications.info(local("SpellsPrepared", { count: selected.size, limit }));
}
