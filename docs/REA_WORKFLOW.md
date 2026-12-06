# REA (Reverse Engineer Anything) workflow for The Long Run

Repository: https://github.com/jaydonweircontracting-ux/2d-game-
REA upstream: https://github.com/morluto/rea
Official setup: https://rea.tools/get-started/

## Purpose
Use REA as a local research instrument to inspect reference games and recover observable mechanics with evidence. REA is not a source-code importer and does not grant permission to copy proprietary code, art, assets, names or content. Reimplement researched behaviour in this project's own architecture.

## Setup (developer workstation)
1. Review the official REA setup guide and supported-agent list.
2. Install Node.js if required by the official guide.
3. From a trusted folder outside the target game/project, run npx rea-agents setup.
4. Select the coding agent and approve the setup plan. Restart the agent.
5. Verify the MCP connection and run one small test investigation.
6. Record the REA version, host tools, target build/version and evidence paths.

Do not run unknown installers or game executables automatically. Inspect archives and scan provenance first. Use legally obtained reference builds. Never upload private binaries or user data to third-party services without permission.

## Songs of Syx investigation targets
- Citizen needs, satisfaction, health, age and life stages.
- Households, housing capacity, families and population growth.
- Work assignment, labour priorities, skills, training and productivity.
- Farms, food types, storage, hauling, markets and consumption.
- Production recipes, input/output chains, workshops and bottlenecks.
- Services, education, healthcare, law, culture and entertainment.
- Taxes, treasury, trade routes, diplomacy and migration.
- Settlement planning, roads, logistics and building maintenance.
- Military recruitment, equipment, formations, supply and morale.
- Research, historical records and technology progression.

For each target capture observations, hypotheses, evidence (screenshots, symbols or runtime traces), confidence, unknowns and a reproducible test. Separate observed facts from assumptions.

## Other reference games
Use the same process for legally supplied reference archives. Record exact filenames, versions and hashes. Prioritise world generation, geology, erosion, rivers, climate, biomes, seasons, plant ecology, wildlife, simulation clocks, save/load and overlays.

## Required research record
Each investigation records reference/version/platform/date, question, method and tool versions, evidence locations, findings with confidence, unknowns, implementation plan using this game's own types, and verification tests. Never claim internal implementation details from screenshots alone.

## Implementation boundary
The Long Run remains its own standalone 2D world simulation. Preserve seeded terrain, tectonic plates, disasters, ecology, time, existing People/Knowledge/Farm/Industry systems and probes. Extend those foundations; do not import another game's code.
