import { revisedDocument } from "../sources.mjs";
import { features, has, meta } from "../classes/shared.mjs";
const resourceFor = actor => feat(actor, "metamagic-adept") ?? has(actor, "sorcerer", "metamagic");
const optionsFor = item => [...new Set([...(selected(item)?.metamagic ?? []),
  ...features(item?.actor, "sorcerer", "metamagic").map(i => meta(i).choice)])];
import { availableUses, escape, form, runOnce, select, spendUses, targetDescriptor } from "../paladin/foundry.mjs";
import { MODULE } from "../rule-config.mjs";
import { elementsWithPoison, feat, metamagic, selected, text } from "./data.mjs";

const delayed = new Set(["empowered", "seeking"]);
const itemFlag = `flags.${MODULE}.metamagic`;
const label = key => text(...metamagic[key].slice(0, 2));
const levelOf = activity => Number(activity.item.system.level) || 0;
const sorceryPool = actor => has(actor,"sorcerer","font-of-magic") ?? actor?.itemTypes?.feat?.find(item => !meta(item) && !revisedDocument(item) && item.system.identifier === "font-of-magic");
const points = item => availableUses(item) + availableUses(sorceryPool(item?.actor));

async function spendPoints(item, cost) {
  if (points(item) < cost) return false;
  const fromFeat = Math.min(cost, availableUses(item));
  if (fromFeat && !await spendUses(item, fromFeat)) return false;
  const remainder = cost - fromFeat;
  return !remainder || spendUses(sorceryPool(item.actor), remainder);
}
const originMessage = value => typeof value === "string" ? game.messages.get(value) : value;
export const magicFrom = message => message?.getFlag?.(MODULE, "metamagic")
  ?? message?.getOriginatingMessage?.()?.getFlag(MODULE, "metamagic");
export const isSubtle = (activity, message) => activity?.item?.getFlag?.(MODULE, "metamagic")?.key === "subtle"
  || message?.data?.flags?.[MODULE]?.metamagic?.key === "subtle";

const single = activity => activity.target?.affects?.type === "creature" && Number(activity.target.affects.count) === 1
  && !activity.target.template?.type && activity.range.units !== "self"
  && !["eldritch-blast", "scorching-ray", "magic-missile", "dragons-breath", "ice-knife", "chaos-bolt"]
    .includes(activity.item.system.identifier);
const numericDuration = units => ({ round: 6, minute: 60, hour: 3600, day: 86400 })[units] ?? 0;

export function metamagicOptions(activity) {
  const item = resourceFor(activity.actor);
  return optionsFor(item).filter(key => {
    const range = activity.range;
    const duration = activity.duration;
    const cost = key === "twinned" ? Math.max(1, levelOf(activity)) : metamagic[key]?.[2];
    if (!cost || cost > points(item) || delayed.has(key)) return false;
    switch (key) {
      case "distant": return range?.units === "touch" || Number(range?.value) >= 5 && range?.units === "ft";
      case "extended": return numericDuration(duration?.units) * Number(duration?.value) >= 60
        && numericDuration(duration?.units) * Number(duration?.value) < 86400;
      case "quickened": return activity.activation.type === "action" && activity.activation.value === 1;
      case "heightened":
      case "careful": return activity.type === "save" || [...activity.item.system.activities.values()].some(a => a.type === "save");
      case "transmuted": return activity.damage?.parts.some(part => [...part.types].some(type => elementsWithPoison.includes(type)));
      case "twinned": return single(activity);
      default: return true;
    }
  });
}

