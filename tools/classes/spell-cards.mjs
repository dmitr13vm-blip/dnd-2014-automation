import { materials } from "../../scripts/classes/materials.mjs";
import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {createHash} from "node:crypto";

const moduleId="dnd-2014-automation";
const file=name=>readFile(new URL(name,import.meta.url),"utf8");
const stats=JSON.parse(await file("spell-stats.json"));
const tips=(await file("spell-tips.txt")).trim().split("\n").map(line=>line.trim().split("|"));
const dir=new URL("../../packs/_source/class-spells-2014/",import.meta.url);
await rm(dir,{recursive:true,force:true});
await mkdir(dir,{recursive:true});
const stable=key=>"Ds"+createHash("sha256").update(key).digest("hex").slice(0,14);
const icons={abj:"abjuration",evo:"evocation",enc:"enchantment",nec:"necromancy",con:"conjuration",div:"divination",ill:"illusion",trs:"transmutation"};
const areas={
  "dark-star":["sphere",40],"gravity-sinkhole":["sphere",20],"magnify-gravity":["sphere",10],
  "ravenous-void":["sphere",20],
  "abi-dalzims-horrid-wilting":["cube",30],"aganazzars-scorcher":["line",30],"cloud-of-daggers":["cube",5],
  "conjure-volley":["cylinder",40,20],"create-bonfire":["cube",5],dawn:["cylinder",30,40],
  "earth-tremor":["radius",10],"erupting-earth":["cube",20],"hunger-of-hadar":["sphere",20],
  "maddening-darkness":["sphere",60],maelstrom:["radius",30],"nathairs-mischief":["cube",20],
  "sickening-radiance":["sphere",30],"snillocs-snowball-swarm":["sphere",5],"storm-sphere":["sphere",20],
  "synaptic-static":["sphere",20],thunderclap:["radius",5],"vitriolic-sphere":["sphere",20],
  "wither-and-bloom":["sphere",10]
};
const none=new Set("bones-of-the-earth catapult cordon-of-arrows earth-tremor hunger-of-hadar ice-knife maelstrom maximilians-earthen-grasp sickening-radiance storm-sphere tashas-caustic-brew".split(" "));
const utility=new Set("booming-blade green-flame-blade shadow-blade transmute-rock wrath-of-nature nathairs-mischief summon-draconic-spirit power-word-pain".split(" "));
const follow=new Set("cloud-of-daggers draconic-transformation kinetic-jaunt lightning-arrow melfs-minute-meteors absorb-elements ashardalons-stride blade-of-disaster crown-of-stars dragons-breath elemental-bane flame-arrows guardian-of-nature hail-of-thorns healing-spirit hex investiture-of-flame investiture-of-ice investiture-of-stone investiture-of-wind magic-stone shadow-of-moil tensers-transformation zephyr-strike".split(" "));
const overrides={
  "absorb-elements":{dice:"1d6",types:["acid","cold","fire","lightning","thunder"],scale:1},
  "conjure-barrage":{dice:"3d8",types:["slashing","piercing","bludgeoning"]},
  "conjure-volley":{dice:"8d8",types:["slashing","piercing","bludgeoning"]},
  "elemental-bane":{save:null},"enervation":{dice:"4d8"},"frost-fingers":{scale:1},
  "healing-spirit":{dice:"1d6",types:["healing"],scale:1},
  "hunger-of-hadar":{types:["acid"]},"ice-knife":{types:["piercing"],save:null,scale:0},
  "illusory-dragon":{save:"int"},"investiture-of-flame":{dice:"4d8"},
  "lightning-arrow":{dice:"2d8"},"magic-stone":{bonus:"@mod"},
  "ravenous-void":{dice:null},"phantasmal-force":{dice:null},"ray-of-sickness":{save:null},
  "storm-sphere":{attack:null,types:["bludgeoning"]},"tensers-transformation":{save:null},
  "wall-of-light":{attack:null}
};
const followAreas={
  "ice-knife":["sphere",5],"dragons-breath":["cone",15],"draconic-transformation":["cone",60],
  "melfs-minute-meteors":["sphere",5],"lightning-arrow":["sphere",10],"hail-of-thorns":["sphere",5],
  "investiture-of-flame":["line",15],"investiture-of-ice":["cone",15],"investiture-of-stone":["radius",15],
  "investiture-of-wind":["cube",15]
};
const singleTargets=new Set(("gift-of-alacrity reality-break sapping-sting temporal-shunt time-ravage antagonize beast-bond cause-fear charm-monster chromatic-orb "+
  "dissonant-whispers earthbind enemies-abound enervation frostbite hex immolation infestation life-transference "+
  "lightning-lure mental-prison mind-sliver mind-spike negative-energy-flood phantasmal-force power-word-pain "+
  "primal-savagery raulothims-psychic-lance ray-of-sickness tashas-mind-whip thorn-whip vortex-warp witch-bolt")
  .split(" "));
