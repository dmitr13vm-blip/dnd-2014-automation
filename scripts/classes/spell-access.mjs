// EGW, ch. 4. These are choices for the appropriate traditions, never automatic grants.
const common = "fortunes-favor pulse-wave sapping-sting tether-essence wristpocket";
export const traditions = {
  chronurgy: new Set((common+" gift-of-alacrity reality-break temporal-shunt time-ravage").split(" ")),
  graviturgy: new Set((common+" dark-star gravity-fissure gravity-sinkhole immovable-object magnify-gravity ravenous-void").split(" "))
};

// Guild and college spells expand a class list. They do not grant preparations or free casts.
export const backgroundLists = {
  "azorius-functionary": "arcane-lock calm-emotions clairvoyance command compulsion counterspell divination dominate-person ensnaring-strike friends hold-person message",
  "boros-legionnaire": "aid beacon-of-hope blinding-smite death-ward fire-bolt flame-strike guiding-bolt heroism sacred-flame scorching-ray wall-of-fire",
  "dimir-operative": "arcane-eye detect-thoughts disguise-self encode-thoughts freedom-of-movement gaseous-form mage-hand meld-into-stone modify-memory nondetection pass-without-trace sleep",
  "golgari-agent": "animate-dead cloudkill dancing-lights entangle giant-insect grasping-vine insect-plague plant-growth protection-from-poison ray-of-enfeeblement ray-of-sickness spare-the-dying spider-climb",
  "gruul-anarch": "beast-sense compelled-duel conjure-animals conjure-barrage destructive-wave dominate-beast fire-bolt produce-flame shatter speak-with-animals stoneskin thunderwave",
  "izzet-engineer": "animate-objects call-lightning chaos-bolt conjure-elemental conjure-minor-elementals create-or-destroy-water divination elemental-weapon glyph-of-warding heat-metal otilukes-resilient-sphere produce-flame rope-trick shocking-grasp unseen-servant",
  "lorehold-student": "arcane-eye borrowed-knowledge comprehend-languages flame-strike identify legend-lore locate-object speak-with-dead spirit-guardians stone-shape",
  "orzhov-representative": "bestow-curse blight command death-ward enthrall friends geas guidance illusory-script leomunds-secret-chest ray-of-enfeeblement speak-with-dead spirit-guardians zone-of-truth",
  "prismari-student": "chromatic-orb cone-of-cold conjure-elemental flaming-sphere freedom-of-movement haste kinetic-jaunt thunderwave wall-of-fire water-walk",
  "quandrix-student": "aura-of-vitality circle-of-power control-water enlarge-reduce entangle freedom-of-movement guiding-bolt haste passwall vortex-warp",
  "rakdos-cultist": "burning-hands confusion crown-of-madness dissonant-whispers dominate-person enthrall fear fire-bolt flaming-sphere haste hellish-rebuke vicious-mockery wall-of-fire",
  "selesnya-initiate": "aid animal-friendship animal-messenger aura-of-life awaken calm-emotions charm-person commune-with-nature conjure-minor-elementals druidcraft friends plant-growth speak-with-plants warding-bond",
  "silverquill-student": "beacon-of-hope calm-emotions compulsion confusion darkness daylight dissonant-whispers dominate-person rarys-telepathic-bond silvery-barbs",
  "simic-scientist": "acid-splash alter-self creation detect-poison-and-disease druidcraft enhance-ability enlarge-reduce expeditious-retreat freedom-of-movement gaseous-form jump polymorph water-breathing wind-wall",
  "witherbloom-student": "antilife-shell blight cure-wounds death-ward greater-restoration inflict-wounds lesser-restoration revivify vampiric-touch wither-and-bloom"
};
const MODULE="dnd-2014-automation";
const aliases = { "faithful-hound":"mordenkainens-faithful-hound", "secret-chest":"leomunds-secret-chest" };
export function additions(origin) {
  if (origin?.type==="background") {
    const id=origin.system.identifier;
    const source=id?.endsWith("-student")?"SCC":"GGR";
    if (origin.system.source?.book===source && Object.hasOwn(backgroundLists,id)) return backgroundLists[id].split(" ");
  }
  if (origin?.type==="race" && origin.system.source?.book==="ERLW") {
    const data=origin.flags?.[MODULE]?.speciesEdition ?? origin.getFlag?.(MODULE,"speciesEdition");
    return Object.values(data?.expanded??{}).flat().map(id=>aliases[id]??id);
  }
  return [];
}
