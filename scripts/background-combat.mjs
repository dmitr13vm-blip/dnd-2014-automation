import { automationEnabled } from "./rule-config.mjs";
import { availableUses, escape, form, local, readDocument, runOnce, select, sendNotice, spendUses } from "./paladin/foundry.mjs";
import { isMeleeWeapon, MODULE } from "./paladin/rules.mjs";
import { rollSpellSave } from "./paladin/spell-saves.mjs";

const giants = {
  cloud: { dice: "1d4", type: "thunder", save: "wis" },
  fire: { dice: "1d10", type: "fire" },
  frost: { dice: "1d6", type: "cold", save: "con" },
  hill: { dice: "1d6", save: "str" },
  stone: { dice: "1d6", type: "force", save: "str" },
  storm: { dice: "1d6", type: "lightning", save: "con" }
};

function feature(actor, key) {
  return actor?.itemTypes?.feat?.find(item => item.system.identifier === key && item.getFlag(MODULE, "originFeature") && automationEnabled("origins", item));
}

function currentTurn() {
  const combat = game.combats?.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : null;
}

function useInTurn(feat, turn) {
  return feat?.isOwner && availableUses(feat) && (!turn || feat.getFlag(MODULE, "backgroundCombatTurn") !== turn);
}

async function giantChoice(feat) {
  if (feat.getFlag(MODULE, "giantStrike")) return feat.getFlag(MODULE, "giantStrike");
  const strike = Object.keys(giants).map(key => [key, local(`GiantStrike.${key}`)]);
  const ability = ["str", "con"].map(key => [key, CONFIG.DND5E.abilities[key].label]);
  const picked = await form(feat.name, select("origin", local("GiantStrike.Choose"), strike)
    + select("ability", local("BackgroundMagic.Ability"), ability), { modal: true });
  const origin = picked?.get("origin");
  if (!Object.hasOwn(giants, origin)) return;
  const selection = { origin, ability: picked.get("ability") === "str" ? "str" : "con" };
  await feat.setFlag(MODULE, "giantStrike", selection);
  return selection;
}

function damageRoll(formula, type) {
  return { parts: [formula], data: {}, options: { type, types: [type], properties: [] } };
}

export async function backgroundAttackRiders(attack, activity, targets) {
  const { actor, item } = activity;
  if (item.type !== "weapon" || targets.length !== 1) return [];
  const scout = feature(actor, "squire-of-solamnia");
  const giant = feature(actor, "strike-of-the-giants");
  if (!scout && !giant) return [];
  const turn = currentTurn();
  const [target] = targets;
  const [baseType] = item.system.damage?.base?.types ?? [];
  const result = [];
  if (baseType && useInTurn(scout, turn) && attack.getFlag(MODULE, "preciseStrike") === scout.id) {
    result.push({ feat: scout, roll: damageRoll("1d8", baseType), turn });
  }
  if (!useInTurn(giant, turn) || !isMeleeWeapon(item) && !item.system.properties?.has("thr")) return result;
  if (activity.getActionType(attack.system.mode) !== "mwak" && !item.system.properties?.has("thr")) return result;
  const choice = await giantChoice(giant);
  if (!choice) return result;
  const strike = giants[choice.origin];
  const type = strike.type ?? baseType;
  if (!type || !(await form(giant.name, `<p>${escape(local(`GiantStrike.${choice.origin}`))}</p>`, { modal: true }))) return result;
  result.push({ feat: giant, roll: damageRoll(strike.dice, type), turn,
    effect: strike.save && { origin: choice.origin, dc: 8 + actor.system.attributes.prof + actor.system.abilities[choice.ability].mod,
      token: target.token } });
  return result;
}

export async function finishBackgroundRiders(riders, message) {
  for (const rider of riders) {
    if (!await spendUses(rider.feat, 1)) continue;
    if (rider.turn) await rider.feat.setFlag(MODULE, "backgroundCombatTurn", rider.turn);
    if (rider.effect && message?.isOwner) await message.setFlag(MODULE, "giantStrikeReady", rider.effect);
  }
}

