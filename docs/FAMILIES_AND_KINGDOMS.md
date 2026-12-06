# Families, generations and kingdoms

The family/kingdom layer is an original simulation connected to the existing People system.

## Citizen lifecycle

- Every person has a deterministic sex, age in game-days and expected lifespan.
- Adults age naturally; old age eventually reduces health to zero and uses the existing death/bones path.
- New children are actual People records with their own IDs, names, locations, parent IDs, needs, traits and future lifespan.
- Children stay close to a living parent, receive simplified household care, and become independent at age 16.
- Personality traits and expected lifespan are inherited from both parents with small deterministic mutations, creating gradual family-level variation over generations.
- The renderer scales children and young adults differently from adults.
- The People population ceiling is 120 for this phase.

## Families and lineage

- Compatible, unrelated adults in the same settlement can form a family.
- Family records preserve founders, partners, children, parent IDs, birth days and deaths.
- Births require a stable partnership, an adult mother, adequate health and needs, available settlement capacity and a population below the world cap.
- Families are capped at four children in this first pass.
- A surviving partner can form a new family after bereavement.
- Family records and a recent event chronicle are available through the Society panel and runtime inspection hooks.

## Kingdoms

- Settlements are grouped by geographic proximity.
- A cluster can found a realm when it reaches 18 people.
- Each realm elects its leader from adult citizens using ambition, cooperation, intelligence and sociability.
- Kingdom records track their capital, member settlements, population, families, territory radius, stability and government stage (clan council, chiefdom, kingdom).
- Relations between realms evolve over time into neutral, friendly, allied, rival or war states. Nearby borders create more tension; distant realms have more opportunity to improve relations.

## Cultural inheritance and kingdom operations

- Children can inherit fragments of practical knowledge from either parent. The inherited state begins at Experimented, never at mastery; practice and discovery are still required.
- A kingdom's cultural tradition is derived from discoveries actually known by its citizens (for example farming, stonecraft, bronze craft or ironworking).
- Growing realms can bring nearby populated outposts into their sphere of influence as their population grows.
- The world map paints tile-level political ownership with translucent realm colours and crisp borders; `window.__lr.kingdomAt(x, y)` resolves the owning realm or returns `null` for unclaimed land.
- When a ruler dies or leaves, eligible members of the ruling family are considered before the wider adult population.
- Citizen levies are drawn from existing adult citizens who already carry tools. Each kingdom records the actual citizen IDs assigned to its levy; strength reflects the tool tier and leadership. No soldiers or equipment are spawned for free.
- Hostile kingdoms with levies can resolve abstracted border clashes. Outcomes affect stability and war records, but do not yet simulate individual combatants or casualties.

## Current limitations

This is a first working social/political layer, not a complete human simulation. Household care for young children is abstracted and does not yet consume a measured food allocation. Partnerships are currently matched from age, sex, kinship and personality compatibility rather than a persistent romance/consent/relationship model. Territory radius and diplomatic status are simulated; the flat world map draws simple dashed territory rings and realm labels. Detailed polygon borders, laws, councils, taxation, individual military units, weapon inventories, training, supply lines, tactical combat, conquest of settlements and rebellion are not yet implemented. Births and society state are currently in memory and are not saved across reloads.

## Validation

`npm test` includes deterministic family, birth and kingdom tests. `npm run build` type-checks the integrated game and builds the browser bundle.
