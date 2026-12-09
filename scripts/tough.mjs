import { runOnce } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const TOUGH_EFFECT = "DlaBgEdede1e0004";
const OVERALL = "system.attributes.hp.bonuses.overall";
const PER_LEVEL = "system.attributes.hp.bonuses.level";

function toughBonus(effect) {
  return effect.parent?.type === "feat" && effect.parent.system.identifier === "tough"
    && effect.system.changes.every(change => [OVERALL, PER_LEVEL].includes(change.key));
}

async function migrateTough(item) {
  const effect = item.effects.get(TOUGH_EFFECT) ?? item.effects.find(toughBonus);
  if (!effect || effect.getFlag(MODULE, "toughInHitPoints")) return;
  const changes = effect.system.toObject().changes;
  const old = changes.find(change => change.key === OVERALL && change.type === "add"
    && change.value === "2 * @details.level");
  const bonus = changes.find(change => change.key === PER_LEVEL && change.type === "add" && change.value === "2");
  if (old && !bonus) Object.assign(old, { key: PER_LEVEL, value: "2" });
  if (!old && !bonus) return;
  await effect.update({ "system.changes": changes,
    ...(toughBonus(effect) && effect.disabled ? { disabled: false } : {}),
    [`flags.${MODULE}.toughInHitPoints`]: true });
}

export function registerTough(supported) {
  Hooks.once("setup", () => {
    // The system skips concealed effects in the Effects tab and still attributes them in Hit Points.
    const Effect = CONFIG.ActiveEffect?.documentClass;
    const descriptor = Effect && Object.getOwnPropertyDescriptor(Effect.prototype, "isConcealed");
    if (!descriptor?.get) return;
    Object.defineProperty(Effect.prototype, "isConcealed", {
      ...descriptor,
      get() { return (supported() && toughBonus(this)) || descriptor.get.call(this); }
    });
  });
  Hooks.on("renderCharacterActorSheet", ({ actor }) => {
    if (!supported() || !actor?.isOwner) return;
    for (const item of actor.itemTypes.feat.filter(item => item.system.identifier === "tough" && item.getFlag(MODULE, "originFeature"))) {
      void runOnce(`${item.uuid}.tough-per-level`, () => migrateTough(item));
    }
  });
}
