import { lists, srd } from "../generated/classes.mjs";
import { optionAllowed, sourceAllowed, bookAllowed, revisedDocument, revisedPack } from "../sources.mjs";
import { membership, spellKey } from "./spells.mjs";
import { MODULE } from "./shared.mjs";

// Keep the local translations and activities when several packs cover a spell.
const packs=["origins","paladin-spells","feats","monk","barbarian","class-spells"]
  .map(name=>MODULE+"."+name+"-2014").concat("dnd5e.spells");
const srdIds=new Set(Object.values(srd));
const aliases={"hideous-laughter":"tashas-hideous-laughter","floating-disk":"tensers-floating-disk",
  "tasha-mind-whip":"tashas-mind-whip","arcanists-magic-aura":"nystuls-magic-aura"};
export const classListId=doc=>aliases[spellKey(doc)]??spellKey(doc);
let loading;
export async function selectionSpells() {
  loading??=Promise.all(packs.map(async id=>{
    const pack=game.packs.get(id);
    if (!pack || pack.visible===false || revisedPack(pack)) return [];
    const docs=await pack.getDocuments({type:"spell"});
    return docs.filter(d=>d.type==="spell" && !revisedDocument(d) &&
      (id!=="dnd5e.spells" || (srdIds.has(d.id??d._id) && d.system.source?.rules==="2014")));
  })).catch(error=>{loading=undefined;throw error;});
  const result=new Map();
  for (const [i,docs] of (await loading).entries()) {
    if (packs[i]==="dnd5e.spells" && (!bookAllowed("PHB") || !bookAllowed("SRD 5.1"))) continue;
    for (const doc of docs) {
      const id=doc.system.identifier;
      if (id && !result.has(id) && sourceAllowed(doc)) result.set(id,doc);
    }
  }
  return result;
}
export function choicePool(catalog,level,classes=[],schools=[]) {
  const keys=new Map();
  for (const [id,doc] of catalog) {
    if (doc.system.level!==level || schools.length && !schools.includes(doc.system.school)) continue;
    const canonical=classListId(doc);
    if (!Object.hasOwn(lists,canonical) || keys.has(canonical)) continue;
    if (classes.length && !classes.some(cls=>membership(canonical,cls,null,optionAllowed(cls,"additional-spells")))) continue;
    keys.set(canonical,id);
  }
  return [...keys.values()].sort((a,b)=>catalog.get(a).name.localeCompare(catalog.get(b).name)).join(" ");
}
