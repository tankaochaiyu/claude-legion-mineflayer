# Claude Legion V5

Ten autonomous Mineflayer survival bots for a Minecraft server.

## Requirements

- Node.js 18 or newer
- Project dependencies installed with npm install
- A Minecraft server that accepts the configured offline-mode usernames
- Registered server accounts for Claude, Opus, Sonnet, Haiku, Atlas, Nova, Titan, Vega, Orion, and Aegis

## Start

    cd ~/claudemcbot
    npm start

By default, all ten bots connect to 127.0.0.1:25565 using Minecraft protocol
version 26.1. Configure the connection or bot count with environment variables:

    MC_HOST=127.0.0.1 MC_PORT=25565 MC_VERSION=26.1 BOTS=1 npm start

Each bot sends /login with the default password 114514. Override the shared
password with MC_PASSWORD:

    MC_PASSWORD='your-password' npm start

## Autonomous behavior

Bots gather wood and craft a wooden pickaxe before collecting stone for a stone
pickaxe. They can mine iron and diamond ore with suitable pickaxes, smelt iron,
and craft upgraded tools, weapons, and armor. Available armor is equipped
automatically. Bots explore the world, gather resources, fight hostile mobs,
and can mine stairways underground.

Bots never mine poplar_log or cherry_log. Pathfinder movement only breaks
blocks that the bot can harvest with its current tools. During emergency
recovery, bots may hand-mine selected stone blocks to clear a nearby route.
They will not use this exception for normal mining.

When inventory space is low, bots store surplus items in nearby chests with
available capacity. They can use partially filled chests and coordinate chest
access with other bots in the same process. If nearby chests cannot hold the
items, a bot can craft and place another chest with clear space above it.

Movement recovery detects stalled navigation, releases controls, tries nearby
routes, and can clear a short vertical escape path. Server borders, loaded
chunks, terrain, and server rules still limit where a bot can travel.

## Configuration

| Variable | Default | Purpose |
|---|---:|---|
| MC_HOST | 127.0.0.1 | Minecraft server address |
| MC_PORT | 25565 | Minecraft server port |
| MC_VERSION | 26.1 | Minecraft protocol version |
| BOTS | 10 | Number of bots to start, up to 10 |
| MC_PASSWORD | 114514 | Shared server login password |
| PATH_TICK_MS | 8 | Pathfinding work per search slice, from 1 to 15 |
| MC_UNSTUCK_CMD | empty | Optional server command used during recovery |

## License

MIT

## Supplies and enchanting

Bots can harvest recorded bot-grown mature wheat, replant with available seeds,
and craft bread. They hunt nearby cows when leather or food is scarce. They try
to craft replacement equipment when an item is 80 percent worn, subject to
available materials and crafting cooldowns.

Sugar cane is harvested above its bottom block and replanted beside water.
Bot-planted cane roots are recorded in the ignored file .legion-farms.json.
Unmarked cane is left alone near obvious buildings and dense rows; Minecraft
does not expose crop ownership, so this heuristic cannot identify every farm.
Paper crafting requires at least 16 cane plants nearby and at least 11 cane
in inventory, leaving at least 8 after crafting. Bots can craft books when
leather is available, collect lapis, look for accessible obsidian with a
diamond pickaxe, make an enchanting table and bookshelves, and enchant
eligible inventory items when enough experience and lapis are available.

The first chest placed by a bot becomes a shared base, saved in the local
ignored file .legion-base.json. Bots within 128 blocks may periodically try to
return to it and can deposit surplus or withdraw limited supplies from nearby
chests. The saved location is local to this server and can be removed to choose
a new base. Bots still need to find materials and reachable paths; base travel,
food production, and enchanting depend on available resources and conditions.

## Recovery and chest access

Bots coordinate container access within the process. If a container is gone,
unreachable, or fails to open, they skip it and can later use another one.
A window operation that cannot safely be cancelled may reset the affected
connection; retries are delayed to avoid repeated failures. Bot-owned base and
farm records stay on the server and are ignored by Git.

Emergency recovery may hand-mine selected natural stone blocks when no usable
pickaxe is available. Normal mining still requires a suitable tool. Players'
structures and crops cannot be identified perfectly from block data.
