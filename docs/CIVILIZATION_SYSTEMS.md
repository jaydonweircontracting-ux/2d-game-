# Civilization systems roadmap — Songs of Syx-inspired, original implementation

This roadmap extends The Long Run's existing world, people, knowledge, farming, industry and disaster simulation. Songs of Syx is a design reference only; use original code, assets, UI and balancing.

## Existing foundations to preserve
- Seeded terrain, tectonic plates, biomes, climate, rivers, oceans and lakes.
- 118-element periodic table and geological deposits.
- Day/night clock, seasons, weather and natural disasters.
- Soil moisture/fertility, plant growth, seed spread, orchards and harvesting.
- Individual named people with needs, traits, skills, knowledge, teaching, experimentation, tools, mining, farming, food processing and smelting.
- Settlement sites, huts, fires, furnaces, granaries, fields and place-name memory/gossip.
- Deterministic seed tests and browser probes.

Do not rebuild these systems or create duplicate authoritative inventories/needs.

## Systems required
### Citizens and population
Age, life stages, birth/death causes, family links, parent/child relations, households, housing capacity, health, injury, disease exposure, nutrition, sanitation, care, migration and population pressure. Population growth must be simulation-driven, not periodic random spawning.

### Work and skills
Job definitions, workplaces, job slots, labour priorities, work reservations and task assignment. Citizens choose work based on needs, skill, distance, training and community demand. Urgent needs interrupt work. Skill improves through practice, teaching and apprenticeship. Productivity depends on skill, tools, health, rest and workplace conditions.

### Needs and services
Food preferences and nutrition, water, shelter, warmth, sleep, safety, social contact, belonging, recreation and purpose. Wells, kitchens, clinics, schools, markets, baths, meeting places, libraries and cultural services. Needs influence health, morale, migration, productivity and reproduction.

### Economy and logistics
A shared item/material registry; recipes consume inputs and produce outputs; stockpiles have capacity, decay and access rules. Hauling physically moves goods. Production cannot consume items that have not arrived. Food reserve targets, seasonal forecasts, rationing, markets, prices, trade routes, taxes, wages, household consumption and treasury ledgers expose real bottlenecks.

### Settlement and infrastructure
Building footprints, construction stages, material costs, maintenance, damage and repair; housing occupancy; roads improve movement and hauling; water, waste, fire safety, storage, workshops and public-service coverage. Growth depends on resources, jobs, safety, housing and environment.

### Knowledge and history
Preserve individual Knowledge and DISCOVERIES. Knowledge spreads through teaching, physical books, libraries, apprenticeships and contact between settlements. Discoveries require observation, experimentation, skill and resources. Chronicle births, deaths, migration, discoveries, buildings, disasters, conflicts, treaties and founding events. Books are physical craftable objects; libraries preserve and copy them; books can be lost, damaged or rediscovered.

### Governance, diplomacy and military
First pass implemented: settlement clusters can form realms at a population threshold, select leaders, track capitals/territory/stability and evolve diplomatic relations through friendly, allied, rival and war states. Remaining: councils, laws, policies, public budgets, factions, trust/grievance simulation, trade diplomacy, migration treaties, military units, supply lines, conquest and rebellion. Military units require recruitment, training, equipment, food, command, supply lines, morale and recovery. No free armies or equipment.

### Technology progression
A dependency graph, not a linear level counter. Early fire, stone tools, shelter, cooking, language and farming; pottery, weaving, carpentry, kilns, copper, bronze, iron, steel; roads, bridges, boats, irrigation, mills and writing; later mathematics, navigation, mechanics, engines, electricity, flight and modern industry. Each discovery requires prerequisites, evidence, resources, skilled people and time. Unlock only recipes/buildings that actually exist.

## Implementation order
1. Citizen identity, age, family and household persistence. (First pass implemented: see docs/FAMILIES_AND_KINGDOMS.md.)
2. Job registry, workplaces, labour allocation and reservations.
3. Physical stockpiles, hauling and recipe ledger.
4. Health, nutrition, services and housing capacity.
5. Knowledge books, libraries and world chronicle.
6. Migration, trade, governance and diplomacy.
7. Military logistics and conflict.
8. Technology dependency graph and late-era production chains.

## Acceptance tests
- One authoritative source for needs, inventory, skills and discoveries.
- Every produced item has a source, recipe, destination and consumption record.
- Every citizen has a traceable decision reason and job reservation.
- Same seed + same ordered inputs yields identical simulation outcomes.
- Different seeds produce genuinely different geography and resource access.
- Long runs detect starvation, shortages, disease, overpopulation, deadlocks and disaster damage.
- Browser probes inspect actual outcomes, not merely function existence.
