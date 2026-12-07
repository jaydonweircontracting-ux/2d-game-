# The Long Run

A detailed 2D live world, in the spirit of the video
["I Gave 100 People a Fantasy World for 10,000 Years"](https://www.youtube.com/watch?v=nkm8oMUQ74g)
(The Long Run, Dec 2026) — a program that plays itself, one year
at a time. This repo is that idea rebuilt as its own standalone
2D game: a huge seeded world that lives on its own.

## This pass: world generation

Six systems, one rule — every tile is a pure function of
`(seed, x, y)`, so the same seed builds exactly the same world
and a different seed builds genuinely different geography:

- **Terrain** — elevation with continents, hills, ridged
  mountains and stepped plateaus; grass, dirt, sand, stone and
  water; natural coastlines with sand rims and shallow shelves.
- **Rivers and water** — rivers picked per 64-tile cell and
  walked downhill by steepest descent into sea or lake, with
  tributaries, flow-based width and pit lakes. Lakes, ponds,
  wetlands and oceans (deep vs shallow water).
- **Biomes and climate** — temperature (latitude + altitude),
  rainfall and humidity fields drive grassland, forest, dense
  forest, desert, tundra, snow, wetland and mountain, with
  noise-wiggled borders. Four seasons shift the palette
  (🍂 button, bottom right).
- **Geology** — ore veins (copper, iron, tin, coal, gold,
  silver) and surface rock layers, queryable per tile
  (`window.__lr.ore(x, y)`). People can mine deposits, smelt ores and make tools through the settlement simulation.
- **Vegetation and wildlife** — tree species per biome (oak,
  birch, pine, spruce, palm, willow), grass tufts, bushes,
  flowers, cacti, forest density with natural clearings, and a
  habitat classes that seed the living wildlife simulation.
- **Seeds** — `test/seed-test.mjs` compares real generated data
  (elevation grids, water masks, river paths, biome maps):
  36/36 pass. `probe/probe-world.mjs` verifies it in a real
  phone-sized browser: 34/34 pass.

## Elements: the full periodic table

Every element (all 118) lives in the world as data: 72 form
deterministic deposits in the ground, rarity-tiered (iron and
silicon everywhere, gold and lutetium thin). The 26 synthetic
elements never occur naturally. The world map has an ⛏️ Elements
overlay — coloured dots per deposit, tap a marker to inspect it
(symbol, name, category, atomic number, crustal abundance, host
rock layer, biome).

## Day and night

A real 24-hour clock (top left, Day 1 · 12:00 at boot). The sun
arcs across the sky by day, the moon by night, stars come out
after dark. Light follows the clock — bright midday, warm low
light at dawn and dusk, dark moonlit night — and the minimap and
world map dim with it. Trees cast shadows whose direction and
length follow the sun (long west at dawn, short at noon, long
east at dusk). The ⏱ button cycles 1× / 6× / 24× / paused.
Seasons advance automatically every 30 days; the 🍂 button stays
a manual override. Time never touches world data: the same seed
still builds exactly the same land.

## World simulation: plants, soil, water, geology

The world is alive now, on top of the generator and the clock
(`src/sim.ts`, ticked one game-day at a time, regionally, never
every frame):

- **Plants** — trees, bushes, flowers, grass and wild grain
  crops, each in stages seed → growing → mature → dead. Growth
  reads soil moisture and fertility, sunlight (season) and
  temperature (biome climate). Mature plants seed neighbours,
  bare ground sprouts on its own, dead plants feed nutrients
  back to the soil and clear after a few days. Stages are
  visible: sprouts, half-grown trees, full canopies, bare dead
  trunks and dry stalks.
- **Soil + water** — every land tile carries moisture and
  fertility. Rain (per chunk, from the rainfall field and the
  season) soaks the ground; evaporation is moisture-limited, so
  a dry spell thins soil over weeks instead of killing a forest
  in days; rivers, lakes and wetlands keep their banks wet;
  plants drink and eat as they grow; fertility drifts toward
  the biome baseline.
- **Geology** — eight geological regions per world, each with
  its own richness (0.6–1.4×), set the size of every deposit.
  Deposits hold a real amount of ore that `extractAt` depletes;
  a mined-out deposit reads as gone on the map and in the
  Elements overlay.
- **Materials** (`src/materials.ts`) — ~40 common materials
  (iron, copper, gold, silver, carbon, silicon, wood per
  species, grain, fibre…) with hardness, density, value,
  source and a refine path (iron → iron-ingot, grain → flour),
  wired for future crafting. The 118-element table underneath
  is unchanged: no atoms, no chemical reactions.
- **Determinism** — the starting world is still a pure function
  of the seed; the sim is deterministic given the same tick
  sequence (same seed + same days = identical state), and
  different seeds grow genuinely different ecosystems.

Tap any tile on the world map to inspect it: plant kind,
species and stage, soil moisture and fertility, rain today,
and deposit remaining. Harvesting is modelled
(`harvestAt`: a mature oak yields 12 wood and clears the
ground) but has no gameplay UI yet — same for mining.

The world now contains people, settlements, wildlife and a growing civilization layer. Save/load and world sharing are not implemented yet.

## Civilization layer and REA research

The first settlement-scale civic layer is now wired into the daily world loop
(src/civilization.ts). It observes the existing individual people and settlement
systems once per world day, produces a settlement census, tracks workforce and
wellbeing, records population/settlement changes, and exposes evidence-gated
civilization eras and a world chronicle through window.__lr.civilization().

This is an additive overview layer: People, Knowledge, Farm and Industry remain
the authoritative systems. It does not yet implement births, households,
physical books, hauling, markets, governance, diplomacy or military logistics;
those are specified as follow-on systems in docs/CIVILIZATION_SYSTEMS.md.

REA setup and the evidence-based Songs of Syx/reference-game investigation
workflow are documented in docs/REA_WORKFLOW.md. REA itself is a local MCP
developer tool and must be installed on the developer workstation using its
official setup process; this repository does not silently install or execute it.

## NPC emotions, wants, discoveries and history

The new daily social layer (`src/social.ts`) derives each person's emotional state from their real physical needs and personality: contentment, curiosity, fear, stress, loneliness, hope, anger and sadness. It ranks wants such as food, water, rest, warmth, safety, belonging, knowledge, recognition and comfort. Existing People needs still drive survival actions; the new emotional model is exposed for inspection and future action-planner integration.

Real discoveries from the Knowledge system enter a shared discovery register only when a person actually reaches discovery level 3: stone cutting, wooden tools, fire, cooking, farming, mining, smelting, bronze and iron smelting. Breakthroughs and natural disasters become stories. Nearby people can pass rumours between one another; sociability affects sharing and memory affects how well details survive, so stories can become distorted.

Culture progresses through gestures, language, storytelling, writing and bookmaking. As the community accumulates history, chroniclers create dated books from real events. Open the **Library** panel to read book pages, discoveries, oral rumours and the recent chronicle. Select an adult reader and a topic in the book to study it; the person must live at that settlement, and normal prerequisites, experimentation and practice still apply. These are structured in-world book records; physical paper, ink, copying and scribe jobs remain follow-on work. The current history records are in-memory and are not yet persisted through save/load. See `docs/NPC_MIND_AND_HISTORY.md`.

Runtime inspection is available through `window.__lr.socialHistory()`, `personMind(id)`, `discoveryList()`, `rumours()` and `historyBooks()`. The social layer updates once per game day.

## God sandbox and living wildlife

The God tools panel lets you trigger rain, fire, tornadoes, volcanoes, tsunamis, earthquakes and mudslides at a selected world location. It also places individual rabbits, deer, boars, foxes, wolves, bears, birds, fish and insects on valid habitat.

Wildlife is simulated as individual animals, not just map decorations. Each tracks age, sex, hunger, thirst, health, energy, habitat and behaviour. Herbivores forage, predators hunt, prey flee, animals seek water, rest, reproduce and die. The world renderer draws visible creatures and the God tools panel reports live population counts. The simulation is deterministic for a fixed seed and day sequence.

This is the first ecosystem pass: grazing does not yet remove plant biomass; aquatic and insect food webs, long-distance migration, packs/herds, disease, domestication and save/load persistence remain future work. See `docs/WILDLIFE_SIMULATION.md` and `docs/WORLDBOX_FEATURE_PARITY.md`.

## Families, generations and kingdoms

People now have deterministic ages, sexes and expected lifespans. Adults age naturally; children are real named NPCs with their own needs, traits, IDs and parent links. Children remain near a living parent, receive simplified household care and become independent at age 16. Their sprites scale with their life stage. The first pass supports family formation, up to four children per family, lineage records and family birth/death history.

Settlements can form larger realms when their population and geographic grouping support it. Kingdoms track capitals, member settlements, population, culture, territory influence, stability and diplomatic relations. Growing realms can absorb nearby populated outposts into their sphere of influence. When a ruler dies or leaves, succession favours an eligible member of the ruling family before selecting another adult. Kingdoms can raise citizen levies from existing adult tool-holders. Healthy members train over time and organise into companies with real NPC rosters, captains and morale. You can select a company in Society, tap a map location to send its actual members marching there, and recall them; urgent survival needs take priority and members return to their garrison post when stable. Deployed members can load bread and fruit from their home granary while nearby; company supply reflects the food actually carried and granary stores are consumed. Stone spears consume carried wood and stone; metal spears and bronze/iron mail consume ingots from settlement stores and require learned metalworking and smithing. Hostile realms can resolve border clashes that affect stability and war records, injure actual levy members and can cause deaths through the normal People system.

Open **Society** in the game to inspect family lineages, births, deaths, kingdoms, leaders and recent history. The world map now shades each kingdom's claimed influence and draws political borders; unclaimed land stays uncoloured. Runtime hooks: `window.__lr.society()`, `families()`, `kingdoms()` and `familyOf(personId)`.

This remains a staged social/political simulation. Children inherit fragments of parental knowledge as experimentation, not instant mastery; they must still practise and discover independently. Kingdom culture is inferred from the discoveries actually known across its population. Succession, territory influence, citizen levies and abstracted border clashes are now represented, but companies now pathfind as groups of existing citizens and hold basic garrison posts, but they do not yet use advanced formations or tactical commands, and there are no supply lines, tactics, detailed polygon borders, laws, taxes, rebellion or persistent save/load. Child care is simplified and partnerships are not a full relationship/consent model. See `docs/FAMILIES_AND_KINGDOMS.md`.

## Run it

```sh
npm install
npm run build
npx vite preview   # or serve dist/ on any static server
```

Open `http://localhost:4173/` — drag (or WASD / arrow keys) to
pan. A seed can be fixed with `?seed=12345`: the same seed
always builds the same land, different seeds build genuinely
different land.

## Tests

```sh
python3 -m http.server 8903 --directory dist
node probe/probe-world.mjs
```

The probe boots the game in a real phone-sized browser and checks
terrain rendering, seed determinism (same seed reproduces, different
seeds differ), clustered forests, the river and sea, the map, and
the minimap following the view — plus the living systems: a young
tree growing to mature over 40 days, rain raising soil moisture,
plants dying and regrowing over 30 days, a deposit depleting when
extracted, harvesting a mature tree for wood, materials, and
different seeds growing different vegetation. `npm test` runs the
seed suite (44 checks, incl. 9 sim checks: same seed + same ticks
= identical sim state, different seeds = different ecosystems,
growth, rain, fertility return, depletion, region richness).

## Next step

The world foundation is live at
https://jaydonweircontracting-ux.github.io/2d-game-/ (repo
https://github.com/jaydonweircontracting-ux/2d-game-). Next: the
sun, moon, dark and light, shadows and time build is in; the
ecosystem mechanics (light competition, water height ceiling,
seed bank, pollinator speciation, fire succession, grazers,
pests) implant on top of this sim, then the character.


## Hollowvale adventure mode

The original Hollowvale character/adventure game is being consolidated into this repository as a second entry point. Open **Adventure** from the world HUD or visit `hollowvale.html`. The default `index.html` remains The Long Run world simulation. See [the migration notes](docs/HOLLOWVALE_MIGRATION.md) for the source inventory and shared-world integration stage.
