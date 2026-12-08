# D&D 2014 Automation 0.0.5

This first prototype targets Foundry VTT 14.369 and D&D 5e 6.1.2 with the 2014 (Legacy) rules. It ships its own 2014 Paladin class and shows Aura of Protection in the standard saving throw workflow and character sheet. English and Russian UI translations are provided.

## Installation

Published releases can be installed from the stable manifest and updated in Foundry. See the [release guide](docs/UPDATES.md).

Back up the installed module folder outside `Data/modules/` and shut down the test world. Replace `Data/modules/dnd-2014-automation/` with the folder from the ZIP. Restart Foundry, verify that D&D 2014 Automation is active, and reload each connected client.

Inspect runtime diagnostics in the browser console with `game.modules.get("dnd-2014-automation").api.diagnostics()`.

## Paladin levels 1–6

Target creatures before making an attack. A hit can offer Divine Smite in its chat card. Open Lay on Hands to choose the target and treatment, or the feature for Divine Sense, fighting style, spell preparation, oath, Channel Divinity or Extra Attack. Protection is declared before the matching attack. Extra Attack runs two native attack rolls as one Attack action. Optional Tasha features are a world setting.

The paladin, oath options, level 1–2 spells and Find Steed profiles come from packs built with the module. Native spell activities still use the GM's judgment for orders, forced movement and individual ongoing conditions. The new workflows are covered by automated checks and still need a live Foundry playtest.

## Verify the aura

Create a square-grid scene at 5 feet per square. Add an allied level 6 paladin with Charisma 16 and the Aura of Protection feature granted by Paladin (2014) from this module's compendium, an allied level 18 paladin with Charisma 20, and allied and hostile targets. Test saves at 10 and 30 feet, movement across those boundaries, both paladins active at once, unconsciousness and recovery, and a client with graphics off. The sheet underlines modifiers adjusted by the aura and shows its contribution on hover. The highest applicable bonus is the one used by the roll. Repeat the checks from both GM and player clients with standard, concentration, and death saves.

Actors without a resolved token receive their own eligible aura. With multiple linked copies on a scene, use a selected token or an activity card that names the target token. The aura uses token disposition, nearest occupied spaces, elevation and the scene's native diagonal rules. A paladin at 0 HP loses the aura when the actor has the native unconscious or dead condition.

Combat starts and ends automatically show and hide graphics. The token HUD button overrides the current state until the next transition. The client graphics setting controls this client's display. The world `Automatic auras` setting controls mechanics.

From the source repository, run `npm ci --ignore-scripts`, `npm run build:packs`, and `npm test`. The new compendium and sheet display have yet to be verified in the target Foundry world. Exact release target checks, additional scenarios and replacement notes are in the [Russian guide](README.md).