function damagePart({dice,types,scale,bonus=""}) {
  const match=/^(\d+)d(\d+)$/.exec(dice);
  const scaling=scale?{mode:"whole",number:scale}:{mode:"",number:0};
  if (!match) return {custom:{enabled:true,formula:dice},types,scaling:{mode:"whole",number:0,formula:"1d6"}};
  return {number:+match[1],denomination:+match[2],bonus,types,scaling};
}
function buildActivities(id,z) {
  const activities={},labels={};
  const add=(spec,extra=false)=>{
    const _id=stable(id+"."+Object.keys(activities).length);
    const type=spec.attack?"attack":spec.save?"save":spec.types?.[0]==="healing"?"heal":spec.dice?"damage":"utility";
    const a=activities[_id]={_id,type,name:extra?"Follow-up":"Cast",
      consumption:{spellSlot:!extra && z.level>0,targets:[],scaling:{allowed:!extra && z.level>0}}};
    labels[_id]=extra?"Продолжение":"Наложить";
    if (extra) {
      a.flags={[moduleId]:{continuation:true}};
      a.activation={override:true,type:"special"};
      a.duration={override:true,units:"inst",concentration:false};
      a.target={override:true,prompt:false};
      const area=spec.area??followAreas[id];
      if (area) {
        const [type,size]=area;
        a.target={override:true,prompt:true,template:{type,size:String(size),units:"ft",...(type==="line"?{width:"5"}:{})}};
      }
      if (spec.label) { a.name=spec.label[0]; labels[_id]=spec.label[1]; }
      if (id==="magic-stone") a.range={override:true,units:"ft",value:"60"};
    }
    if (type==="attack") a.attack={type:{value:spec.attack,classification:"spell"},ability:"spellcasting"};
    if (type==="save") a.save={ability:[spec.save],dc:{calculation:"spellcasting"}};
    if (type==="heal") a.healing=damagePart(spec);
    if (["attack","damage","save"].includes(type)) {
      a.damage={includeBase:false,parts:spec.dice?[damagePart(spec)]:[],
        onSave:spec.onSave??(id==="mental-prison"?"full":(!z.level || none.has(id) || !spec.dice)?"none":"half")};
    }
  };
  if (utility.has(id)) add({});
  else {
    if (follow.has(id)) add(id==="elemental-bane"?{save:"con"}:{});
    add({...z,...overrides[id]},follow.has(id));
    if (id==="gravity-fissure") add({...z,onSave:"none",label:["Outside the line","За пределами линии"]},true);
    if (id==="ravenous-void") add({dice:"5d10",types:["force"],label:["Inside the sphere","Внутри сферы"]},true);
    if (id==="reality-break") {
      add({dice:"6d12",types:["psychic"],label:["1–2 · Stunned","1–2 · Ошеломление"]},true);
      add({save:"dex",dice:"8d12",types:["force"],label:["3–5 · Dexterity","3–5 · Ловкость"]},true);
      add({dice:"10d12",types:["force"],label:["6–8 · Prone","6–8 · Сбит с ног"]},true);
      add({dice:"10d12",types:["cold"],label:["9–10 · Blinded","9–10 · Ослепление"]},true);
    }
    if (id==="ice-knife") add({save:"dex",dice:"2d6",types:["cold"],scale:1,label:["Cold burst","Взрыв холода"]},true);
    if (id==="lightning-arrow") add({dice:"4d8",types:["lightning"],scale:1,area:false,label:["Primary target","Основная цель"]},true);
    if (id==="vitriolic-sphere") add({dice:"5d4",types:["acid"],label:["Delayed acid","Отложенный урон кислотой"]},true);
    if (id==="immolation") add({save:"dex",dice:"4d6",types:["fire"],label:["Burning","Горение"],onSave:"none"},true);
    if (id==="mental-prison") add({dice:"10d10",types:["psychic"],label:["Break out","Выход из ловушки"]},true);
    if (id==="investiture-of-flame") add({dice:"1d10",types:["fire"],area:false,label:["Heat","Жар"]},true);
    if (id==="ray-of-sickness") add({save:"con"},true);
    if (id==="hunger-of-hadar") add({dice:"2d6",types:["cold"]},true);
    if (id==="storm-sphere") add({attack:"ranged",dice:"4d6",types:["lightning"],scale:1},true);
    if (id==="wall-of-light") add({attack:"ranged",dice:"4d8",types:["radiant"],scale:1},true);
    if (id==="witch-bolt") add({dice:"1d12",types:["lightning"]},true);
  }
  return {activities,labels};
}
if (tips.length!==Object.keys(stats).length || new Set(tips.map(([k])=>k)).size!==tips.length || tips.some(row=>row.length!==4 || !stats[row[0]] || row.some(cell=>!cell))) throw new Error("Missing spell notes");
for (const [id,ru,enText,ruText] of tips) {
  const z=stats[id];
  const {name,book,page,level,school,properties,activation,range,duration}=z;
  const _id=stable(id);
  const {activities,labels}=buildActivities(id,z);
  const [type,size,height]=areas[id]??z.area??[];
  const template=type?{type,size:String(size),units:"ft",...(type==="line"?{width:"5"}:{}),...(height?{height:String(height)}:{})}:{};
  const format=text=>"<p>"+text+"</p><p><small>"+book+" · "+page+"</small></p>";
  const consumed=z.consume && !["summon-greater-demon","summon-lesser-demons"].includes(id);
  if ((z.cost || consumed) && !materials[id]) throw new Error(id+" material");
  const spell={_id,_key:"!items!"+_id,type:"spell",name,img:"systems/dnd5e/icons/svg/schools/"+icons[school]+".svg",
    flags:{[moduleId]:{supplement:true,contentLocale:{name:ru,description:format(ruText),activities:labels}}},
    effects:[],system:{identifier:id,source:{book,page:String(page),rules:"2014"},description:{value:format(enText)},
      school,level,properties,activation,range,duration,target:{template,...(singleTargets.has(id)?{affects:{type:"creature",count:"1"}}:{})},method:"spell",prepared:0,
      materials:{value:materials[id]?.[0]??"",cost:id==="create-homunculus"?0:z.cost??0,consumed:!!consumed,supply:0},activities}};
  await writeFile(new URL(id+".json",dir),JSON.stringify(spell,null,2)+"\n");
}
