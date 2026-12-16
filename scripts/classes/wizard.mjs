import { legacyDocument, sourceAllowed } from "../sources.mjs";
import { MODULE, has, tr } from "./shared.mjs";
import { chooseMany } from "./spells.mjs";

const bookSpell=s=>legacyDocument(s) && s.system.sourceItem==="class:wizard" && sourceAllowed(s);
const bookSpells=actor=>actor.itemTypes.spell.filter(bookSpell);
export async function wizardChoices(actor) {
  const mastery=has(actor,"wizard","spell-mastery");
  const signature=has(actor,"wizard","signature-spells");
  const spells=bookSpells(actor);
  const rows=l=>spells.filter(s=>s.system.level===l).map(s=>({id:s.id,name:s.name,level:l}));
  if (mastery) {
    for (const n of [1,2]) {
      const current=mastery.getFlag(MODULE,"level"+n);
      if (rows(n).some(s=>s.id===current)) continue;
      const [pick]=await chooseMany(mastery.name+" · "+n,rows(n),1);
      if (pick && actor.items.has(pick.id)) await mastery.setFlag(MODULE,"level"+n,pick.id);
    }
  }
  if (signature) {
    const known=signature.getFlag(MODULE,"signature")??[];
    const valid=rows(3).filter(s=>known.includes(s.id)).map(s=>s.id);
    const choices=await chooseMany(signature.name,rows(3).filter(s=>!valid.includes(s.id)),2-valid.length);
    if (choices.length) await signature.setFlag(MODULE,"signature",[...valid,...choices.map(s=>s.id)]);
  }
}
export function prepareSignature(actor,feature) {
  const ids=feature.flags?.[MODULE]?.signature??[];
  for (const item of actor.itemTypes.spell??[]) {
    if (ids.includes(item.id) && bookSpell(item) && item.system.level===3) item.system.prepared=2;
  }
}
export function freeWizardCast(actor,item,usage) {
  if (!usage?.consume?.spellSlot || usage.scaling || item?.type!=="spell" || item.system.sourceItem!=="class:wizard"
    || !item.system.prepared || !bookSpell(item)) return;
  const n=item.system.level;
  if (n===1 || n===2) {
    if (has(actor,"wizard","spell-mastery")?.getFlag(MODULE,"level"+n)===item.id) return {free:true};
  }
  if (n!==3) return;
  const feature=has(actor,"wizard","signature-spells");
  if (feature?.getFlag(MODULE,"signature")?.includes(item.id) && !feature.getFlag(MODULE,"spent")?.includes(item.id)) return {free:true,feature};
}
export function registerWizard(supported) {
  Hooks.on("dnd5e.preActivityConsumption",({actor,item},usage)=>{
    if (!supported() || !actor?.isOwner || item?.type!=="spell") return;
    const grant=freeWizardCast(actor,item,usage);
    if (!grant) return;
    usage.consume.spellSlot=false;
    if (grant.feature) usage.dlaSignature=grant.feature.id;
  });
  Hooks.on("dnd5e.activityConsumption",({actor,item},usage,_message,updates)=>{
    if (!usage.dlaSignature || !supported()) return;
    const feature=has(actor,"wizard","signature-spells");
    if (feature?.id!==usage.dlaSignature) return false;
    const spent=feature.getFlag(MODULE,"spent")??[];
    if (spent.includes(item.id)) {
      ui.notifications.warn(tr("Free casting already used","Бесплатное применение уже потрачено"));
      return false;
    }
    updates.item.push({_id:feature.id,["flags."+MODULE+".spent"]:[...spent,item.id]});
  });
}
