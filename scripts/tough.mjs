import { runOnce } from "./paladin/foundry.mjs";

const OVERALL = "system.attributes.hp.bonuses.overall";
const PER_LEVEL = "system.attributes.hp.bonuses.level";

async function migrateTough(item) {
  const effect = item.effects.get("DlaBgEdede1e0004");
  if (!effect) return;
  const changes = effect.system.toObject().changes;
  const bonus = changes.find(change => change.key === OVERALL && change.type === "add"
    && change.value === "2 * @details.level");
  if (!bonus || changes.some(change => change.key === PER_LEVEL)) return;
  bonus.key = PER_LEVEL;
  bonus.value = "2";
  await effect.update({ "system.changes": changes });
}

export function registerTough(supported) {
  Hooks.on("renderCharacterActorSheet", ({ actor }) => {
    if (!supported() || !actor?.isOwner) return;
    for (const item of actor.itemTypes.feat.filter(item => item.system.identifier === "tough" && item.effects.has("DlaBgEdede1e0004"))) {
      void runOnce(`${item.uuid}.tough-per-level`, () => migrateTough(item));
    }
  });
}
