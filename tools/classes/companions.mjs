import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {templates,companionStats} from "../../scripts/classes/companions.mjs";
const MODULE="dnd-2014-automation";
const icons=JSON.parse(await readFile(new URL("icons.json",import.meta.url)));
const dir=new URL("../../packs/_source/companions-2014/",import.meta.url);
await rm(dir,{recursive:true,force:true});
await mkdir(dir,{recursive:true});
const stable=key=>"Dc"+createHash("sha256").update(key).digest("hex").slice(0,14);
const abilities="str dex con int wis cha".split(" ");
const skills="acr ani arc ath dec his ins itm inv med nat prc prf per rel slt ste sur".split(" ");
const part=(formula,type)=>({custom:{enabled:true,formula},types:[type]});
const damage=(formula,type,onSave)=>({includeBase:false,parts:[part(formula,type)],onSave});
const save=(ability)=>({ability:[ability],dc:{calculation:"",formula:"13"}});
const area=(type,size)=>({template:{type,size:String(size),units:"ft"},override:true,prompt:true});
for (const [id,t] of Object.entries(templates)) {
  const img=icons["path/"+t.icon];
  if (!img) throw new Error(t.icon);
  const _id=stable(id),source={rules:"2014",book:t.book??"TCE"};
  const flags=(name,description)=>({[MODULE]:{companion:id,contentLocale:{name,description:"<p>"+description+"</p>"}}});
  const base=companionStats(id,3,2,3);
  const {hover,...speeds}=t.speed;
  const items=[];
  function move(key,name,ru,activity,range=5,activation="action",uses) {
    const itemId=stable(id+"."+key),aid=stable(id+"."+key+".activity");
    items.push({_id:itemId,_key:"!actors.items!"+_id+"."+itemId,type:"feat",name,img,flags:flags(ru,t.note[1]),effects:[],
      system:{identifier:key,source,type:{value:"monster"},description:{value:"<p>"+t.note[0]+"</p>"},uses,
        activities:{[aid]:{_id:aid,activation:{type:activation,value:1,override:true},
          range:{value:range?String(range):"",units:range?"ft":"self",override:true},
          consumption:{targets:uses?[{type:"itemUses",target:"",value:"1"}]:[],spellSlot:false},...activity}}}});
  }
  const a=t.attack;
  if (a) move("companion-strike",a.name,a.ru,{type:"attack",
    attack:{flat:true,bonus:String(base.attack),type:{value:a.range>5?"ranged":"melee",classification:a.spell?"spell":"weapon"}},
    damage:damage(a.dice,a.damage)},a.range,id==="ballista"?"bonus":"action");
  if (id==="steel") {
    move("repair","Repair","Ремонт",{type:"heal",healing:part("2d8 + @prof","healing")},5,"action",
      {max:"3",spent:0,recovery:[{period:"day",type:"recoverAll"}]});
    move("deflect-attack","Deflect Attack","Отражение атаки",{type:"utility"},5,"reaction");
  }
  if (id==="land") move("charge","Charge","Натиск",{type:"save",save:save("str"),damage:damage("1d6","slashing","full")},5,"special");
  if (id==="drake") move("infused-strikes","Infused Strikes","Стихийные удары",{type:"damage",damage:damage("1d6","fire")},30,"reaction");
  if (id==="wildfire") move("fiery-teleportation","Fiery Teleportation","Огненная телепортация",
    {type:"save",save:save("dex"),damage:damage("1d6 + @prof","fire","none"),target:area("radius",5)},0);
  if (id==="flame") move("flamethrower",t.name,t.ru,{type:"save",save:save("dex"),damage:damage("2d8","fire","half"),target:area("cone",15)},0,"bonus");
  if (id==="protector") move("protector",t.name,t.ru,{type:"heal",healing:part("1d8 + 3","temphp"),target:area("radius",10)},0,"bonus");
  const actor={_id,_key:"!actors!"+_id,type:"npc",name:t.name,img,flags:flags(t.ru,t.note[1]),items,effects:[],
    prototypeToken:{actorLink:false,name:t.name,width:1,height:1,texture:{src:img},bar1:{attribute:"attributes.hp"},disposition:1},
    system:{identifier:"companion-"+id,source,details:{biography:{value:"<p>"+t.note[0]+"</p>"},type:{value:t.type},cr:0},
      attributes:{ac:{flat:base.ac,calcs:["natural"]},hp:{value:base.hp,max:base.hp},
        movement:{speeds,hover:!!hover,units:"ft"},senses:{ranges:{darkvision:t.icon==="artillerist"?0:60},units:"ft"}},
      traits:{size:t.size,di:{value:t.immune??[]},ci:{value:t.conditions??[]}},
      abilities:Object.fromEntries(abilities.map((k,i)=>[k,{value:t.stats[i],proficient:t.type==="beast"||t.saves?.includes(k)?1:0}])),
      skills:Object.fromEntries(skills.map(k=>[k,{value:t.type==="beast"?1:t.skills?.[k]??0}]))}};
  await writeFile(new URL(id+".json",dir),JSON.stringify(actor,null,2)+"\n");
}
