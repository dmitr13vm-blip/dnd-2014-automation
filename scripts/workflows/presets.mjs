import { contentLanguage } from "../content-language.mjs";
import { newStep, newWorkflow } from "./schema.mjs";

const step = (type, options={}) => ({ ...newStep(type), ...options });
const check = (left, operator, right="") => ({ left, operator, right });
const locale = (en, ru) => contentLanguage() === "ru" ? ru : en;
const ask = (en, ru) => step("confirm", { prompt: locale(en, ru), as: "accepted" });
const chosen = (...then) => step("if", { ...check("@vars.accepted", "truthy"), then });

const preset = (id, event, options) => ({ ...newWorkflow(id, event), ...options });
export const PRESETS = {
  stunning(id) {
    return preset(id, "attackHit", { name: locale("Stunning strike", "Ошеломляющий удар"),
      checks: [check("@event.attackType", "eq", "mwak"), check("@vars.targets.count", "gt", "0")],
      steps: [ask("Spend ki to try to stun the target?", "Потратить ци, чтобы ошеломить цель?"), chosen(
        step("spend", { resource: "pool", pool: "ki", formula: "1" }),
        step("save", { ability: "con", as: "stunSave" }),
        step("if", { ...check("@vars.stunSave.failed", "truthy"), then: [
          step("effect", { key: "stun", unit: "turns", duration: "1", expiry: "sourceEnd", statuses: ["stunned"] })
        ] })
      )] });
  },
  deflection(id) {
    return preset(id, "beforeDamage", { name: locale("Missile damage reduction", "Снижение урона от снаряда"),
      checks: [check("@event.attackType", "eq", "rwak"), check("@event.amount", "gt", "0")],
      steps: [ask("Use your reaction to deflect the missile?", "Потратить реакцию, чтобы отразить снаряд?"), chosen(
        step("spend", { resource: "reaction" }),
        step("reduceDamage", { formula: "1d10 + @abilities.dex.mod + @classes.monk.levels" })
      )] });
  },
  retaliation(id) {
    return preset(id, "damageTaken", { name: locale("Fiery retaliation", "Огненное возмездие"),
      checks: [check("@event.amount", "gt", "0"), check("@source.id", "truthy")],
      steps: [ask("Use your reaction to retaliate?", "Использовать реакцию для ответного урона?"), chosen(
        step("spend", { resource: "reaction" }),
        step("save", { subject: "source", ability: "dex", dc: "8 + @prof + @abilities.cha.mod", as: "retaliation" }),
        step("if", { ...check("@vars.retaliation.failed", "truthy"),
          then: [step("damage", { subject: "source", damageType: "fire", formula: "2d10", magical: true })],
          otherwise: [step("damage", { subject: "source", damageType: "fire", formula: "floor(2d10 / 2)", magical: true })]
        })
      )] });
  },
  wave(id) {
    return preset(id, "manual", { name: locale("Force wave", "Силовая волна"),
      steps: [
        step("targets", { selection: "nearby", range: "15", limit: "12", relation: "enemy" }),
        step("if", { ...check("@vars.targets.count", "gt", "0"), then: [
          step("roll", { formula: "2d6", show: false, as: "waveDamage" }),
          step("each", { steps: [
            step("save", { ability: "str", as: "waveSave" }),
            step("if", { ...check("@vars.waveSave.failed", "truthy"),
              then: [step("damage", { formula: "@vars.waveDamage", damageType: "force", magical: true }),
                step("effect", { key: "prone", duration: "0", statuses: ["prone"] })],
              otherwise: [step("damage", { formula: "floor(@vars.waveDamage / 2)", damageType: "force", magical: true })]
            })
          ] })
        ] })
      ] });
  },
  regeneration(id) {
    return preset(id, "turnStart", { name: locale("Regeneration", "Регенерация"),
      checks: [check("@actor.hp", "gt", "0"), check("@actor.hp", "lt", "@actor.maxHP")],
      steps: [step("heal", { formula: "10" })] });
  },
  smite(id) {
    return preset(id, "attackHit", { name: locale("Radiant strike", "Удар излучением"),
      checks: [check("@event.attackType", "eq", "mwak"), check("@event.weapon", "truthy")],
      steps: [ask("Spend a first-level slot on radiant damage?", "Потратить ячейку 1-го уровня на урон излучением?"), chosen(
        step("spend", { resource: "slot", slot: "spell1" }),
        step("addDamage", { formula: "2d8", damageType: "radiant", magical: true })
      )] });
  }
};
