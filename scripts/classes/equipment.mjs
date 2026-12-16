import { pickEquipment } from "../native-equipment.mjs";
import { sourceAllowed, legacyDocument, bookAllowed } from "../sources.mjs";
import { gear } from "../generated/classes.mjs";
import { MODULE, tr, copy, meta, primary } from "./shared.mjs";

const focus = "component-pouch wand crystal orb rod staff";
const holy = "amulet emblem reliquary";
const music = "lute flute lyre horn drum viol bagpipes shawm dulcimer pan-flute";
const travel = "dungeoneers-pack explorers-pack";
const bolt = "light-crossbow";
const arrow = "shortbow";
const category = { simple:["simpleM","simpleR"], melee:["simpleM"], martial:["martialM","martialR"] };
export function kit(key,trained=false,heavy=false) {
  switch(key) {
    case "artificer": return [["simple","simple","scale-mail studded-leather-armor"],[bolt,"thieves-tools","dungeoneers-pack"]];
    case "bard": return [["rapier longsword simple","diplomats-pack entertainers-pack",music],["leather-armor","dagger"]];
    case "cleric": return [[trained?"mace warhammer":"mace", heavy?"scale-mail leather-armor chain-mail":"scale-mail leather-armor", "light-crossbow simple","priests-pack explorers-pack",holy],["shield"]];
    case "druid": return [["shield simple","scimitar melee","sprig-of-mistletoe totem wooden-staff yew-wand"],["leather-armor","explorers-pack"]];
    case "fighter": return [["chain-mail leather-armor","martial","shield martial","light-crossbow handaxe",travel],[]];
    case "ranger": return [["scale-mail leather-armor","shortsword melee",travel],["longbow"]];
    case "rogue": return [["rapier shortsword","shortbow shortsword","burglars-pack dungeoneers-pack explorers-pack"],["leather-armor","dagger","dagger","thieves-tools"]];
    case "sorcerer": return [["light-crossbow simple",focus,"dungeoneers-pack explorers-pack"],["dagger","dagger"]];
    case "warlock": return [["light-crossbow simple",focus,"scholars-pack dungeoneers-pack","simple"],["leather-armor","dagger","dagger"]];
    case "wizard": return [["quarterstaff dagger",focus,"scholars-pack explorers-pack"],["spellbook"]];
  }
}
const srd = id => bookAllowed("PHB") && bookAllowed("SRD 5.1") ? fromUuid("Compendium.dnd5e.items.Item."+id) : null;
export async function grantKit(actor,item) {
  const key=meta(item).key;
  if (!primary(actor,item) || item.getFlag(MODULE,"kit")) return;
  const [groups,fixed]=kit(key,["mar","warhammer"].some(id=>actor.system.traits.weaponProf.value.has(id)),actor.system.traits.armorProf.value.has("hvy"));
  const documents=await game.packs.get(MODULE+".equipment-2014").getDocuments();
  const weapons=documents.filter(i => i.type==="weapon" && i.getFlag(MODULE,"legacyWeapon") && i.system.identifier!=="unarmed-strike");
  const lookup=new Map(weapons.map(i=>[i.system.identifier,i]));
  const tags = new Set([...groups.flatMap(s=>s.split(" ")),...fixed,"quiver","arrow","crossbow-bolt","longbow"]);
  for (const doc of documents) {
    const id=doc.getFlag(MODULE,"gearKey")??doc.system.identifier;
    if (tags.has(id) && doc.type!=="weapon" && doc.type!=="container" && !doc.system.container && sourceAllowed(doc)) lookup.set(id,doc);
  }
  await Promise.all([...tags].filter(k=>gear.items[k] && !lookup.has(k)).map(async k=>lookup.set(k,await srd(gear.items[k]))));
  const rows=groups.map((group,i)=>{
    const ids=group.split(" ").flatMap(id=>category[id] ? weapons.filter(w=>category[id].includes(w.system.type.value)).map(w=>w.system.identifier) : [id]);
    const options=[...new Set(ids)].filter(id=>legacyDocument(lookup.get(id)) && sourceAllowed(lookup.get(id)));
    const note = key==="fighter" && i===0 ? tr("Leather includes a longbow","К кожаному доспеху прилагается длинный лук")
      : key==="fighter" && i===3 ? tr("Two handaxes or a crossbow","Два ручных топора либо арбалет")
      : key==="ranger" && i===1 ? tr("Two shortswords or two simple melee weapons","Два коротких меча либо два простых рукопашных оружия")
      : tr("Starting equipment","Стартовое снаряжение");
    return [String(i),note+" · "+(i+1)+"/"+groups.length,options.map(id=>[id,lookup.get(id)])];
  });
  const result=await pickEquipment(actor,rows,item.name);
  if (!result || !actor.items.has(item.id) || item.getFlag(MODULE,"kit")) return;
  const picks=rows.map(([id])=>result.get(id));
  if (key==="fighter" && picks[0]==="leather-armor") fixed.push("longbow");
  if (key==="fighter" && picks[3]==="handaxe") fixed.push("handaxe");
  if (key==="ranger") {
    if (picks[1]==="shortsword") fixed.push("shortsword");
    else {
      const row=rows[1];
      const other=await pickEquipment(actor,[[row[0],tr("Second weapon","Второе оружие"),row[2].filter(([id])=>id!=="shortsword")]],item.name);
      if (!other) return;
      fixed.push(other.get(row[0]));
    }
  }
  const picked=[...picks,...fixed];
  const items=[];
  async function add(doc,quantity=1,parent=null) {
    if (!legacyDocument(doc) || !sourceAllowed(doc)) throw new Error(tr("Missing or forbidden equipment","Снаряжение отсутствует или запрещено"));
    const data=copy(doc);
    Object.assign(data.system,{quantity,container:parent});
    data.flags[MODULE].startingClass=item.id;
    items.push(data);
    for (const id of gear.children[doc.id] ?? []) {
      const child=await srd(id);
      await add(child,child?.system.quantity,data._id);
    }
  }
  for (const id of picked) await add(lookup.get(id));
  if (picked.includes(arrow)||picked.includes("longbow")) { await add(lookup.get("quiver")); await add(lookup.get("arrow"),20); }
  if (picked.includes(bolt)) await add(lookup.get("crossbow-bolt"),20);
  if (!actor.items.has(item.id) || !primary(actor,item) || item.getFlag(MODULE,"kit")) return;
  const added=await actor.createEmbeddedDocuments("Item",items,{keepId:true});
  if (added.length===items.length) await item.setFlag(MODULE,"kit",true);
}