async function choose(activity, usage, dialog, message, options, item) {
  const result = await form(item.name, select("key", text("Metamagic", "Метамагия"),
    [["none", text("Cast normally", "Обычное сотворение")], ...options.map(key => [key, label(key)])]), {
    modal: true, cancelLabel: text("Cancel spell", "Отменить заклинание")
  });
  if (!result) return;
  const key = result.get("key");
  if (key === "none") return activity.use({ ...usage, dlaMetamagic: false }, dialog, message);
  if (!options.includes(key)) return;
  const mark = { key, feat: item.id };
  if (key === "transmuted") {
    const response = await form(label(key), select("damage", text("Damage type", "Тип урона"),
      elementsWithPoison.map(type => [type, CONFIG.DND5E.damageTypes[type].label])), { modal: true });
    mark.damage = response?.get("damage");
    if (!elementsWithPoison.includes(mark.damage)) return;
  }
  if (["careful", "heightened", "twinned"].includes(key)) {
    const chosen = message.data?.system?.targets ?? [];
    const all = [...(canvas.scene?.tokens ?? [])].filter(token => token.actor && (!token.hidden || game.user.isGM));
    const rows = all.map(token => [token.uuid, token.name]);
    if (key === "careful") {
      const response = await form(label(key), rows.map(([uuid, name]) =>
        `<label class="form-group"><span>${escape(name)}</span><input type="checkbox" name="target" value="${escape(uuid)}"></label>`)
        .join(""), { modal: true });
      if (!response) return;
      mark.targets = response.getAll("target").filter(id => rows.some(([uuid]) => uuid === id))
        .slice(0, Math.max(1, activity.actor.system.abilities.cha.mod));
      if (!mark.targets.length) return;
    } else {
      const allowed = key === "twinned" ? rows.filter(([id]) => !chosen.some(record => record.token === id)) : rows;
      if (!allowed.length || (key === "twinned" && chosen.length !== 1)) {
        ui.notifications.warn(text("Select the spell’s original target first.", "Сначала выберите исходную цель заклинания."));
        return;
      }
      const response = await form(label(key), select("target", text("Target", "Цель"), allowed), { modal: true });
      const token = all.find(token => token.uuid === response?.get("target"));
      if (!token) return;
      mark.targets = [token.uuid];
      if (key === "twinned") foundry.utils.setProperty(message.data, "system.targets", [...chosen, targetDescriptor(token)]);
    }
  }
  return activity.use({ ...usage, dlaMetamagic: mark }, dialog, message);
}

function configure(activity, mark, message) {
  const { item } = activity;
  const { key } = mark;
  foundry.utils.setProperty(message.data, itemFlag, mark);
  if (item.getFlag(MODULE, "metamagic")?.key === key) return;
  const itemPatch = { [itemFlag]: mark };
  const property = (name, value) => {
    const source = activity._source[name];
    if (Object.hasOwn(source ?? {}, "override")) {
      itemPatch[`system.activities.${activity.id}.${name}`] = { ...value, override: true };
    } else itemPatch[`system.${name}`] = value;
  };
  if (key === "distant") {
    property("range", { units: "ft", value: activity.range.units === "touch" ? "30" : String(+activity.range.value * 2) });
  }
  if (key === "extended") {
    const seconds = numericDuration(activity.duration.units) * Number(activity.duration.value) * 2;
    const units = seconds <= 86400 ? activity.duration.units : "hour";
    property("duration", { ...activity.duration, units, value: String(Math.min(seconds, 86400) / numericDuration(units)) });
  }
  if (key === "quickened") property("activation", { type: "bonus", value: 1 });
  if (key === "twinned") property("target", { ...activity.target, affects: { ...activity.target.affects, count: "2" } });
  item.updateSource(itemPatch);
}

