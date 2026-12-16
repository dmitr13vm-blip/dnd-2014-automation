import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { bookCode, bookAllowed, sourceAllowed, originSpells, officialLegacy, registerBooks, books } from "../scripts/sources.mjs";
import { traditions, backgroundLists } from "../scripts/classes/spell-access.mjs";
import { choicePool } from "../scripts/classes/feat-lists.mjs";
import { indexSpells, syncSpells, membership } from "../scripts/classes/spells.mjs";
import { featSpellData } from "../scripts/background-magic.mjs";
import { eligibleForm } from "../scripts/classes/shapes.mjs";
import { availablePaladinSpells } from "../scripts/paladin/spellbook.mjs";
import { lists,srd } from "../scripts/generated/classes.mjs";
import { MODULE } from "../scripts/classes/shared.mjs";

function read(name) {
  const dir=new URL("../packs/_source/"+name+"-2014/",import.meta.url);
  return readdirSync(dir).filter(n=>n.endsWith(".json")).map(n=>JSON.parse(readFileSync(new URL(n,dir),"utf8")));
}
const extra=read("class-spells");
const paladin=read("paladin-spells");
const origins=read("origins").filter(d=>d.type==="background");
const source=(book,rules="2014")=>({book,rules});
const byId=id=>extra.find(d=>d.system.identifier===id);
const bg=id=>origins.find(d=>d.system.identifier===id);
const pack=(collection,rows)=>({collection,metadata:{},documentName:"Item",getIndex:async()=>rows});
function setup(policy={}) {
  const packs=[pack(MODULE+".class-spells-2014",extra)];
  globalThis.game={packs,settings:{get:(_m,k)=>k==="sourcePolicy"?policy:undefined}};
  const picks=[];
  globalThis.ui={notifications:{warn(){}}};
  globalThis.foundry={utils:{randomID:()=>crypto.randomUUID().slice(-16)},
    applications:{api:{DialogV2:{wait:async()=>picks.shift()??[]}}}};
  globalThis.fromUuid=async uuid=>{
    const row=extra.find(d=>uuid.endsWith(d._id));
    return row && {...row,uuid,toObject:()=>structuredClone(row)};
  };
  return picks;
}
afterEach(()=>{for (const k of ["game","fromUuid","foundry","ui"]) delete globalThis[k];});
function caster(key,levels,path) {
  const docs=read(key);
  const c=structuredClone(docs.find(d=>d.type==="class"));
  c.system.levels=levels;c.id=c._id;c.getFlag=()=>undefined;
  const sub=docs.filter(d=>d.type==="subclass" && d.flags[MODULE].legacyClass.path===path);
  const a={classes:{[key]:c},itemTypes:{feat:[],subclass:sub,spell:[]},
    createEmbeddedDocuments:async(_kind,rows)=>a.itemTypes.spell.push(...rows.map(d=>({...d,actor:a})))};
  return a;
}
test("a publication date cannot change the rules revision, and unknown sources cannot enter automatic choices",()=>{
  setup();
  const npc={type:"npc",system:{source:source("Quests from the Infinite Staircase (2024)"),
    details:{cr:0,type:{value:"beast"}},attributes:{movement:{speeds:{walk:20}}}}};
  const limits={cr:1};
  assert.ok(eligibleForm(npc,limits));
  assert.equal(bookCode(npc.system.source.book),"QFTIS");
  registerBooks({QftIS:"Quests from the Infinite Staircase (2024)",Custom:"Homebrew",UA:"Unearthed Arcana"});
  assert.ok(books.QFTIS);
  assert.ok(!books.CUSTOM && !books.UA);
  assert.equal(officialLegacy(npc,undefined,{books:{QFTIS:false}}),false);
  for (const book of ["XPHB","Player's Handbook (2024)","SRD 5.2","MM 2025","Homebrew","UA",""]) {
    npc.system.source=source(book);
    assert.equal(eligibleForm(npc,limits),false,book);
  }
  assert.ok(eligibleForm(npc,limits,"dnd5e.monsters"));
  npc.system.source=source("EGW","2024");
  assert.equal(eligibleForm(npc,limits),false);
});
test("525 distinct references resolve from three permitted packs, including all 15 background lists",async()=>{
  setup({books:{AITFRAVT:true}});
  const core=Object.entries(srd).map(([id,_id])=>({type:"spell",_id,system:{identifier:id,level:1,source:source("")}}));
  game.packs.push(pack("dnd5e.spells",core),pack(MODULE+".paladin-spells-2014",paladin));
  const index=await indexSpells();
  const want=new Set([...Object.keys(lists),...Object.values(traditions).flatMap(set=>[...set]),"encode-thoughts"]);
  assert.equal(index.size,525);
  assert.deepEqual(new Set(index.keys()),want);
  assert.equal(Object.keys(backgroundLists).length,15);
  for(const [id,spells] of Object.entries(backgroundLists)) {
    const set=originSpells({itemTypes:{background:[bg(id)]}});
    assert.deepEqual(set,new Set(spells.split(" ")),id);
    for(const spell of set) assert.ok(index.has(spell),id+"/"+spell);
  }
  assert.ok(!bookAllowed("AITFRAVT",{}));
  assert.ok(!sourceAllowed(byId("linked-glyphs"),{}));
  for (const cls of ["cleric","artificer","wizard","bard"]) assert.equal(membership("linked-glyphs",cls),"base");
  assert.equal(membership("linked-glyphs","warlock"),undefined);
});
test("dunamancy is selected, never auto-granted, and is tied to the correct wizard tradition",async()=>{
  const policy={books:{}},picks=setup(policy);
  const a=caster("wizard",2,"chronurgy");
  const sync=()=>syncSpells(a,a.classes.wizard);
  assert.equal(traditions.chronurgy.size,9);
  assert.equal(traditions.graviturgy.size,11);
  for(const id of ["gift-of-alacrity","magnify-gravity","sapping-sting"]) {
    for(const cls of ["wizard","warlock","cleric","sorcerer"]) assert.equal(membership(id,cls),undefined);
  }
  assert.equal(membership("magnify-gravity","wizard","graviturgy"),"tradition");
  assert.equal(membership("gift-of-alacrity","wizard","graviturgy"),undefined);
  await sync();
  assert.equal(a.itemTypes.spell.length,0);
  picks.push(["sapping-sting"],["gift-of-alacrity","magnify-gravity"]);
  await sync();await sync();
  const [sting,gift]=a.itemTypes.spell;
  assert.deepEqual(a.itemTypes.spell.map(s=>s.system.identifier),["sapping-sting","gift-of-alacrity"]);
  assert.equal(sting.system.prepared,2);
  assert.equal(gift.system.prepared,0);
  assert.equal(gift.flags[MODULE].classSpell.path,"chronurgy");
  assert.ok(sourceAllowed(gift));
  a.classes.wizard.system.levels=1;
  assert.equal(sourceAllowed(gift),false);
  a.classes.wizard.system.levels=2;
  policy.books.EGW=false;
  assert.equal(sourceAllowed(sting),false);
  assert.equal((await indexSpells()).has("magnify-gravity"),false);
  policy.books.EGW=true;
  a.itemTypes.subclass=[];
  assert.equal(sourceAllowed(gift),false);
});
test("background and dragonmark expansion follows the actual origin, with no free casts or duplicates",async()=>{
  const policy={books:{}},picks=setup(policy);
  const a=caster("cleric",1);
  a.itemTypes.background=[bg("dimir-operative")];
  const sync=()=>syncSpells(a,a.classes.cleric);
  picks.push(["encode-thoughts"]);await sync();await sync();
  const encoded=a.itemTypes.spell.filter(s=>s.system.identifier==="encode-thoughts");
  assert.equal(encoded.length,1);
  assert.ok(sourceAllowed(encoded[0]));
  a.itemTypes.background=[bg("silverquill-student")];
  assert.ok(!sourceAllowed(encoded[0]));
  await sync();await sync();
  const spells=a.itemTypes.spell.filter(s=>s.system.identifier==="silvery-barbs");
  assert.equal(spells.length,1);
  assert.equal(spells[0].system.prepared,0);
  assert.equal(spells[0].system.method,"spell");
  assert.ok(sourceAllowed(spells[0]));
  policy.books.SCC=false;
  assert.equal(sourceAllowed(spells[0]),false);
  a.itemTypes.race=[read("races").find(d=>d.flags[MODULE].speciesEdition?.option==="mark-of-warding")];
  assert.ok(originSpells(a).has("leomunds-secret-chest"));
  assert.ok(originSpells(a).has("mordenkainens-faithful-hound"));
  policy.books.ERLW=false;
  assert.equal(originSpells(a).size,0);
});
test("paladin background spells respect level and do not override the permanent oath or basic list",()=>{
  setup();
  const a={classes:{paladin:{system:{levels:2}}},itemTypes:{subclass:[],background:[bg("silverquill-student")]}};
  const docs=[byId("silvery-barbs"),...paladin].map(d=>({...d,getFlag:(m,k)=>d.flags[m]?.[k]}));
  let available=availablePaladinSpells(docs,a);
  assert.equal(available.get("silvery-barbs").mark,true);
  assert.equal(available.get("silvery-barbs").always,false);
  assert.ok(!available.has("daylight"));
  a.itemTypes.background=[bg("boros-legionnaire")];
  a.classes.paladin.system.levels=5;
  available=availablePaladinSpells(docs,a);
  assert.ok(!available.has("silvery-barbs"));
  assert.ok(!available.get("aid").mark);
  a.itemTypes.subclass=[{system:{classIdentifier:"paladin",identifier:"oath-of-glory"}}];
  assert.equal(availablePaladinSpells(docs,a).get("guiding-bolt").always,true);
});
test("feat selections expand by class and school, alias duplicates collapse and secondary activities are free",()=>{
  setup();
  const pool=new Map(extra.map(d=>[d.system.identifier,d]));
  const clone=structuredClone(byId("tashas-mind-whip"));
  clone.system.identifier="tasha-mind-whip";
  pool.set("tasha-mind-whip",clone);
  assert.equal(choicePool(pool,2,[],["enc","nec"]).split(" ").filter(id=>id.includes("mind-whip")).length,1);
  assert.ok(choicePool(pool,1,["wizard"]).split(" ").includes("silvery-barbs"));
  assert.ok(!choicePool(pool,1,["cleric"]).split(" ").includes("silvery-barbs"));
  assert.ok(!choicePool(pool,1,["wizard"]).split(" ").includes("gift-of-alacrity"));
  const doc=byId("ice-knife");
  const feat={id:"test",system:{identifier:"magic-initiate"}};
  const spell=featSpellData({toObject:()=>structuredClone(doc)},feat,{ability:"int"},"free");
  const [cast,follow]=Object.values(spell.system.activities);
  assert.equal(cast.consumption.targets.length,1);
  assert.deepEqual(follow.consumption.targets,[]);
  assert.equal(follow.consumption.spellSlot,false);
});
