# NPC minds, culture and history

This system builds on the existing People and Knowledge modules. It does not replace the physical needs or the real discovery mechanics.

## Individual minds

Every living person receives a daily emotional profile derived from their actual hunger, thirst, energy, warmth and health, plus their personality traits. The profile tracks contentment, curiosity, fear, stress, loneliness, hope, anger and sadness. Each person also has ranked wants: food, water, rest, warmth, safety, belonging, knowledge, recognition and comfort. The strongest want includes a reason, so inspection and later AI decision-making can use it.

Needs remain actionable in People: hunger, thirst, rest and warmth already drive eating, drinking, sleeping and seeking fire/shelter. The emotional/want layer is wired into the People action planner through the same daily mind model: each person's strongest want (with its reason) reaches decide() — fear flees live danger and seeks shelter, loneliness walks to the nearest person at the settlement, built-up stress rests, and curiosity explores new places instead of standing idle. Needs stay authoritative for survival; wants steer what the person does next within that. The driving want and its reason read on the person card.

## Discoveries

The history layer watches individual Knowledge records. A discovery only enters the shared discovery register when a person reaches the actual discovered level (3 or above); merely observing or attempting something does not announce a breakthrough. The initial discovery tree comes from the existing game: stone cutting, wooden tools, fire, cooking, farming, mining, smelting, bronze and iron smelting. It records who first discovered it, when, how many people know it, and the highest community stage reached.

## Oral tradition and rumours

Discovery breakthroughs and natural disasters become witnessed stories. Nearby people at the same settlement can pass them on over time. Sociability improves the chance of sharing; memory helps retain detail. Retellings are deliberately imperfect: accuracy can decline and wording becomes uncertain after repeated generations. A rumour records its originator, latest teller, generation, confidence and who has heard it. Rumours are cultural memory, not automatically verified world facts.

## Writing and books

Culture progresses from gestures to language, storytelling, writing and bookmaking as population, discoveries and shared stories accumulate. When writing emerges, the chronicle is preserved as written records. A person with the strongest memory becomes the first chronicler; books contain dated pages drawn from actual chronicle events, including discoveries and disasters. Later books are produced as more history accumulates.

This first pass stores books as structured in-world records. The in-game Library panel lets the player read each book's dated pages and inspect the discovery register, oral rumours and recent chronicle. Books index the discoveries known when they were written. An adult at the book's settlement can study a topic: unknown knowledge is observed first, then experimentation and practice must still succeed under the normal prerequisite rules. Reading cannot bypass the underlying discovery system. Records persist through world save/load: books, the discovery register, rumours, chronicle, friendships and daily minds ride in the society save payload and come back on restore; saves written before that field existed migrate cleanly to an empty layer. Physical paper, ink, physical library buildings, dedicated scribe jobs, copying, book trade, literacy education and loss/damage of physical volumes are follow-on simulation work.

## Runtime inspection

The browser probe API exposes:
- `window.__lr.socialHistory()` — culture stage, discovery register, rumours, books, minds and chronicle
- `window.__lr.personMind(id)` — one person's emotions, ranked wants and known discoveries
- `window.__lr.discoveryList()`, `rumours()`, `historyBooks()`
- `window.__lr.recordStory(title, detail, site?)` — record a witnessed event and let nearby people pass it on

The social layer updates once per game day, not every animation frame.


## Real-time human origins and readable decisions

At the default 1× speed, one real minute advances one in-game minute: a full in-game day takes 24 real hours. The 6× and 24× controls are optional accelerators. The clock stores its date, time, last timestamp and selected speed per world seed; on return, elapsed real time is applied to the world clock.

A new world begins with twelve teenage founders aged 13–17, divided into separate female and male groups at distinct resource-rich sites. They begin idle and must mature before adult courtship or parenthood is possible. Children remain dependent until age 13; teenagers can explore, learn, work and form friendships.

Friendships form from repeated proximity and shared time, with affection and trust increasing gradually. They are separate from adult courtship and family records.

Each daily mind record now includes a current thought, immediate next step, friend names and any unmet knowledge prerequisite. The Society panel displays a community development roadmap for stone knowledge, fire, tents, primitive tools, metalworking and permanent buildings, including why a stage is blocked and what the community must learn next. These are guidance and inspection records; the existing People decision engine and per-person Knowledge levels remain authoritative.