async function applyStrike(message, strike) {
  const authority = game.users.activeGM ?? message.author;
  const attack = message.getOriginatingMessage();
  const caster = attack?.getAssociatedActor();
  const target = readDocument(strike.token);
  const known = feature(caster, "strike-of-the-giants")?.getFlag(MODULE, "giantStrike");
  if (game.user.id !== authority?.id || !target?.actor?.isOwner || !caster?.isOwner || known?.origin !== strike.origin
    || attack?.type !== "attack" || !message.system.targets.some(entry => entry.token === strike.token)) return;
  const save = await rollSpellSave(target, { ability: giants[strike.origin].save, dc: strike.dc, origin: message,
    activity: attack.getAssociatedActivity(), phase: "giant-strike" });
  if (!save || save.total >= strike.dc) return;
  if (strike.origin === "hill") return target.actor.toggleStatusEffect("prone", { active: true });
  if (strike.origin === "stone") return sendNotice(caster, `<p>${escape(local("GiantStrike.Push", { target: target.name }))}</p>`);
  const recipient = strike.origin === "cloud" ? caster : target.actor;
  const changes = strike.origin === "frost" ? Object.keys(CONFIG.DND5E.movementTypes).map(key =>
    ({ key: `system.attributes.movement.${key}`, type: "override", value: 0 })) : [];
  await recipient.createEmbeddedDocuments("ActiveEffect", [{
    name: local(`GiantStrike.${strike.origin}`), img: "icons/magic/symbols/rune-sigil-black-pink.webp", type: "base",
    duration: { value: 6, units: "seconds" }, system: { changes },
    flags: { [MODULE]: { giantStrikeEffect: { caster: caster.uuid, target: target.uuid, kind: strike.origin } } }
  }]);
}

function marks(actor) {
  return actor?.effects?.filter(effect => !effect.disabled && !effect.isSuppressed && !effect.duration?.expired
    && effect.getFlag(MODULE, "giantStrikeEffect")) ?? [];
}

async function removeMarks(actor, predicate) {
  if (!actor?.isOwner) return;
  const ids = marks(actor).filter(effect => predicate(effect.getFlag(MODULE, "giantStrikeEffect"))).map(effect => effect.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

export function registerBackgroundCombat(supported) {
  Hooks.once("setup", () => {
    const Attack = CONFIG.DND5E.activityTypes.attack.documentClass;
    const roll = Attack.prototype.rollAttack;
    Attack.prototype.rollAttack = async function (config={}, dialog={}, message={}) {
      const feat = feature(this.actor, "squire-of-solamnia");
      const targets = message.data?.system?.targets ?? [...game.user.targets];
      if (supported() && this.item?.type === "weapon" && targets.length === 1 && useInTurn(feat, currentTurn())
        && await form(feat.name, `<p>${escape(local("PreciseStrike"))}</p>`, { modal: true })) {
        foundry.utils.setProperty(message, `data.flags.${MODULE}.preciseStrike`, feat.id);
      }
      return roll.call(this, config, dialog, message);
    };
  });
  const advance = actor => {
    const feat = feature(actor, "strike-of-the-giants");
    if (feat?.isOwner) void runOnce(`${feat.uuid}.giant-strike-choice`, () => giantChoice(feat));
  };
  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => { if (supported()) advance(actor); });
  Hooks.on("dnd5e.preRollAttackV2", (config, _dialog, message) => {
    if (!supported() || !config.subject?.actor) return;
    const actor = config.subject.actor;
    const [targetData] = message?.data?.system?.targets ?? [];
    const target = readDocument(targetData?.token);
    const marksOnActor = marks(actor).map(effect => effect.getFlag(MODULE, "giantStrikeEffect"));
    const cloud = mark => mark.kind === "cloud";
    const advantage = Boolean(message?.data?.flags?.[MODULE]?.preciseStrike)
      || marksOnActor.some(mark => cloud(mark) && mark.target === target?.uuid);
    const disadvantage = marksOnActor.some(mark => mark.kind === "storm")
      || marks(target?.actor).some(effect => {
        const mark = effect.getFlag(MODULE, "giantStrikeEffect");
        return cloud(mark) && readDocument(mark.target)?.actor?.uuid === actor.uuid;
      });
    for (const roll of config.rolls ?? []) {
      if (advantage) (roll.options ??= {}).advantage = true;
      if (disadvantage) (roll.options ??= {}).disadvantage = true;
    }
  });
  Hooks.on("updateChatMessage", (message, changes) => {
    const strike = changes.flags?.[MODULE]?.giantStrikeReady;
    if (supported() && strike) void runOnce(`${message.id}.giant-strike`, () => applyStrike(message, strike));
  });
  Hooks.on("createChatMessage", message => {
    if (!supported() || message.type !== "attack" && !(message.type === "usage" && message.getAssociatedItem()?.type === "spell")) return;
    const authority = game.users.activeGM ?? message.author;
    if (authority?.id === game.user.id) void removeMarks(message.getAssociatedActor(), mark => mark.kind === "cloud");
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || previous?.combatantId === current.combatantId && previous?.round === current.round) return;
    const caster = combat.combatants.get(current.combatantId)?.actor;
    if (!caster) return;
    for (const actor of new Set([...(combat.scene?.tokens ?? [])].map(token => token.actor))) {
      void removeMarks(actor, mark => mark.caster === caster.uuid);
    }
  });
}
