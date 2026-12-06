# WorldBox-inspired feature parity plan for The Long Run

This is an original implementation plan for The Long Run. It uses WorldBox's public feature categories as a reference, but does not copy WorldBox source code, assets, UI art, names, or proprietary data.

## Reference feature groups

WorldBox publicly describes a living sandbox with creatures that have traits and needs; four civilized fantasy races; kingdoms, colonization and sailing; diplomacy, wars, rebellion and empire collapse; destructive powers such as lightning, tornadoes, acid rain, nukes, meteorites and plague; creatures including demons, skeletons, zombies, tumors, cold ones, dragons and UFOs; plus world editing and procedural maps.

## Existing The Long Run systems to build on

- Seeded procedural continents, elevation, mountains, rivers, lakes, climate and biomes.
- 118 elements, geological deposits, rock layers, materials and extraction.
- Day/night, seasons, weather, tectonic plates, volcanoes and natural disasters.
- Plant/soil/water ecology, growth, spreading, harvest, regrowth and orchards.
- Human NPCs with physical needs, personality, skills, learning, teaching, farming, mining, metallurgy, tools, huts, fires and settlements.
- Daily emotions, wants, discovery register, rumours, chronicle and structured history books.
- Seven player-triggered terrain powers are now available from the God tools panel: rain, fire, tornado, volcano, tsunami, earthquake and mudslide.

## Full implementation target

### 1. God sandbox and world editor
- Paint/erase terrain, water, sand, hills, mountains, forests, biomes and resource deposits with adjustable brush size.
- Spawn/remove living creatures and settlers; inspect, pick up, move, protect, heal, bless, curse or remove individuals.
- Environmental powers: rain, lightning, fire, tornado, volcano, earthquake, tsunami, flood, drought, blizzard, acid rain and plague.
- Destruction powers: meteor impact, controlled explosion/nuclear-scale blast, radiation/contamination and aftermath ecology.
- Life powers: plant forests, seed crops, restore soil, spawn wildlife, heal land and create new habitats.
- Time controls: pause, single-step, speed presets and simulation-year jumps, with clear warnings for large catch-up steps.
- Save/load worlds, export/import maps and scenario presets.

### 2. Creature ecosystem
- Real animal populations rather than habitat labels only: herbivores, predators, omnivores, birds, fish, insects and decomposers.
- Food webs: plants feed herbivores; predators hunt prey; scavengers consume remains; decomposers return nutrients.
- Individual needs, traits, health, age, sex, hunger, thirst, energy, temperature, fear, aggression, curiosity and social behaviour.
- Reproduction, offspring, inheritance, population limits, migration, territory, disease and natural population crashes.
- Creature AI: seek food/water/shelter/mates, flee danger, hunt, defend young, form packs/herds and adapt to seasons.
- Fantasy life as optional original species: intelligent non-human peoples, undead, demons, dragons and other mythic wildlife, each with distinct ecology and behaviours.

### 3. People, races and civilizations
- Human and optional fantasy peoples with distinct bodies, traits, lifespans, needs, skills, learning rates and environmental adaptations.
- Households, parents, children, ageing, relationships, friendship, rivalry, loyalty, grief, memory and family lineage.
- Language, culture, traditions, religion/belief systems and cultural identity emerging from shared history.
- Settlements grow from camps to villages, towns and cities; zoning, housing, storage, farms, workshops, roads, walls, services and public spaces.
- Resource chains, hauling, stockpiles, production, markets, trade routes, taxes, wealth, scarcity and logistics.
- Kingdoms form from settlements; rulers, succession, laws, borders, capitals, vassals, alliances, claims and administration.
- Colonization and exploration: scouts, expeditions, new settlements, ships, ports, navigation and distant continents.

