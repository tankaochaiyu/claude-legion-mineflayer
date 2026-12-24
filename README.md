# Claude Legion V2

Ten autonomous Mineflayer survival bots for a Minecraft server.

## Requirements

Node.js 18 or newer and dependencies installed with npm install. The server
must accept the ten offline-mode bot usernames, with accounts already registered.

## Start

    cd ~/claudemcbot
    npm start

By default the bots connect to 127.0.0.1:25565 using protocol version 26.1.
Use environment variables to change the server, protocol, or bot count:

    MC_HOST=127.0.0.1 MC_PORT=25565 MC_VERSION=26.1 BOTS=1 npm start

Each connection sends /login using the default password 114514. Set MC_PASSWORD
to override it; all accounts use the same password. Login prompts can trigger
another attempt.

    MC_PASSWORD='your-password' npm start

Bots gather wood, make a wooden pickaxe to obtain stone, then make a stone
pickaxe. They collect iron and diamond ore with the required pickaxe, smelt
iron in their own furnace, and craft iron/diamond tools, swords and armor.
They equip available armor automatically, explore and can dig staircases
underground. There is no spawn-centered roaming limit.

Pathfinder digging is disabled; all bot mining checks for an appropriate
harvesting tool. The world, loaded chunks, server borders, plugins, hazardous
terrain and available resources affect where bots can reach and their progress.

## License

MIT

## Recovery and storage

Movement attempts stop and release controls when progress stalls. The bot then
tries nearby supported spaces, preferring dry ground, and changes direction if
it cannot recover. Some terrain or server restrictions may still prevent escape.

When inventory space is low or surplus accumulates, bots look for an unobstructed chest with room for their items; otherwise they craft and place a new one with air
above it. They keep tools, armor, food, logs, crafting supplies and progression
materials, and store surplus common blocks and other items. Bots coordinate
chest use within the same process. Chests containing items are reused when they have free slots or compatible
partial stacks; new chests are made if nearby chests cannot hold the surplus. Storage locations
are not tracked after a restart, and items are not automatically retrieved.

Bots do not dig poplar_log or cherry_log. Resource scans cache negative results
briefly; PATH_TICK_MS controls each pathfinding search slice (1–15 ms, default 8).
