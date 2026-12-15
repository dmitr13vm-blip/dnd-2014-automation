// Russian name, multiclass requirement, subclass level, spellcasting progression, ability, wealth dice.
export const classes = {
  artificer: ["Изобретатель", "int", 3, "artificer", "int", 5],
  bard: ["Бард", "cha", 3, "full", "cha", 5],
  cleric: ["Жрец", "wis", 1, "full", "wis", 5],
  druid: ["Друид", "wis", 2, "full", "wis", 2],
  fighter: ["Воин", "str dex", 3, "none", "", 5],
  ranger: ["Следопыт", "dex wis", 3, "half", "wis", 5],
  rogue: ["Плут", "dex", 3, "none", "", 4],
  sorcerer: ["Чародей", "cha", 1, "full", "cha", 3],
  warlock: ["Колдун", "cha", 1, "pact", "cha", 4],
  wizard: ["Волшебник", "int", 2, "full", "int", 4]
};
export const title = id => id[0].toUpperCase() + id.slice(1);
export const levelSeries = values => Object.fromEntries(values.flatMap((n, i) =>
  n && values[i-1] !== n ? [[i+1, n]] : []));
export const steps = (series, level) => Object.entries(series ?? {})
  .reduce((n, [l, value]) => Number(l) <= level ? value : n, 0);
export const scales = {
  artificer: { "infusions-known": {2:4,6:6,10:8,14:10,18:12}, "infused-items": {2:2,6:3,10:4,14:5,18:6} },
  bard: { inspiration: {1:"1d6",5:"1d8",10:"1d10",15:"1d12"}, "song-of-rest": {2:"1d6",9:"1d8",13:"1d10",17:"1d12"} },
  cleric: { "divine-strike":{8:"1d8",14:"2d8"}, "channel-divinity": {2:1,6:2,18:3}, "destroy-undead": {5:0.5,8:1,11:2,14:3,17:4} },
  druid: { "wild-shape-cr": {2:0.25,4:0.5,8:1} },
  fighter: { "action-surge": {2:1,17:2}, indomitable: {9:1,13:2,17:3}, attacks:{1:1,5:2,11:3,20:4} },
  ranger: { "favored-foe": {1:"1d4",6:"1d6",14:"1d8"}, attacks: {1:1,5:2} },
  rogue: { "sneak-attack": Object.fromEntries(Array.from({ length:10 }, (_,i) => [i*2+1, `${i+1}d6`])) },
  sorcerer: { metamagic: {3:2,10:3,17:4} },
  warlock: { invocations: {2:2,5:3,7:4,9:5,12:6,15:7,18:8} },
  wizard: { spellbook: Object.fromEntries(Array.from({ length:20 }, (_,i) => [i+1,6+2*i])) }
};
export const third = ["eldritch-knight", "arcane-trickster"];
export const prepared = ["artificer", "cleric", "druid", "wizard"];
export const asi = key => [4,8,12,16,19,...(key === "rogue" ? [10] : key === "fighter" ? [6,14] : [])].sort((a,b)=>a-b);
export function maxSpellLevel(key, level, path) {
  if (level < 1) return 0;
  if (third.includes(path)) return level < 3 ? 0 : steps({3:1,7:2,13:3,19:4},level);
  if (key === "fighter" || key === "rogue") return 0;
  if (key === "ranger" && level < 2) return 0;
  if (key === "ranger" || key === "artificer") return Math.ceil(level/4);
  return Math.min(key === "warlock" ? 5 : 9, Math.ceil(level/2));
}
export function spellLimits(key, level, path, profile) {
  const max = maxSpellLevel(key, level, path);
  const partial = third.includes(path);
  const secrets = key === "bard" ? steps({10:2,14:4,18:6},level) : 0;
  const cantrips = partial ? steps({3:2,10:3}, level) : profile.cantrips[level-1] ?? 0;
  const known = partial ? steps({3:3,4:4,7:5,8:6,10:7,11:8,13:9,14:10,16:11,19:12,20:13},level)
    : key === "wizard" ? steps(scales.wizard.spellbook,level) : (profile.known[level-1] ?? 0) - secrets;
  return { max, known, cantrips, secrets: secrets + (path === "lore" && level >= 6 ? 2 : 0) };
}
export function wildShape(level, moon=false) {
  return { cr: level < 2 ? 0 : moon ? Math.max(1, Math.floor(level/3)) : steps(scales.druid["wild-shape-cr"],level),
    fly: level >= 8, swim: level >= 4, hours: Math.floor(level/2), unlimited: level >= 20 };
}
export const slotCosts = [0,2,3,5,6,7];