### 4. Diplomacy and conflict
- Relationships between kingdoms: friendship, distrust, rivalry, alliances, non-aggression, trade agreements and vassalage.
- Grievances, border disputes, succession claims, raids, declarations of war, peace treaties and war exhaustion.
- Armies with recruitment, equipment, training, morale, supply, commanders, formations, sieges and casualties.
- Rebellions, civil wars, independence movements, coups, kingdom collapse and successor states.
- War outcomes depend on population, food, equipment, geography, leadership, morale and supply rather than arbitrary random rolls.

### 5. Discovery and technological evolution
- Discoveries are learned by individuals, taught to others and preserved in oral/written history.
- Technology tree with prerequisites and material requirements: fire, tools, agriculture, pottery, weaving, construction, mining, metallurgy, sailing, machinery, electricity, chemistry, medicine, engines, flight and spaceflight.
- Technologies must change what people can actually build, craft, transport, produce or use; no era unlocks without evidence and resources.
- Books, libraries, schools, scribes, research workshops, copying, translation, loss and rediscovery.

### 6. Natural world and disasters
- Expand existing weather and geological events with droughts, blizzards, heat waves, floods, lightning strikes, disease outbreaks, pests, meteor impacts and long-term climate shifts.
- Each event must have visible terrain/ecology/civilization consequences and be recorded in the chronicle.
- Ecosystems recover, migrate or permanently change after disasters; settlements can adapt, relocate or collapse.

## Development order and acceptance gates

1. **Sandbox tools:** current seven powers, then terrain/biome/forest brushes, creature placement and inspect/move/heal tools. Every action must change actual world state and appear in the event history.
2. **Wildlife simulation:** first playable ecosystem is implemented in `src/animals.ts`: individual rabbits, deer, boars, foxes, wolves, bears, birds, fish and insects; daily needs, habitats, movement, foraging, predation, fleeing, reproduction, deaths, placement tools and population stats. Next: biomass depletion, full insect/aquatic food webs, seasonal migration, packs/herds, disease, domestication and persistence.
3. **Creature/person life cycles:** named children, parent IDs, age stages, ageing, natural lifespan, family history, household care and first-pass inheritance of practical knowledge are implemented. Next: richer relationships, family memory and long-term cultural identity.
4. **Kingdoms and settlements:** first kingdom operations are implemented: settlement clusters, capitals, culture, population, stability, territory influence, ruling-family succession, citizen levies and abstracted border clashes. Next: visible political borders, laws, stockpiles, production, physical colonization and independent settlement collapse.
5. **Diplomacy and war:** relationships, grievances, armies, logistics, rebellion and peace. Test supply, morale and political outcomes.
6. **Fantasy peoples and powers:** add original species and supernatural powers after the biological/social simulation can support them.
7. **Late technology:** ships, industrial production, electricity, engines, flight and space exploration; each requires a complete resource/knowledge chain.

## Current implementation status (honest)

- Existing terrain, ecology, humans, learning, farming, mining, metallurgy, disasters, emotions and oral/written history: implemented to varying depths in their own modules.
- God powers panel: implemented for rain, fire, tornado, volcano, tsunami, earthquake and mudslide, using the existing real disaster engine.
- Wildlife first pass: implemented and under automated regression tests; see `docs/WILDLIFE_SIMULATION.md`. It is not yet a complete food-web model or persistent across reloads.
- Family/kingdom first pass: implemented in `src/society.ts`, integrated with actual People births and age progression. Inspect via the Society panel or `window.__lr.society()`. Details and limitations: `docs/FAMILIES_AND_KINGDOMS.md`.
- Still not implemented: full brush-based world editor, lightning as a selectable power, meteor impacts, nuclear/radiation effects, plague, fantasy races/creatures, physical political-map borders, colonization/ships, complete diplomacy, individual soldiers, weapon equipment, supply lines, tactical warfare, conquest, rebellion, religion, full technology effects, world save/load and map sharing.
- The WorldBoxUnlocked upload is a small third-party .NET trait-unlock mod, not a WorldBox game build or a reusable implementation of these systems.
