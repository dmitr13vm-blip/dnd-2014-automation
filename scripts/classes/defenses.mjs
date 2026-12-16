import { deferDamage, reduceIncoming } from "../damage.mjs";
import { activeToken, availableUses, noTotalCover, runOnce } from "../paladin/foundry.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { attackModeOf } from "../paladin/smite.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { legacyDocument, sourceAllowed } from "../sources.mjs";
import { MODULE, has, level, tr } from "./shared.mjs";
import { singing } from "./passives.mjs";

const raw=Symbol("classDamage"),handled=Symbol("classDefense");
const wardOf=actor=>has(actor,"wizard","arcane-ward");
const activeWard=actor=>{
  const item=wardOf(actor);
  return item?.flags?.[MODULE]?.ward && availableUses(item)?item:null;
};
const message=options=>options.originatingMessage??options.origin;
const dodgeOf=actor=>has(actor,"rogue","uncanny-dodge") || has(actor,"ranger","uncanny-dodge");
const parryOf=actor=>has(actor,"fighter","parry") && has(actor,"fighter","combat-superiority");
const songOf=actor=>has(actor,"wizard","song-of-defense") && singing(actor);
const addSlot=(key,slot)=>({id:"slot-"+key,name:(key==="pact"?tr("Pact","Договор"):tr("Slot","Ячейка"))+" "+slot.level+" · −"+(5*slot.level)});
export function defenses(actor,options) {
  const song=songOf(actor),dodge=dodgeOf(actor),parry=parryOf(actor);
  if (!song && !dodge && !parry) return [];
  const token=activeToken(actor);
  if (!reactionAvailable(token) || ["incapacitated","dead","unconscious","paralyzed","stunned","petrified"].some(s=>actor.statuses.has(s))) return [];
  const chat=message(options);
  const attack=chat?.getOriginatingMessage?.()??chat;
  const source=attack?.type==="attack" && attack.getAssociatedToken?.();
  const choices=[];
  if (source && source!==token && source.parent===token.parent) {
    if (dodge && !source.hidden && !source.actor?.statuses?.has("invisible") && !actor.statuses.has("blinded") && noTotalCover(token,source)) {
      choices.push({id:"dodge",name:dodge.name});
    }
    const activity=attack.getAssociatedActivity?.();
    if (availableUses(parry)>0 && ["mwak","msak"].includes(activity?.getActionType?.(attackModeOf(attack)))) {
      choices.push({id:"parry",name:has(actor,"fighter","parry").name});
    }
  }
  if (song) for (const [k,s] of Object.entries(actor.system.spells??{})) {
    if (s.value>0 && s.level && /^(spell[1-9]|pact)$/.test(k)) choices.push(addSlot(k,s));
  }
  return choices;
}
export async function absorbWard(actor,parts,options) {
  const ward=activeWard(actor);
  if (!ward) return parts;
  // The ward has no resistance or vulnerability of its own.
  const result=reduceIncoming(parts,{multiplier:options.multiplier},availableUses(ward));
  if (!result.used) return parts;
  await ward.update({"system.uses.spent":ward.system.uses.spent+Math.floor(result.used)});
  return result.parts;
}
async function resolve(actor,amount,options) {
  let parts=options[raw],multiplier=options.multiplier??1;
  try {
    parts=await absorbWard(actor,parts,options);
    if (parts!==options[raw]) amount=actor.calculateDamage(parts,{...options,[handled]:true})?.amount??amount;
    const choices=amount>0?defenses(actor,options):[];
    if (choices.length) {
      const selected=await chooseFor(actor,"class-defend",{amount,name:choices.map(c=>c.name).join(" / ")},{reaction:true,choices});
      if (selected==="dodge" && dodgeOf(actor)) multiplier/=2;
      if (selected==="parry" && availableUses(parryOf(actor))) {
        const pool=parryOf(actor),l=level(actor,"fighter");
        const roll=await new Roll((l>=18?"1d12":l>=10?"1d10":"1d8")+" + @dex",{dex:actor.system.abilities.dex.mod}).evaluate();
        await pool.update({"system.uses.spent":pool.system.uses.spent+1});
        parts=reduceIncoming(parts,options,Math.max(0,roll.total)).parts;
        await roll.toMessage({speaker:ChatMessage.getSpeaker({actor}),flavor:tr("Parry","Парирование")},{rollMode:inheritedRollMode(message(options)??{})});
      }
      if (selected?.startsWith("slot-") && songOf(actor)) {
        const k=selected.slice(5),slot=actor.system.spells[k];
        if (slot?.value>0) {
          await actor.update({["system.spells."+k+".value"]:slot.value-1});
          parts=reduceIncoming(parts,options,slot.level*5).parts;
        }
      }
    }
  } catch (error) {
    Hooks.onError(MODULE,error,{log:"error",notify:"error"});
  }
  return actor.applyDamage(parts,{...options,multiplier,[handled]:true});
}
export async function rechargeWard(actor,spellLevel) {
  const ward=wardOf(actor);
  if (!ward || !(spellLevel>0)) return;
  const current=ward.flags?.[MODULE]?.ward;
  if (!current && !await chooseFor(actor,"class-ward",{name:ward.name})) return;
  if (wardOf(actor)!==ward) return;
  await ward.update({["flags."+MODULE+".ward"]:true,
    "system.uses.spent":current?Math.max(0,ward.system.uses.spent-2*spellLevel):0});
}
export function registerDefenses(supported) {
  Hooks.on("dnd5e.postUseActivity",({actor,item,flags},usage)=>{
    if (flags?.[MODULE]?.continuation) return;
    if (!supported() || !actor?.isOwner || item?.type!=="spell" || item.system.school!=="abj" || !item.system.level
      || !legacyDocument(item) || !sourceAllowed(item) || !wardOf(actor)) return;
    void runOnce(actor.uuid+".ward",()=>rechargeWard(actor,item.system.level+(Number(usage.scaling)||0)));
  });
  Hooks.on("dnd5e.preCalculateDamage",(actor,parts,options)=>{
    if (supported() && actor?.isOwner && !options[handled] && (activeWard(actor) || dodgeOf(actor) || parryOf(actor) || songOf(actor))
        && parts.some(p=>p.value>0 && !["healing","temphp","maximum"].includes(p.type))) {
      options[raw]=parts.map(p=>({...p}));
    }
  });
  Hooks.on("dnd5e.preApplyDamage",(actor,amount,_changes,options)=>{
    if (!supported() || !actor?.isOwner || options[handled] || !options[raw] || options.only==="healing" || options.multiplier<=0) return;
    if (!activeWard(actor) && !(amount>0 && defenses(actor,options).length)) return;
    return deferDamage(actor,options,()=>resolve(actor,amount,options));
  });
}
