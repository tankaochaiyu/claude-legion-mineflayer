# Claude Legion V5

[![License](https://img.shields.io/github/license/tankaochaiyu/claude-legion-mineflayer?style=flat-square)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/tankaochaiyu/claude-legion-mineflayer?style=flat-square)](https://github.com/tankaochaiyu/claude-legion-mineflayer/commits/main)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Mineflayer](https://img.shields.io/badge/Mineflayer-4.39-5C4EE5?style=flat-square)](https://github.com/PrismarineJS/mineflayer)
[![Protocol](https://img.shields.io/badge/Protocol-26.1-62B47A?style=flat-square)](#server-setup)

<p>
  <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@2.16.0/icons/windows8/windows8-original.svg" width="36" alt="Windows 10">
  &nbsp;
  <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@2.16.0/icons/debian/debian-original.svg" width="36" alt="Debian 13">
  &nbsp;
  <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@2.16.0/icons/ubuntu/ubuntu-original.svg" width="36" alt="Ubuntu 24.04">
  &nbsp;
  <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@2.16.0/icons/apple/apple-original.svg" width="36" alt="macOS">
</p>

Ten autonomous Mineflayer survival bots for a Minecraft Java server: Claude, Opus, Sonnet, Haiku, Atlas, Nova, Titan, Vega, Orion and Aegis. They attack players only when ordered by the configured owner.

## Contents

- [Features](#features)
- [What you need](#what-you-need)
- [Server setup](#server-setup)
- [Debian 13 and Ubuntu 24.04](#debian-13-and-ubuntu-2404)
- [Windows 10](#windows-10)
- [macOS on Apple Silicon (M4)](#macos-on-apple-silicon-m4)
- [Configuration](#configuration)
- [Updating](#updating)
- [Troubleshooting](#troubleshooting)
- [Security and limitations](#security-and-limitations)
- [License](#license)

## Features

| Area | Behavior |
|---|---|
| Combat | Fights hostile mobs, retreats when hurt, helps nearby squad members |
| Gathering | Chops trees, replants saplings, mines stone, coal, iron, diamond and lapis |
| Crafting | Wooden to diamond tools, weapons and armor; smelts iron |
| Food | Eats automatically, hunts cows, harvests bot-grown wheat |
| Storage | Stores surplus in chests and remembers a shared base |
| Extras | Grows sugar cane, builds bookshelves, enchants gear when resources allow |
| Recovery | Detects stalled movement, tries new routes, reconnects when an action hangs |

## Player commands

Only `rainyxin` can issue commands in normal public chat:

- `claude kill <player>`: all connected bots prioritize the named player and share sightings.
- `claude stop`: cancel the current attack order.

The bots resume normal tasks when the target dies or the order is cancelled. They cannot see players outside loaded entities or across dimensions; they explore and use recent sightings while searching. The server must enforce ownership of the `rainyxin` account for the name-based authorization to be reliable.

## What you need

Only two things: **Node.js 22 or newer** (this guide installs 24 LTS) and the project files.

No compiler, Visual Studio, Xcode, Python or Docker is required. All dependencies are JavaScript.

- Disk: under 1 GB in total. Most of it is Minecraft data inside `node_modules`.
- Memory: as a rough guide, keep 2 to 4 GB free for ten bots.
- Network: access to nodejs.org, registry.npmjs.org and github.com during installation.
- Git is optional. You can download the project as an archive.

## Server setup

Do this once, on the Minecraft server, before starting any bot.

1. In `server.properties`, set `online-mode=false`. The bots use offline accounts.
2. If the server is newer than 26.1, install matching versions of ViaVersion and ViaBackwards.
3. With AuthMe installed, register each account from the server console:

```text
authme register Claude YOUR_PASSWORD
authme register Opus YOUR_PASSWORD
authme register Sonnet YOUR_PASSWORD
authme register Haiku YOUR_PASSWORD
authme register Atlas YOUR_PASSWORD
authme register Nova YOUR_PASSWORD
authme register Titan YOUR_PASSWORD
authme register Vega YOUR_PASSWORD
authme register Orion YOUR_PASSWORD
authme register Aegis YOUR_PASSWORD
```

4. Restart the server after changing `server.properties` or adding plugins.

If the bots run on a different machine, set `MC_HOST` to the server address.

## Debian 13 and Ubuntu 24.04

The Node.js packages in these releases are older than version 22, so install the official binary. First check what you already have with `node -v`. If it prints v22 or newer, skip step 2.

### 1. Basic tools

```bash
sudo apt update
sudo apt install -y --no-install-recommends ca-certificates curl git
```

If you are logged in as root, leave out `sudo` in all commands.

### 2. Node.js 24 LTS

```bash
NODE_VERSION=24.24.0
ARCH=$(dpkg --print-architecture | sed 's/amd64/x64/')
FILE="node-v${NODE_VERSION}-linux-${ARCH}.tar.gz"

cd /tmp
curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${FILE}"
curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"
grep " ${FILE}\$" SHASUMS256.txt | sha256sum -c - && {
  sudo mkdir -p /opt/node
  sudo tar -xzf "$FILE" -C /opt/node --strip-components=1 --no-same-owner
  sudo ln -sf /opt/node/bin/node /opt/node/bin/npm /opt/node/bin/npx /usr/local/bin/
}
hash -r
node -v
npm -v
```

### 3. Download and install

```bash
cd ~
git clone https://github.com/tankaochaiyu/claude-legion-mineflayer.git
cd claude-legion-mineflayer
npm ci --omit=dev
```

### 4. Test one bot, then start all

```bash
BOTS=1 MC_PASSWORD='YOUR_PASSWORD' npm start
```

Wait for `joined` and `sent login command`, and watch it for a minute. Stop with Ctrl+C.

```bash
MC_PASSWORD='YOUR_PASSWORD' npm start
```

### 5. Run as a service (optional)

Run this inside the project directory.

```bash
sudo install -m 600 /dev/null /etc/claude-legion.env
echo 'MC_PASSWORD=YOUR_PASSWORD' | sudo tee /etc/claude-legion.env > /dev/null

sudo tee /etc/systemd/system/claude-legion.service > /dev/null <<EOF
[Unit]
Description=Claude Legion bots
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$PWD
EnvironmentFile=/etc/claude-legion.env
ExecStart=$(command -v node) bots.js
Restart=on-failure
RestartSec=15

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now claude-legion
journalctl -u claude-legion -f
```

Stop it with `sudo systemctl stop claude-legion`.

## Windows 10

This uses the portable Node.js zip, so no installer or administrator rights are needed. Open **Windows PowerShell** from the Start menu. These commands are for 64-bit Intel or AMD PCs.

### 1. Node.js 24 LTS

```powershell
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$v = '24.24.0'
$root = "$env:LOCALAPPDATA\node-portable"
Invoke-WebRequest "https://nodejs.org/dist/v$v/node-v$v-win-x64.zip" -OutFile "$env:TEMP\node.zip"
Expand-Archive "$env:TEMP\node.zip" -DestinationPath $root -Force
$bin = "$root\node-v$v-win-x64"
$env:Path = "$bin;$env:Path"
[Environment]::SetEnvironmentVariable('Path', "$bin;" + [Environment]::GetEnvironmentVariable('Path','User'), 'User')
node -v
npm.cmd -v
```

Type `npm.cmd` instead of `npm`, because PowerShell may block the `npm` script by default.

### 2. Download and install

```powershell
cd $HOME
Invoke-WebRequest "https://github.com/tankaochaiyu/claude-legion-mineflayer/archive/refs/heads/main.zip" -OutFile legion.zip
Expand-Archive legion.zip -DestinationPath . -Force
cd claude-legion-mineflayer-main
npm.cmd ci --omit=dev
```

### 3. Run

```powershell
$env:MC_HOST = '127.0.0.1'
$env:MC_PASSWORD = 'YOUR_PASSWORD'
$env:BOTS = '1'
npm.cmd start
```

Stop with Ctrl+C. For all ten bots, set `$env:BOTS = '10'` and start again.

### 4. Run in the background (optional)

```powershell
$p = Start-Process node -ArgumentList 'bots.js' -WindowStyle Hidden -PassThru -RedirectStandardOutput legion.log -RedirectStandardError legion-error.log
$p.Id | Set-Content legion.pid
Get-Content legion.log -Wait
```

Stop it with `Stop-Process -Id (Get-Content legion.pid)`.

## macOS on Apple Silicon (M4)

`curl` and `tar` come with macOS. This installs into your home folder and does not need Homebrew or the Xcode command line tools. Open **Terminal**.

### 1. Node.js 24 LTS

```bash
NODE_VERSION=24.24.0
FILE="node-v${NODE_VERSION}-darwin-arm64.tar.gz"

cd /tmp
curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${FILE}"
curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"
grep " ${FILE}\$" SHASUMS256.txt | shasum -a 256 -c - && {
  mkdir -p "$HOME/.local/node"
  tar -xzf "$FILE" -C "$HOME/.local/node" --strip-components=1
  echo 'export PATH="$HOME/.local/node/bin:$PATH"' >> "$HOME/.zprofile"
  export PATH="$HOME/.local/node/bin:$PATH"
}
node -v
npm -v
```

### 2. Download and install

```bash
cd ~
curl -fsSL https://github.com/tankaochaiyu/claude-legion-mineflayer/archive/refs/heads/main.tar.gz | tar -xz
cd claude-legion-mineflayer-main
npm ci --omit=dev
```

### 3. Run

```bash
BOTS=1 MC_PASSWORD='YOUR_PASSWORD' npm start
```

To run all ten and stop the Mac from idle sleeping while they work:

```bash
MC_PASSWORD='YOUR_PASSWORD' caffeinate -i node bots.js
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `MC_HOST` | `127.0.0.1` | Server address |
| `MC_PORT` | `25565` | Server port |
| `MC_VERSION` | `26.1` | Protocol version the bots use |
| `MC_PASSWORD` | set in `bots.js` | Shared login password |
| `BOTS` | `10` | Number of bots, 1 to 10 |
| `PATH_TICK_MS` | `8` | Pathfinding time slice, 1 to 15 |
| `MC_UNSTUCK_CMD` | empty | Server command used as a last resort, such as `/spawn` |

## Updating

Stop the bots first.

With Git:

```bash
cd ~/claude-legion-mineflayer
git pull
npm ci --omit=dev
```

With an archive, download it again and extract it over the same folder, then run `npm ci --omit=dev`. Your `.legion-base.json` and `.legion-farms.json` files stay in place.

## Troubleshooting

| Problem qwq | What to check |
|---|---|
| `ECONNREFUSED` | The server is not running, or `MC_HOST` / `MC_PORT` is wrong |
| Kicked for an invalid session | Set `online-mode=false` and restart the server |
| Unsupported version | Check ViaVersion, ViaBackwards and `MC_VERSION` |
| Bots join but do not move | Check that each account is registered and the password matches |
| `Cannot find module` | Run `npm ci --omit=dev` inside the project folder |
| `EBADENGINE` warning | Run `node -v`; it must be 22 or newer |
| High CPU or memory use | Lower `BOTS`, for example to `4` |

## Security and limitations

- Offline mode lets anyone join under any name. Keep AuthMe enabled, or limit access with a firewall or whitelist.
- Do not rely on the default password in `bots.js`. Set `MC_PASSWORD` to your own.
- Keep `.legion-base.json` and `.legion-farms.json` in `.gitignore`. They contain world coordinates.
- Bots cannot reliably tell player builds, crops or animals from natural ones. Do not run them near things you want to keep.
- During emergency recovery, bots may mine selected natural stone by hand.

## License

[MIT](LICENSE)
