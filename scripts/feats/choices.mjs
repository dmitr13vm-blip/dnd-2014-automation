import { fighterOption, metamagicAllowed, sourceAllowed } from "../sources.mjs";
import { availableUses, escape, form, runOnce, select } from "../paladin/foundry.mjs";
import { automationEnabled, MODULE, requirementMode } from "../rule-config.mjs";
import { elements, giants, identifier, issues, localizedRows, metamagic, PACK, rules, selected, text } from "./data.mjs";
import { invocationOptions, invocations } from "./invocations.mjs";
import { pickMagic, synchronizeMagic } from "./magic.mjs";

const languages = () => Object.entries(CONFIG.DND5E.languages).flatMap(([key, value]) =>
  value.children ? Object.entries(value.children) : [[key, value.label ?? value]]);
const skills = () => Object.entries(CONFIG.DND5E.skills).map(([key, config]) => [key, config.label]);
const tools = () => Object.entries(CONFIG.DND5E.tools).map(([key, value]) => [key, dnd5e.documents.Trait.keyLabel(key,
  { trait: "tool" }) || game.i18n.localize(value.label ?? key)]);
const weaponOptions = () => Object.keys(CONFIG.DND5E.weaponIds).filter(key => !["musket", "pistol"].includes(key))
  .map(key => [key, dnd5e.documents.Trait.keyLabel(key, { trait: "weapon" }) || key]);
const damage = key => CONFIG.DND5E.damageTypes[key]?.label ?? key;
const styles = {
  archery: ["Archery", "Стрельба"], blind: ["Blind Fighting", "Слепой бой"],
  defense: ["Defense", "Оборона"], dueling: ["Dueling", "Дуэлянт"],
  "great-weapon-fighting": ["Great Weapon Fighting", "Сражение большим оружием"],
  interception: ["Interception", "Перехват"], protection: ["Protection", "Защита"],
  thrown: ["Thrown Weapon Fighting", "Сражение метательным оружием"],
  "two-weapon": ["Two-Weapon Fighting", "Сражение двумя оружиями"],
  unarmed: ["Unarmed Fighting", "Безоружный бой"],
  "superior-technique": ["Superior Technique", "Превосходная техника"]
};
const maneuvers = {
  ambush: ["Ambush", "Засада"], bait: ["Bait and Switch", "Приманка и подмена"],
  brace: ["Brace", "На изготовку"], command: ["Commander’s Strike", "Командирский удар"],
  presence: ["Commanding Presence", "Командирское присутствие"], disarm: ["Disarming Attack", "Обезоруживающая атака"],
  distract: ["Distracting Strike", "Отвлекающий удар"], evasive: ["Evasive Footwork", "Уклончивая работа ног"],
  feint: ["Feinting Attack", "Ложная атака"], goad: ["Goading Attack", "Провоцирующая атака"],
  grapple: ["Grappling Strike", "Захватывающий удар"], lunge: ["Lunging Attack", "Атака с выпадом"],
  maneuver: ["Maneuvering Attack", "Маневрирующая атака"], menace: ["Menacing Attack", "Устрашающая атака"],
  parry: ["Parry", "Парирование"], precision: ["Precision Attack", "Точная атака"],
  push: ["Pushing Attack", "Толкающая атака"], rally: ["Rally", "Ободрение"],
  riposte: ["Riposte", "Ответный удар"], sweep: ["Sweeping Attack", "Размашистая атака"],
  assessment: ["Tactical Assessment", "Тактическая оценка"], trip: ["Trip Attack", "Сбивающая атака"]
};

export async function pick(item, label, rows, count=1, original=[]) {
  rows = rows.filter(([, name]) => name).sort((a, b) => String(a[1]).localeCompare(String(b[1]), contentLanguageForSort()));
  if (rows.length < count) {
    ui.notifications.warn(text("There are no eligible options.", "Нет подходящих вариантов."));
    return;
  }
  if (rows.length === 1 && count === 1) return [rows[0][0]];
  for (;;) {
    const content = Array.from({ length: count }, (_, i) => {
      const key = original?.[i] ?? rows[i][0];
      return select(`option-${i}`, label, [...rows.filter(([id]) => id === key), ...rows.filter(([id]) => id !== key)]);
    }).join("");
    const response = await form(item.name, content, { modal: true });
    if (!response) return;
    const keys = Array.from({ length: count }, (_, i) => response.get(`option-${i}`));
    if (new Set(keys).size === count && keys.every(key => rows.some(([id]) => id === key))) return keys;
    ui.notifications.warn(text("Choose different options.", "Выберите разные варианты."));
  }
}
const contentLanguageForSort = () => text("en", "ru");

