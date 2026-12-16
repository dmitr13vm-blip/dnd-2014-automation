import { measureWithin } from "../geometry.mjs";
import { escape, form, readDocument, select } from "../paladin/foundry.mjs";
import { attackModeOf } from "../paladin/smite.mjs";
import { legacyDocument } from "../sources.mjs";
import { scales, steps } from "./profiles.mjs";
import { MODULE, enabled, has, level, meta, tr } from "./shared.mjs";

const domainDamage={
  nature:["cold","fire","lightning"],tempest:["thunder"],forge:["fire"],death:["necrotic"],
  life:["radiant"],twilight:["radiant"],trickery:["poison"],order:["psychic"]
};
const helpless=["incapacitated","dead","paralyzed","stunned","petrified","unconscious"];
const near=(a,b)=>a.parent===b.parent && measureWithin(a,b,5);
const primaryType=activity=>[...(activity.item.system.damage?.base?.types??activity.damage?.parts?.[0]?.types??[])][0];

// A turn is any combatant's turn. A cycle lasts from the character's own turn to the next.
function marker(actor,source,kind) {
  const combat=game.combats?.active;
  if (!combat?.started || combat.turn==null) return null;
  const {id,round,turn,turns}=combat;
  if (kind==="sneak-attack") return [id,round,turns[turn]?.id??turn].join(".");
  const index=turns.findIndex(c=>c.actor?.uuid===actor.uuid && (!source || c.tokenId===source.id));
  if (index<0 || (kind==="divine-strike" && index!==turn)) return false;
  return [id,round-Number(turn<index),turns[index].id].join(".");
}

function sneakReason(attack,actor,source,target) {
  const roll=attack.rolls[0];
  if (!roll || roll.hasDisadvantage) return;
  if (roll.hasAdvantage) return tr("Advantage","Преимущество");
  const check=tr("Confirm another active enemy of the target within 5 ft",
    "Подтвердите, что в 5 футах от цели есть другой её враг, способный действовать");
  // Disposition alone is not a reliable indicator of enmity. Do not reveal hidden tokens.
  const reasons=[];
  if (!target?.parent?.grid || !source || source.parent!==target.parent) reasons.push(check);
  else {
    const others=[...target.parent.tokens].filter(t=>t.actor && t.id!==source.id && t.id!==target.id && !t.hidden);
    if (others.some(t=>near(t,target) && !helpless.some(s=>t.actor.statuses?.has(s)))) reasons.push(check);
    if (has(actor,"rogue","rakish-audacity") && near(source,target) && !others.some(t=>near(t,source))) {
      reasons.push(tr("Rakish Audacity · confirm no other creature within 5 ft of you",
        "Лихая удаль · подтвердите, что рядом с вами в 5 футах есть только цель"));
    }
  }
  if (has(actor,"rogue","insightful-fighting")) reasons.push(tr("Confirm active Insightful Fighting against this target",
    "Подтвердите, что на эту цель действует «Проницательный бой»"));
  return reasons.join(tr(" or "," или "));
}

export async function classStrikes(attack,activity,targets,untargeted=false) {
  const {actor,item}=activity;
  if (!actor?.isOwner || !attack.isContentVisible || item?.type!=="weapon" || !legacyDocument(item)
      || (untargeted ? targets.length!==0 : targets.length!==1)
      || !["mwak","rwak"].includes(activity.getActionType?.(attackModeOf(attack)))) return [];
  const sneak=has(actor,"rogue","sneak-attack");
  const divine=has(actor,"cleric","blessed-strikes") || has(actor,"cleric","divine-strike");
  if (!sneak && !divine) return [];
  const source=attack.getAssociatedToken?.();
  const target=readDocument(targets[0]?.token);
  const primary=primaryType(activity);
  const rows=[];
  const offer=async(feature,dice,types,reason)=>{
    const kind=meta(feature).id,turn=marker(actor,source,kind);
    if (!types?.length || !types[0] || turn===false || (turn && feature.getFlag(MODULE,"strikeTurn")===turn)) return;
    const label=tr("Damage","Урон")+" · "+dice;
    const response=await form(feature.name,"<p>"+escape(targets[0]?.name??tr("Confirm a hit","Подтвердите попадание"))+"</p>"+
      (reason?"<p>"+escape(reason)+"</p>":"")+select("damageType",label,types.map(t=>[t,globalThis.CONFIG?.DND5E?.damageTypes?.[t]?.label??t])),
      {modal:true,cancelLabel:tr("Skip","Пропустить")});
    const type=response?.get("damageType");
    if (!types.includes(type) || !enabled(feature) || marker(actor,source,kind)!==turn
      || (turn && feature.getFlag(MODULE,"strikeTurn")===turn)) return;
    const properties=[...item.system.properties??[]].filter(p=>["mgc","sil","ada"].includes(p));
    rows.push({roll:{parts:[dice],data:{},options:{type,types:[type],properties}},
      commit:async()=>{if (turn && actor.items.has(feature.id)) await feature.setFlag(MODULE,"strikeTurn",turn);}});
  };
  if (sneak && (item.system.properties?.has("fin") || ["simpleR","martialR"].includes(item.system.type?.value))) {
    const reason=sneakReason(attack,actor,source,target);
    if (reason) await offer(sneak,steps(scales.rogue["sneak-attack"],level(actor,"rogue")),[primary],reason);
  }
  if (divine) {
    const {id,path}=meta(divine);
    if (id==="blessed-strikes") await offer(divine,"1d8",["radiant"]);
    else await offer(divine,steps(scales.cleric["divine-strike"],level(actor,"cleric")),path==="war"?[primary]:domainDamage[path]);
  }
  return rows;
}
