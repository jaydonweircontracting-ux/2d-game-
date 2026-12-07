# Adventure source library

This is the unmodified `src/game` source tree from
`jaydonweircontracting-ux/Adventure-game-` (main), vendored for selective reuse.

It is a source library, not a second deployed application. Do not copy the
Adventure app shell, package.json, node_modules, build output, backups or
the full asset collection into The Long Run.

Useful source areas include:
- NPC cognition and life: ai.ts, gameplayAgent.ts, rpgBrain.ts,
  npcKnowledge.ts, npcMood.ts, npcMorality.ts, npcArchetypes.ts,
  npcNavigation.ts, npcGear.ts, conversationMemory.ts, dialogue.ts,
  traits.ts, behaviors.ts, tasks.ts and villageLife.ts.
- World and ecology: worldCore.ts, worldSimulation.ts, worldMap.ts,
  worldHistory.ts, worldLore.ts, worldEvents.ts, worldgen/,
  landscape.ts, elevation.ts, terrainNoise.ts, ecosystem.ts,
  foodWeb.ts, geology.ts, migration.ts, seasons.ts and resources.ts.
- Creatures: creatureBehavior.ts, creatureAbilities.ts,
  creatureCombat.ts, animalSprites.ts, bestiary.ts and taming.ts.
- Settlement/gameplay: civilization.ts, settlementEconomy.ts,
  settlements.ts, townProduction.ts, items.ts, combat.ts,
  skills.ts, quests.ts, persistence.ts and companions.ts.
- 2.5D and 3D reference implementations: iso/ and engine3d/.
- Renderer-independent engine foundations: engine/.

Preserve these original files as-is. Before runtime integration, map each
module's imports and data contracts against The Long Run, then adapt only
the boundary. Keep one authoritative world state, entity identity and clock.
Never run both projects' world simulations as competing authorities.