async function confirm(actor, item, existing=false) {
  const issue = issues(actor, item, { existing });
  const mode = requirementMode(existing ? item : actor);
  if (!issue || mode === "effects") return true;
  const detail = rules(item)?.prerequisiteRu;
  const warning = issue === "duplicate" ? text("This feat has already been taken.", "Эта черта уже получена.")
    : text("The character does not meet this feat’s prerequisites.", "Персонаж не соответствует требованиям черты.")
      + (detail && text(false, true) ? ` ${detail}.` : "");
  if (mode === "strict") {
    ui.notifications.warn(warning);
    return false;
  }
  return !!await form(item.name, `<p>${escape(warning)}</p>`, { modal: true });
}

export function needsOptions(item) {
  const cfg = rules(item);
  return cfg && (cfg.abilities?.length || cfg.choices?.length || cfg.spells);
}

export async function prepareSelection(actor, item) {
  const cfg = rules(item);
  const original = selected(item) ?? {};
  const out = {};
  const one = async (key, label, rows) => (await pick(item, label, rows, 1, [original[key]]))?.[0];
  const chosen = (key, label, rows, count) => pick(item, label, rows, count, original[key]);
  const damageRows = values => values.map(key => [key, damage(key)]);
  const skillLabel = text("Skill", "Навык");
  const toolLabel = text("Tool", "Инструмент");
  const knownTool = id => actor.system.tools?.[id]?.value >= 1;
  if (cfg.abilities?.length) {
    out.ability = await one("ability", text("Ability score +1", "Характеристика +1"),
      cfg.abilities.map(id => [id, CONFIG.DND5E.abilities[id]?.label ?? id]));
    if (!out.ability) return;
  }
  for (const key of cfg.choices ?? []) {
    switch (key) {
      case "element": {
        const used = actor.itemTypes.feat.filter(other => other.id !== item.id && identifier(other) === "elemental-adept")
          .map(other => selected(other)?.element);
        out.element = await one(key, text("Element", "Стихия"), damageRows(elements.filter(type => !used.includes(type))));
        break;
      }
      case "metamagic": out.metamagic = await chosen(key, text("Metamagic option", "Вариант метамагии"),
        localizedRows(metamagic).filter(([id]) => metamagicAllowed(id)), 2); break;
      case "invocation": out.invocation = await one(key, text("Eldritch Invocation", "Таинство"), invocationOptions(actor, item)); break;
      case "giant": out.giant = await one(key, text("Giant strike", "Удар великанов"), localizedRows(giants)); break;
      case "planarResistance": out.planarResistance = await one(key, text("Planar resistance", "Сопротивление плану"),
        damageRows(["acid", "cold", "fire"])); break;
      case "weapons": out.weapons = await chosen(key, text("Weapon proficiency", "Владение оружием"), weaponOptions(), 4); break;
      case "languages": out.languages = await chosen(key, text("Language", "Язык"), languages(), 3); break;
      case "language": out.language = await one(key, text("Language", "Язык"), languages()); break;
      case "skill": out.skill = await one(key, skillLabel, skills().filter(([id]) => actor.system.skills[id].value < 1 || id === original.skill)); break;
      case "tool": out.tool = await one(key, toolLabel, tools().filter(([id]) => !knownTool(id) || id === original.tool)); break;
      case "artisan": out.artisan = await one(key, toolLabel, tools().filter(([id]) => ["alchemist", "brewer", "calligrapher", "carpenter", "cartographer", "cobbler",
        "cook", "glassblower", "jeweler", "leatherworker", "mason", "painter", "potter", "smith", "tinker",
        "weaver", "woodcarver"].includes(id))); break;
      case "expertise": out.expertise = await one(key, text("Expertise", "Компетентность"), skills().filter(([id]) =>
        id === out.skill || id === original.expertise || actor.system.skills[id].value === 1)); break;
      case "athletics": out.athletics = await one(key, skillLabel, skills().filter(([id]) => ["acr", "ath"].includes(id))); break;
      case "skilled": out.skilled = await chosen(key, text("Skill or tool", "Навык или инструмент"),
        [...skills().filter(([id]) => actor.system.skills[id].value < 1 || original.skilled?.includes(`skill/${id}`))
          .map(([id, label]) => [`skill/${id}`, label]),
        ...tools().filter(([id]) => !knownTool(id) || original.skilled?.includes(`tool/${id}`))
          .map(([id, label]) => [`tool/${id}`, label])], 3); break;
      case "maneuvers": out.maneuvers = await chosen(key, text("Maneuver", "Боевой приём"), localizedRows(maneuvers).filter(([id]) => fighterOption(id)), 2); break;
      case "style": {
        const used = actor.itemTypes.feat.filter(other => other.id !== item.id)
          .flatMap(other => [other.getFlag(MODULE, "paladinStyle"), selected(other)?.style, identifier(other)]);
        out.style = await one(key, text("Fighting style", "Боевой стиль"), localizedRows(styles).filter(([id]) =>
          fighterOption(id) && !used.includes(id) && !used.includes(`fighting-style-${id}`)));
        if (out.style === "superior-technique") {
          out.maneuvers = await chosen("maneuvers", text("Maneuver", "Боевой приём"), localizedRows(maneuvers).filter(([id]) => fighterOption(id)), 1);
          if (!out.maneuvers) return;
        }
        break;
      }
      case "college": out.college = await one(key, text("College", "Колледж"), localizedRows({
        lorehold: ["Lorehold", "Лорхолд"], prismari: ["Prismari", "Призмари"], quandrix: ["Quandrix", "Квандрикс"],
        silverquill: ["Silverquill", "Сильверквилл"], witherbloom: ["Witherbloom", "Визерблум"]
      })); break;
    }
    if (!out[key]) return;
  }
  return pickMagic(actor, item, out, pick);
}