function registerCast(supported) {
  Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog, message) => {
    if (!supported() || activity.item.type !== "spell" || !activity.actor?.isOwner || revisedDocument(activity.item)
      || activity.flags?.[MODULE]?.continuation) return;
    const resource = resourceFor(activity.actor);
    if (!resource || usage.consume === false) return;
    if (usage.dlaMetamagic && usage.dlaMetamagic.feat === resource.id) {
      configure(activity, usage.dlaMetamagic, message);
      return;
    }
    if (usage.dlaMetamagic === false) return;
    const options = metamagicOptions(activity);
    if (!options.length) return;
    void runOnce(`${activity.uuid}.metamagic`, () => choose(activity, usage, dialog, message, options, resource));
    return false;
  });
  Hooks.on("dnd5e.activityConsumption", (activity, usage, _message, updates) => {
    const mark = usage.dlaMetamagic;
    if (!supported() || !mark || usage.consume === false) return;
    const item = resourceFor(activity.actor);
    if (!item || item.id !== mark.feat || !optionsFor(item).includes(mark.key)) return false;
    const cost = mark.key === "twinned" ? Math.max(1, levelOf(activity)) : metamagic[mark.key][2];
    if (points(item) < cost || (mark.key === "twinned" && Number(usage.scaling) > 0
      && ["hold-person", "invisibility", "fly", "banishment", "blindness-deafness", "charm-person"]
        .includes(activity.item.system.identifier))) {
      ui.notifications.warn(text("Insufficient sorcery points or the spell cannot be twinned at this slot level.",
        "Недостаточно очков чародейства или выбранный круг не позволяет удвоить заклинание."));
      return false;
    }
    let remaining = cost;
    for (const pool of [item, sorceryPool(activity.actor)]) {
      if (!pool || !remaining) continue;
      const spend = Math.min(remaining, availableUses(pool));
      if (!spend) continue;
      const delta = updates.item.find(entry => entry._id === pool.id);
      const spent = pool.system.uses.spent + spend;
      if (delta) delta["system.uses.spent"] = spent;
      else updates.item.push({ _id: pool.id, "system.uses.spent": spent });
      remaining -= spend;
    }
  });
  Hooks.on("dnd5e.preRollDamageV2", (process, _dialog, message) => {
    if (!supported() || process.subject?.item?.type !== "spell") return;
    const origin = originMessage(message.data?.system?.origin ?? process.origin);
    const mark = magicFrom(origin);
    if (mark?.key !== "transmuted" || !elementsWithPoison.includes(mark.damage)) return;
    for (const roll of process.rolls) {
      const types = [...(roll.options?.types ?? [])];
      if (elementsWithPoison.includes(roll.options?.type) || types.some(type => elementsWithPoison.includes(type))) {
        roll.options.type = mark.damage;
        roll.options.types = [...new Set(types.map(type => elementsWithPoison.includes(type) ? mark.damage : type))];
      }
    }
  });
}

function installRerolls(supported) {
  const D20 = CONFIG.Dice.D20Roll;
  const rollD20 = D20.buildEvaluate;
  D20.buildEvaluate = async function (rolls, config, message) {
    await rollD20.call(this, rolls, config, message);
    const activity = config.subject;
    if (!supported() || activity?.item?.type !== "spell" || !config.hookNames?.includes("attack")) return;
    const item = resourceFor(activity.actor);
    const cost = metamagic.seeking[2];
    const targets = message.data?.system?.targets ?? [];
    const roll = rolls[0];
    if (!roll?.d20?.results?.length || !targets.length || !optionsFor(item).includes("seeking") || points(item) < cost
      || roll.isCritical || !roll.isFumble && targets.every(target => roll.total >= target.ac)) return;
    if (!await form(label("seeking"), `<p>${text("Reroll the missed attack?", "Перебросить промахнувшуюся атаку?")}</p>`,
      { modal: true }) || !await spendPoints(item, cost)) return;
    const die = roll.d20;
    const replacement = await new Roll("1d20").evaluate();
    for (const result of die.results) result.active = false;
    die.results.push({ result: replacement.total, active: true });
    roll._total = roll._evaluateTotal();
  };
  const Damage = CONFIG.Dice.DamageRoll;
  const rollDamage = Damage.buildEvaluate;
  Damage.buildEvaluate = async function (rolls, config, message) {
    await rollDamage.call(this, rolls, config, message);
    const activity = config.subject;
    if (!supported() || activity?.item?.type !== "spell") return;
    const item = resourceFor(activity.actor);
    if (!optionsFor(item).includes("empowered") || points(item) < 1) return;
    const entries = rolls.flatMap(roll => roll.dice.flatMap(die => die.results.filter(r => r.active)
      .map(result => ({ roll, die, result }))));
    if (!entries.length) return;
    const response = await form(label("empowered"), entries.map(({ die, result }, id) =>
      `<label class="form-group"><span>d${die.faces} → ${result.result}</span><input type="checkbox" name="die" value="${id}"></label>`)
      .join(""), { modal: true, cancelLabel: text("Keep dice", "Оставить бросок") });
    const indices = response?.getAll("die")?.slice(0, Math.max(1, activity.actor.system.abilities.cha.mod))
      .map(Number).filter(id => entries[id]) ?? [];
    if (!indices.length || !await spendPoints(item, 1)) return;
    for (const id of indices) {
      const { roll, die, result } = entries[id];
      result.active = false;
      const reroll = await new Roll(`1d${die.faces}${die.modifiers.filter(m => m.startsWith("min")).join("")}`).evaluate();
      die.results.push({ result: reroll.total, active: true });
      roll._total = roll._evaluateTotal();
    }
  };
}

export function registerMetamagic(supported) {
  registerCast(supported);
  Hooks.once("setup", () => installRerolls(supported));
}
