import { infusionPassives } from "./infusions.mjs";
import { prepareSignature } from "./wizard.mjs";
import { MODULE, enabled, meta, level } from "./shared.mjs";

const plus=(obj,key,value)=>{
  if (obj) obj[key]=[obj[key],value].filter(Boolean).join(" + ");
};
export const equipped = (actor,...types) => actor.itemTypes.equipment?.some(i=>i.system.equipped && types.includes(i.system.type.value));
export const canSing = actor=>!equipped(actor,"medium","heavy","shield") && !actor.statuses?.has("incapacitated");
export function singing(actor) {
  return actor.flags?.[MODULE]?.songUntil > globalThis.game?.time?.worldTime && canSing(actor);
}
export function styleKnown(actor,key) {
  return actor?.itemTypes?.feat?.some(i=>meta(i)?.kind==="style" && meta(i).id===key && enabled(i));
}
export function prepareClasses(system) {
  const actor=system.parent;
  const items=actor.itemTypes.feat?.filter(i=>meta(i) && enabled(i));
  if (!items?.length) return;
  if (items.some(i=>meta(i).id==="infuse-item")) infusionPassives(system);
  const byId=new Map(items.map(item=>[meta(item).id,item]));
  const has=id=>byId.has(id);
  const flags=(actor.flags.dnd5e??={});
  const {ac,movement,senses,init,hp,attunement}=system.attributes;
  const speed=movement?.speeds;
  const ft=(n,unit)=>unit==="m"?n*0.3:n;
  const sense=(id,n)=>{
    if (senses?.ranges) senses.ranges[id]=Math.max(senses.ranges[id]??0,ft(n,senses.units));
  };
  if (has("signature-spells")) prepareSignature(actor,byId.get("signature-spells"));
  if (has("jack-of-all-trades")) flags.jackOfAllTrades=true;
  if (has("reliable-talent")) flags.reliableTalent=true;
  if (has("remarkable-athlete")) flags.remarkableAthlete=true;
  if (has("improved-critical") || has("superior-critical")) {
    flags.weaponCriticalThreshold=Math.min(flags.weaponCriticalThreshold||20,has("superior-critical")?18:19);
  }
  for (const [id,ability] of [["dread-ambusher","wis"],["rakish-audacity","cha"],["tactical-wit","int"],["temporal-awareness","int"]]) {
    if (has(id)) plus(init?.roll,"bonus","@abilities."+ability+".mod");
  }
  if (has("draconic-resilience")) {
    ac?.calcs?.add("draconic");
    plus(hp?.bonuses,"overall",level(actor,"sorcerer"));
  }
  if (has("blind-fighting")) sense("blindsight",10);
  if (has("eyes-of-night")) sense("darkvision",300);
  if (has("eyes-of-the-dark")) sense("darkvision",120);
  if (has("umbral-sight")) {
    const raw=actor.itemTypes.race?.[0]?.system.senses?.ranges?.darkvision;
    sense("darkvision",raw ? Number(raw)+30 : 60);
  }
  if (has("tool-expertise")) for (const tool of Object.values(system.tools??{})) {
    if (tool.value===1) tool.value=2;
  }
  if (has("magic-item-adept") && attunement) {
    attunement.max=Math.max(attunement.max,has("magic-item-master")?6:has("magic-item-savant")?5:4);
  }
  if (has("soul-of-artifice")) plus(system.rolls?.ability?.save,"bonus",Array.from(actor.items).filter(i=>i.system.attuned).length);
  if (has("beguiling-influence")) for (const id of ["dec","per"]) {
    if (system.skills?.[id]?.value<1) system.skills[id].value=1;
  }
  if (has("survivalist")) for (const id of ["nat","sur"]) if (system.skills?.[id]?.value===1) system.skills[id].value=2;
  if (has("superior-mobility") && speed) for (const id of ["walk","climb","swim"]) {
    if (speed[id]) speed[id]+=ft(10,movement.units);
  }
  if (has("gift-of-the-sea") && speed) speed.swim=Math.max(speed.swim||0,ft(40,movement.units));
  if (has("oceanic-soul")) system.traits.dr.value.add("cold");
  if (has("thought-shield") || has("guarded-mind")) system.traits.dr.value.add("psychic");
  if (has("necrotic-husk") || has("inured-to-undeath")) system.traits.dr.value.add("necrotic");
  if (has("chemical-mastery")) for(const id of ["acid","poison"]) system.traits.dr.value.add(id);
  if (has("psychic-defenses")) system.traits.dr.value.add("psychic");
  if (has("radiant-soul") && meta(byId.get("radiant-soul")).key==="warlock") system.traits.dr.value.add("radiant");
  if (has("heart-of-the-storm")) for(const id of ["thunder","lightning"]) {
    (has("wind-soul")?system.traits.di:system.traits.dr).value.add(id);
  }
  if (has("wind-soul") && speed) speed.fly=Math.max(speed.fly||0,ft(60,movement.units));
  if (has("soul-of-the-forge")) {
    if (equipped(actor,"heavy")) plus(ac,"bonus","1");
    (has("saint-of-forge-and-fire")?system.traits.di:system.traits.dr).value.add("fire");
  }
  if (has("favored-enemy")) {
    for (const [i,choice] of (byId.get("favored-enemy").flags[MODULE].favored??[]).entries()) {
      if (choice.language && level(actor,"ranger")>=[1,6,14][i]) system.traits.languages.value.add(choice.language);
    }
  }
  if (has("deft-explorer")) {
    const canny=byId.get("deft-explorer").flags[MODULE].canny;
    if (system.skills?.[canny?.skill]?.value===1) system.skills[canny.skill].value=2;
    for(const id of canny?.languages??[]) system.traits.languages.value.add(id);
    if (level(actor,"ranger")>=6 && speed) {
      speed.walk+=ft(5,movement.units);
      for (const id of ["climb","swim"]) speed[id]=Math.max(speed[id]||0,speed.walk);
    }
  }
  if (has("bladesong") && singing(actor)) {
    plus(ac,"bonus","max(1,@abilities.int.mod)");
    if (speed) speed.walk+=ft(10,movement.units);
  }
}