function changesFor(item, value) {
  const old = selected(item);
  const changes = [];
  const add = (key, value, type="add") => changes.push({ key: `system.${key}`, value: String(value), type });
  const proficiency = (type, id, level=1) => { if (id) add(`${type}.${id}.value`, level, "upgrade"); };
  if (value.ability) {
    const ability = item.actor.system.abilities[value.ability];
    const previous = old?.ability === value.ability && item.effects.some(effect =>
      effect.getFlag(MODULE, "featChoiceEffect") && !effect.disabled);
    if (ability && ability.value - (previous ? 1 : 0) < 20) add(`abilities.${value.ability}.value`, 1);
    if (identifier(item) === "resilient") add(`abilities.${value.ability}.proficient`, 1, "upgrade");
  }
  for (const id of value.weapons ?? []) add("traits.weaponProf.value", id);
  for (const id of [...(value.languages ?? []), value.language].filter(Boolean)) add("traits.languages.value", id);
  proficiency("skills", value.skill);
  proficiency("skills", value.athletics);
  proficiency("skills", value.expertise, 2);
  proficiency("tools", value.tool);
  proficiency("tools", value.artisan);
  for (const str of value.skilled ?? []) {
    const [type, id] = str.split("/");
    proficiency(`${type}s`, id);
  }
  if (value.planarResistance) add("traits.dr.value", value.planarResistance);
  if (value.invocation === "beguiling-influence") {
    proficiency("skills", "dec");
    proficiency("skills", "per");
  }
  if (value.invocation === "devils-sight") add("attributes.senses.darkvision", 120, "upgrade");
  if (value.invocation === "gift-of-the-depths") add("attributes.movement.swim", "@attributes.movement.walk", "upgrade");
  if (value.style === "archery") add("bonuses.rwak.attack", 2);
  if (identifier(item) === "keenness-of-the-stone-giant") add("attributes.senses.darkvision", 60);
  if (value.style === "blind") add("attributes.senses.blindsight", 10, "upgrade");
  return changes;
}

export async function configureFeat(item, value) {
  if (!item.actor.items.has(item.id)) return;
  const changes = changesFor(item, value);
  const passives = item.effects.filter(effect => effect.getFlag(MODULE, "featChoiceEffect"));
  if (changes.length) {
    if (passives.length) await passives[0].update({ "system.changes": changes });
    else await item.createEmbeddedDocuments("ActiveEffect", [{
      name: item.name, img: item.img, type: "base", transfer: true,
      system: { changes }, flags: { [MODULE]: { featChoiceEffect: true } }
    }]);
  } else if (passives.length) await item.deleteEmbeddedDocuments("ActiveEffect", passives.map(effect => effect.id));
  if (value.style === "superior-technique" && !availableUses(item) && !item.system.uses.max) {
    await item.update({ "system.uses.max": "1", "system.uses.recovery": [{ period: "sr", type: "recoverAll" }] });
  }
  if (identifier(item) === "keenness-of-the-stone-giant" && value.ability) {
    const activity = item.system.activities.find(activity => activity.type === "attack");
    if (activity && activity.attack.ability !== value.ability) {
      await item.update({ [`system.activities.${activity.id}.attack.ability`]: value.ability });
    }
  }
  await item.setFlag(MODULE, "featSelection", value);
  await synchronizeMagic(item, value);
}

let documents;
async function featDocuments() {
  const pack = game.packs.get(PACK);
  if (!pack) return [];
  documents ??= pack.getDocuments({ type: "feat" }).catch(error => { documents = undefined; throw error; });
  return (await documents).filter(item => rules(item) && sourceAllowed(item));
}

