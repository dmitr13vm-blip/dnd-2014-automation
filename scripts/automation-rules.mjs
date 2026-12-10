import { DISCIPLINE_PROFILE, MONK_RULES } from "./monk/rule-profiles.mjs";

const spellSave = ability => ({
  saveAbility: { type: "ability", default: ability },
  dcAbility: { type: "ability", default: null },
  saveDC: { type: "formulaNumber", default: null }
});
const smiteDamage = type => ({
  hitDamage: { type: "formula", default: null },
  damageType: { type: "damage", default: type }
});
const damageRule = (formula, type) => ({
  damage: { type: "formula", default: formula },
  damageType: { type: "damage", default: type }
});

export const AUTOMATION_RULES = {
  ...MONK_RULES,
  "monk-discipline": DISCIPLINE_PROFILE,
  ancestry: { teleportDistance: { type: "number", min: 0, max: 120, default: 30 } },
  "elemental-adept": {
    minimum: { type: "number", min: 1, max: 12, default: 2 },
    ignoreResistance: { type: "boolean", default: true }
  },
  "heavy-armor-master": {
    reduction: { type: "number", min: 0, max: 100, default: 3 }
  },
  "great-weapon-master": {
    penalty: { type: "number", min: 0, max: 20, default: 5 },
    damage: { type: "number", min: 0, max: 100, default: 10 }
  },
  "sharpshooter": {
    penalty: { type: "number", min: 0, max: 20, default: 5 },
    damage: { type: "number", min: 0, max: 100, default: 10 }
  },
  "telekinetic": {
    distance: { type: "number", min: 0, max: 120, default: 5 },
    range: { type: "number", min: 0, max: 120, default: 30 }
  },
  "healer": {
    healing: { type: "formula", default: "1d6 + 4" }
  },
  "barbarian-rage": {
    seconds: { type: "number", min: 6, max: 3600, default: 60 },
    damageBonus: { type: "number", min: 0, max: 100, default: null },
    elkSpeed: { type: "number", min: 0, max: 100, default: 15 },
    relentlessDC: { type: "number", min: 0, max: 100, default: 10 },
    relentlessStep: { type: "number", min: 0, max: 100, default: 5 }
  },
  "barbarian-paths": {
    huntTemp: { type: "number", min: 0, max: 100, default: 5 },
    stormRadius: { type: "number", min: 0, max: 1000, default: 10 },
    spikedDamage: { type: "number", min: 0, max: 100, default: 3 },
    spiritShield: { type: "formula", default: null }
  },
  "infectious-fury": { ...damageRule("2d12", "psychic"), ...spellSave("wis") },
  "intimidating-presence": spellSave("wis"),
  "totem-14-elk": { ...damageRule("1d12 + @abilities.str.mod", "bludgeoning"), ...spellSave("str") },
  "storm-desert": damageRule(null, "fire"),
  "storm-sea": { ...damageRule(null, "lightning"), ...spellSave("dex"), halfOnSave: { type: "boolean", default: true } },
  "storm-retaliation": { ...damageRule(null, "fire"), ...spellSave("dex") },
  "storm-sea-retaliation": spellSave("str"),
  "storm-tundra": spellSave("str"),
  "wild-tendrils": { ...damageRule("1d12", "necrotic"), ...spellSave("con"),
    range: { type: "number", min: 0, max: 1000, default: 30 }, tempHP: { type: "formula", default: "1d12" } },
  "wild-spirit": { ...damageRule("1d6", "force"), ...spellSave("dex"),
    range: { type: "number", min: 0, max: 1000, default: 30 }, radius: { type: "number", min: 0, max: 1000, default: 5 } },
  "wild-light": { ...damageRule("1d6", "radiant"), ...spellSave("con"),
    range: { type: "number", min: 0, max: 1000, default: 30 } },
  "wild-retribution": damageRule("1d6", "force"),
  "vampire": {
    "escapeDC": {
      "type": "number",
      "default": 13.0,
      "min": 0.0,
      "max": 100.0
    },
    "attacks": {
      "type": "number",
      "default": 2.0,
      "min": 1.0,
      "max": 20.0
    },
    "bites": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 1.0
    },
    "grappleReach": {
      "type": "number",
      "default": 5.0,
      "min": 0.0,
      "max": 1000.0
    },
    "grappleBreakDistance": {
      "type": "number",
      "default": 5,
      "min": 0,
      "max": 1000
    },
    "biteHealingPercent": {
      "type": "number",
      "default": 100.0,
      "min": 0.0,
      "max": 1000.0
    },
    "biteDrainPercent": {
      "type": "number",
      "default": 100.0,
      "min": 0.0,
      "max": 1000.0
    },
    "sunlightDamage": {
      "type": "formula",
      "default": null
    },
    "waterDamage": {
      "type": "formula",
      "default": null
    },
    "regeneration": {
      "type": "formula",
      "default": null
    },
    "radiantSuppresses": {
      "type": "boolean",
      "default": true
    },
    "holyWaterSuppresses": {
      "type": "boolean",
      "default": true
    },
    "sunlightDisadvantage": {
      "type": "boolean",
      "default": true
    },
    "requireInvitation": {
      "type": "boolean",
      "default": true
    },
    "regenerationInSunlight": {
      "type": "boolean",
      "default": false
    },
    "regenerationInWater": {
      "type": "boolean",
      "default": false
    }
  },
  "warding-bond": {
    "transfer": {
      "type": "number",
      "default": 100.0,
      "min": 0.0,
      "max": 1000.0
    },
    "distance": {
      "type": "number",
      "default": 60.0,
      "min": 0.0,
      "max": 10000.0
    },
    "breakAtZero": {
      "type": "boolean",
      "default": true
    },
    "shareManualHP": {
      "type": "boolean",
      "default": true
    }
  },
  "divine-smite": {
    "offset": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 20.0
    },
    "maximum": {
      "type": "number",
      "default": 5.0,
      "min": 0.0,
      "max": 100.0
    },
    "favorite": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 50.0
    },
    "die": {
      "type": "number",
      "default": 8.0,
      "min": 2.0,
      "max": 100.0
    },
    "damageType": {
      "type": "damage",
      "default": "radiant"
    },
    "allowUnarmed": {
      "type": "boolean",
      "default": false
    },
    "allowRanged": {
      "type": "boolean",
      "default": false
    },
    "minimumLevel": {
      "type": "number",
      "default": 2.0,
      "min": 1.0,
      "max": 20.0
    },
    "freeSlotLevel": {
      "type": "number",
      "default": 1.0,
      "min": 1.0,
      "max": 9.0
    }
  },
  "aura-of-protection": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 10000.0
    },
    "greaterRadius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 10000.0
    },
    "minimumBonus": {
      "type": "number",
      "default": 1.0,
      "min": -100.0,
      "max": 100.0
    },
    "additionalBonus": {
      "type": "number",
      "default": 0.0,
      "min": -100.0,
      "max": 100.0
    },
    "greaterLevel": {
      "type": "number",
      "default": 18.0,
      "min": 1.0,
      "max": 20.0
    },
    "minimumLevel": {
      "type": "number",
      "default": 6.0,
      "min": 1.0,
      "max": 20.0
    }
  },
  "lay-on-hands": {
    "distance": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "remedyCost": {
      "type": "number",
      "default": 5.0,
      "min": 0.0,
      "max": 1000.0
    },
    "healUndead": {
      "type": "boolean",
      "default": false
    }
  },
  "divine-sense": {
    "distance": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 10000.0
    },
    "blockCover": {
      "type": "boolean",
      "default": true
    },
    "duration": {
      "type": "number",
      "default": 12.0,
      "min": 0.0,
      "max": 86400.0
    }
  },
  "defense": {
    "bonus": {
      "type": "number",
      "default": 1.0,
      "min": -100.0,
      "max": 100.0
    }
  },
  "dueling": {
    "bonus": {
      "type": "number",
      "default": 2.0,
      "min": -100.0,
      "max": 100.0
    }
  },
  "great-weapon-fighting": {
    "threshold": {
      "type": "number",
      "default": 2.0,
      "min": 0.0,
      "max": 100.0
    }
  },
  "protection": {
    "range": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "requireShield": {
      "type": "boolean",
      "default": true
    }
  },
  "interception": {
    "range": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "reduction": {
      "type": "formula",
      "default": "1d10 + @prof"
    }
  },
  "improved-divine-smite": {
    "damage": {
      "type": "formula",
      "default": "1d8"
    },
    "damageType": {
      "type": "damage",
      "default": "radiant"
    }
  },
  "paladin": {
    "preparationDivisor": {
      "type": "number",
      "default": 2.0,
      "min": 1.0,
      "max": 20.0
    },
    "preparationExtra": {
      "type": "number",
      "default": 0.0,
      "min": -100.0,
      "max": 100.0
    },
    "minimumPrepared": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 100.0
    }
  },
  "crusaders-mantle": {
    "bonus": {
      "type": "formula",
      "default": "1d4"
    },
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "aura-of-life": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "reviveHP": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "aura-of-purity": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "circle-of-power": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "aura-of-vitality": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "holy-weapon": {
    "damage": {
      "type": "formula",
      "default": "2d8"
    },
    "light": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "elemental-weapon": {
    "bonusOffset": {
      "type": "number",
      "default": 0.0,
      "min": -100.0,
      "max": 100.0
    }
  },
  "guardian-of-faith": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "damage": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 10000.0
    },
    "damagePool": {
      "type": "number",
      "default": 60.0,
      "min": 0.0,
      "max": 10000.0
    }
  },
  "spirit-guardians": {
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    },
    "speedPercent": {
      "type": "number",
      "default": 50.0,
      "min": 0.0,
      "max": 100.0
    }
  },
  "spirit-shroud": {
    "radius": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    },
    "slow": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "searing-smite": {
    ...spellSave("con"),
    ...smiteDamage("fire"),
    "burn": {
      "type": "formula",
      "default": "1d6"
    }
  },
  "thunderous-smite": { ...spellSave("str"), ...smiteDamage("thunder") },
  "wrathful-smite": { ...spellSave("wis"), ...smiteDamage("psychic") },
  "branding-smite": { ...smiteDamage("radiant") },
  "ensnaring-strike": { ...spellSave("str"), ongoingDamage: { type: "formula", default: null },
    damageType: { type: "damage", default: "piercing" } },
  "blinding-smite": { ...spellSave("con"), ...smiteDamage("radiant") },
  "staggering-smite": { ...spellSave("wis"), ...smiteDamage("psychic") },
  sanctuary: spellSave("wis"),
  "banishing-smite": {
    ...smiteDamage("force"),
    "threshold": {
      "type": "number",
      "default": 50.0,
      "min": 0.0,
      "max": 10000.0
    }
  },
  "compelled-duel": {
    ...spellSave("wis"),
    "radius": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "ceremony": {
    "comingOfAge": {
      "type": "formula",
      "default": "1d4"
    },
    "dedication": {
      "type": "formula",
      "default": "1d4"
    },
    "weddingAC": {
      "type": "number",
      "default": 2.0,
      "min": -100.0,
      "max": 100.0
    },
    "weddingDistance": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "command": {
    "blockActions": {
      "type": "boolean",
      "default": true
    },
    "blockMove": {
      "type": "boolean",
      "default": true
    }
  },
  "divine-favor": {
    "damage": {
      "type": "formula",
      "default": "1d4"
    },
    "damageType": {
      "type": "damage",
      "default": "radiant"
    }
  },
  "hunters-mark": {
    "damage": {
      "type": "formula",
      "default": "1d6"
    }
  },
  "extra-attack": {
    "attacks": {
      "type": "number",
      "default": 2.0,
      "min": 1.0,
      "max": 20.0
    }
  },
  "holy-nimbus": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "radius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    },
    "damage": {
      "type": "formula",
      "default": "10"
    },
    "damageType": {
      "type": "damage",
      "default": "radiant"
    },
    "bright": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    },
    "dim": {
      "type": "number",
      "default": 60.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "elder-champion": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "healing": {
      "type": "formula",
      "default": "10"
    },
    "radius": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "avenging-angel": {
    "duration": {
      "type": "number",
      "default": 3600.0,
      "min": 1.0,
      "max": 86400.0
    },
    "flight": {
      "type": "number",
      "default": 60.0,
      "min": 0.0,
      "max": 1000.0
    },
    "radius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    },
    "fearDuration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    }
  },
  "exalted-champion": {
    "duration": {
      "type": "number",
      "default": 3600.0,
      "min": 1.0,
      "max": 86400.0
    },
    "radius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "invincible-conqueror": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "critical": {
      "type": "number",
      "default": 19.0,
      "min": 1.0,
      "max": 20.0
    },
    "attacks": {
      "type": "number",
      "default": 1.0,
      "min": 0.0,
      "max": 20.0
    }
  },
  "living-legend": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "slotLevel": {
      "type": "number",
      "default": 5.0,
      "min": 1.0,
      "max": 9.0
    }
  },
  "mortal-bulwark": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "sight": {
      "type": "number",
      "default": 120.0,
      "min": 0.0,
      "max": 1000.0
    },
    "slotLevel": {
      "type": "number",
      "default": 5.0,
      "min": 1.0,
      "max": 9.0
    }
  },
  "dread-lord": {
    "duration": {
      "type": "number",
      "default": 60.0,
      "min": 1.0,
      "max": 86400.0
    },
    "radius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    },
    "damage": {
      "type": "formula",
      "default": "4d10"
    }
  },
  "protective-spirit": {
    "healing": {
      "type": "formula",
      "default": "1d6 + floor(@paladinLevel / 2)"
    },
    "threshold": {
      "type": "number",
      "default": 50.0,
      "min": 0.0,
      "max": 100.0
    }
  },
  "aura-of-alacrity": {
    "radius": {
      "type": "number",
      "default": 5.0,
      "min": 0.0,
      "max": 1000.0
    },
    "greaterRadius": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    },
    "speed": {
      "type": "number",
      "default": 10.0,
      "min": -100.0,
      "max": 1000.0
    }
  },
  "divine-allegiance": {
    "radius": {
      "type": "number",
      "default": 5.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "glorious-defense": {
    "radius": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "vigilant-rebuke": {
    "radius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    },
    "damage": {
      "type": "formula",
      "default": "2d8 + @mod"
    }
  },
  "aura-of-the-guardian": {
    "radius": {
      "type": "number",
      "default": 10.0,
      "min": 0.0,
      "max": 1000.0
    },
    "greaterRadius": {
      "type": "number",
      "default": 30.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "emissary-of-redemption": {
    "reflection": {
      "type": "number",
      "default": 50.0,
      "min": 0.0,
      "max": 1000.0
    }
  },
  "half-elf": {
    "standard": {
      "type": "boolean",
      "default": true
    },
    "high": {
      "type": "boolean",
      "default": true
    },
    "wood": {
      "type": "boolean",
      "default": true
    },
    "drow": {
      "type": "boolean",
      "default": true
    },
    "aquatic": {
      "type": "boolean",
      "default": true
    },
    "detection": {
      "type": "boolean",
      "default": true
    },
    "storm": {
      "type": "boolean",
      "default": true
    }
  },
  "background": {
    "autoEquipment": {
      "type": "boolean",
      "default": true
    },
    "gold": {
      "type": "number",
      "default": null,
      "min": 0.0,
      "max": 100000.0
    }
  }
};
