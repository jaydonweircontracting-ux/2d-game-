# Living wildlife in The Long Run

The wildlife simulation is an original day-stepped system integrated with the seeded world. It is not copied from WorldBox.

## Current playable slice

- Persistent individual animals: rabbits, deer, boars, foxes, wolves, bears, birds, fish and insects.
- Each animal tracks age, sex, hunger, thirst, health, energy, location and current behaviour.
- Species have habitat requirements, maturity, lifespan, movement speed, size, colour and diet.
- Herbivores forage from living plant cover; predators seek species-specific prey; prey flee nearby threats.
- Animals seek water, rest when exhausted, suffer from starvation/dehydration and environmental extremes, and can reproduce when healthy adults meet.
- Population statistics track species, births, deaths, predation and starvation.
- The God tools panel can place a selected creature onto valid terrain/water. A healing hook restores a selected animal's health and basic needs.
- The world renderer draws visible wildlife in the ground view. The planet overview stays clean.
- Wildlife advances with the same game-day clock and is deterministic for a fixed seed and day sequence.

## Simulation boundaries

This is the first functioning ecosystem pass, not yet a full biological model. Food consumption currently uses plant availability as a forage signal rather than removing plant biomass; insects are present as a prey category but do not yet have a full insect lifecycle; fish use water habitat but do not yet have aquatic plants/plankton or fishing interactions. Migration is local movement, not long-distance seasonal routes. Packs/herds, nests, eggs, disease, carcass decay/scavenging, animal domestication, livestock jobs and save/load persistence are follow-on systems.

## Validation

`npm test` runs the seeded world-generation suite and the wildlife regression suite. `npm run build` type-checks the game and builds the browser bundle.