async function pickNative(flow) {
  const actor = flow.advancement.actor;
  if (!actor.isOwner) return;
  const candidates = (await featDocuments()).filter(item => requirementMode(actor) !== "strict" || !issues(actor, item));
  const [uuid] = await pick({ name: text("Feats (2014)", "Черты (2014)") }, text("Feat", "Черта"),
    candidates.map(item => [item.uuid, `${item.name} · ${item.system.source.book}`])) ?? [];
  const item = candidates.find(item => item.uuid === uuid);
  if (!item || !flow.rendered || !await confirm(actor, item)) return;
  const value = needsOptions(item) ? await prepareSelection(actor, item) : {};
  if (!value || !flow.rendered) return;
  await flow.advancement.apply(flow.level, { type: "feat", uuid, retainedItems: flow.retainedData?.retainedItems });
  const embedded = flow.feat?.item;
  if (embedded && needsOptions(embedded)) embedded.updateSource({ [`flags.${MODULE}.featPending`]: value });
  if (flow.rendered) await flow.render();
}

function openFeat(item, reconfigure=false, bypass=false) {
  if (!item?.isOwner || !rules(item) || item.actor?.type !== "character" || !automationEnabled("feats", item)) return;
  if (!needsOptions(item) || !reconfigure && selected(item)) return;
  return runOnce(`${item.uuid}.feat-choices`, async () => {
    const staged = item.getFlag(MODULE, "featPending");
    if (!bypass && !staged && !selected(item) && !await confirm(item.actor, item, true)) return;
    const value = staged ?? await prepareSelection(item.actor, item);
    if (value) {
      await configureFeat(item, value);
      if (staged) await item.unsetFlag(MODULE, "featPending");
    }
  });
}

export function registerChoices(supported) {
  game.settings.register(MODULE, "featCampaigns", {
    name: "DLA.Feats.CampaignsName", hint: "DLA.Feats.CampaignsHint", type: String, scope: "world", config: true, default: ""
  });
  Hooks.on("renderAbilityScoreImprovementFlow", (flow, html) => {
    const slot = html.querySelector('.feat-section [data-action="browse"]');
    if (!supported() || !automationEnabled("feats") || !slot || !flow.advancement.allowFeat) return;
    if (html.querySelector("[data-dla-feat-2014]")) return;
    const button = slot.ownerDocument.createElement("button");
    button.dataset.dlaFeat2014 = "";
    button.type = "button";
    button.textContent = text("Choose a 2014 feat", "Выбрать черту 2014");
    button.addEventListener("click", () => { void runOnce(`asi.${flow.id}`, () => pickNative(flow)); });
    slot.after(button);
  });
  Hooks.on("renderItemSheet5e", (sheet, html) => {
    const item = sheet.item ?? sheet.document;
    if (!supported() || !item?.actor || !item.isOwner || !needsOptions(item)
      || html.querySelector("[data-feat-options]")) return;
    const element = html.querySelector(".sheet-header, .window-header") ?? html.querySelector("header");
    if (!element) return;
    const button = element.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "header-control";
    button.dataset.featOptions = "";
    button.textContent = text("Feat options", "Варианты черты");
    const current = selected(item);
    const display = [
      current?.ability && CONFIG.DND5E.abilities[current.ability]?.label,
      current?.element && damage(current.element),
      current?.invocation && text(...invocations[current.invocation].slice(0, 2)),
      current?.giant && text(...giants[current.giant].slice(0, 2)),
      current?.style && text(...styles[current.style]),
      ...(current?.metamagic ?? []).map(key => text(...metamagic[key].slice(0, 2)))
    ].filter(Boolean);
    if (display.length) {
      button.title = display.join(" · ");
      button.setAttribute("aria-label", `${button.textContent} — ${button.title}`);
    }
    button.addEventListener("click", () => { void openFeat(item, true); });
    element.insertBefore(button, element.querySelector('[data-action="close"]'));
  });
  Hooks.on("createItem", (item, _options, userId) => {
    if (supported() && game.user.id === userId) void openFeat(item);
  });
  Hooks.on("dnd5e.advancementManagerComplete", manager => {
    if (!supported()) return;
    void runOnce(`${manager.actor.uuid}.feat-advancement`, async () => {
      for (const item of manager.actor.itemTypes.feat) await openFeat(item);
    });
  });
  Hooks.on("deleteItem", (item, _options, userId) => {
    if (!supported() || game.user.id !== userId || !rules(item) || !item.actor?.isOwner) return;
    const spells = item.actor.itemTypes.spell.filter(spell => spell.getFlag(MODULE, "featSpell")?.feat === item.id);
    if (spells.length) void item.actor.deleteEmbeddedDocuments("Item", spells.map(spell => spell.id));
  });
}
