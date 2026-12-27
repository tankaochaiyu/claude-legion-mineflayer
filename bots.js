'use strict'
// Claude Legion V5: 10 autonomous Mineflayer survival bots with owner-controlled PvP.

const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const fs = require('fs')
const path = require('path')
const { isDeepStrictEqual } = require('util')

const CONFIG = {
  host: process.env.MC_HOST || '127.0.0.1',
  port: Number(process.env.MC_PORT || 25565),
  version: process.env.MC_VERSION || '26.1',
  names: ['Claude', 'Opus', 'Sonnet', 'Haiku', 'Atlas', 'Nova', 'Titan', 'Vega', 'Orion', 'Aegis'],
  count: Number(process.env.BOTS || 10),
  joinGapMs: 6000, // Paper throttles fast reconnects from one IP
  viewDistance: 8,
  fightRange: 32,
  loginPassword: process.env.MC_PASSWORD || '114514',
  exploreDistance: 40,
  pathTickMs: Math.min(15, Math.max(1, Number(process.env.PATH_TICK_MS) || 8)),
  stuckMs: 10000, // no progress toward a navigation goal
  idleStuckMs: 60000, // no movement and no useful action at all
  stepTimeoutMs: 150000, // hard limit for one decision
  unstuckCommand: process.env.MC_UNSTUCK_CMD || '', // optional last resort, e.g. /spawn
  cell: 6
}

const HOSTILES = new Set([
  'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'parched',
  'wither_skeleton', 'creeper', 'spider', 'cave_spider', 'silverfish', 'endermite', 'witch',
  'slime', 'magma_cube', 'blaze', 'ghast', 'phantom', 'hoglin', 'zoglin', 'piglin_brute',
  'pillager', 'vindicator', 'evoker', 'ravager', 'vex', 'guardian', 'shulker', 'breeze',
  'zombie_nautilus', 'camel_husk'
])
// Neutral or boss mobs that must never be attacked.
const NEVER_ATTACK = new Set([
  'enderman', 'zombified_piglin', 'piglin', 'wither', 'ender_dragon', 'elder_guardian',
  'warden', 'player', 'iron_golem', 'villager', 'wolf'
])
function isHostile (e) {
  return !!e && !!e.name && e.type !== 'player' && !NEVER_ATTACK.has(e.name) &&
    (HOSTILES.has(e.name) || e.type === 'hostile')
}

const WEAPONS = [
  'netherite_axe', 'diamond_axe', 'iron_axe', 'netherite_sword', 'diamond_sword', 'stone_axe',
  'copper_axe', 'iron_sword', 'stone_sword', 'copper_sword', 'wooden_axe', 'golden_axe',
  'wooden_sword', 'golden_sword'
]
const tools = (kind, tiers) => tiers.map(t => `${t}_${kind}`)
const GOOD = ['netherite', 'diamond', 'iron', 'copper', 'stone']
const ALL = [...GOOD, 'golden', 'wooden']

const FOODS_GOOD = [
  'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_salmon', 'cooked_chicken',
  'cooked_rabbit', 'cooked_cod', 'bread', 'baked_potato', 'golden_carrot', 'pumpkin_pie',
  'mushroom_stew', 'rabbit_stew', 'beetroot_soup', 'apple', 'carrot', 'melon_slice',
  'sweet_berries', 'glow_berries', 'cookie', 'dried_kelp', 'beetroot'
]
const FOODS_RAW = ['beef', 'porkchop', 'mutton', 'rabbit', 'cod', 'salmon', 'chicken', 'potato']
const FOODS = [...FOODS_GOOD, ...FOODS_RAW, 'rotten_flesh', 'golden_apple']

const ARMOR = { head: '_helmet', torso: '_chestplate', legs: '_leggings', feet: '_boots' }
const ARMOR_TIERS = ['netherite', 'diamond', 'iron', 'chainmail', 'copper', 'golden', 'leather']
const STONE_MATS = new Set(['cobblestone', 'cobbled_deepslate', 'blackstone'])
// Dark oak and pale oak need a 2x2 to grow, so they are not planted.
const SAPLINGS = new Set(['oak_sapling', 'spruce_sapling', 'birch_sapling', 'jungle_sapling', 'acacia_sapling', 'cherry_sapling', 'mangrove_propagule'])
const SOIL = new Set(['grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'podzol', 'moss_block', 'mud'])
const REPLACEABLE = new Set(['air', 'short_grass', 'tall_grass', 'fern', 'dead_bush'])
const FORBIDDEN_LOGS = new Set(['poplar_log', 'cherry_log'])
const PROTECTED = /enchanting_table|bookshelf|farmland|wheat|carrots|potatoes|beetroots|melon|pumpkin|sugar_cane|chest|barrel|shulker_box|furnace|smoker|crafting_table|_bed$|door|glass|planks|stairs|slab|fence|wall|torch|sign|lantern|hopper|anvil|wool|sapling|propagule/
const BAD_FLOOR = /lava|water|fire|cactus|magma|campfire|powder_snow|cobweb|sweet_berry|bubble_column/
const RING = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]

const BASE_FILE = path.join(__dirname, '.legion-base.json')
const FARM_FILE = path.join(__dirname, '.legion-farms.json')
const recentEquipmentCrafts = new Map()
const recentWindowFailures = new Map()
const controllers = new Set()
const squad = { target: null, alert: null, claims: new Map(), chestLocks: new Map(), stations: new Map(), containerCooldown: new Map(), farms: new Set(), base: null }
try {
  const saved = JSON.parse(fs.readFileSync(FARM_FILE, 'utf8'))
  if (Array.isArray(saved)) for (const key of saved.slice(-10000)) if (typeof key === 'string') squad.farms.add(key)
} catch {}
function farmKey (bot, p) { return bot.game.dimension + ':' + posKey(p) }
function rememberFarm (bot, p) {
  squad.farms.add(farmKey(bot, p))
  while (squad.farms.size > 10000) squad.farms.delete(squad.farms.values().next().value)
  try { fs.writeFileSync(FARM_FILE, JSON.stringify([...squad.farms]), { mode: 0o600 }) } catch (err) { log('farm', 'cannot save farm: ' + err.message) }
}

try {
  const base = JSON.parse(fs.readFileSync(BASE_FILE, 'utf8'))
  if (typeof base.dimension === 'string' && [base.x, base.y, base.z].every(Number.isFinite)) squad.base = base
} catch {}
function rememberBase (bot, p) {
  if (squad.base || !bot.game.dimension) return
  squad.base = { dimension: bot.game.dimension, x: p.x, y: p.y, z: p.z }
  try { fs.writeFileSync(BASE_FILE, JSON.stringify(squad.base) + '\n', { mode: 0o600 }) } catch (err) { console.error('Cannot save base:', err.message) }
}


// ---------- helpers ----------
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const log = (name, msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] [${name}] ${msg}`)
const rnd = (a, b) => a + Math.random() * (b - a)
const isLog = n => n.endsWith('_log') || n === 'crimson_stem' || n === 'warped_stem'
const isHarvestableLog = n => isLog(n) && !FORBIDDEN_LOGS.has(n)
const isPlank = n => n.endsWith('_planks')
const plankOf = n => n.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks')
const posKey = p => `${p.x},${p.y},${p.z}`
const skip = (ctx, key, ms) => {
  if (ctx.skipped.size > 2000) for (const [k, until] of ctx.skipped) {
    if (until <= Date.now() || ctx.skipped.size > 2000) ctx.skipped.delete(k)
  }
  ctx.skipped.set(key, Date.now() + ms)
}
const skipped = (ctx, key) => (ctx.skipped.get(key) || 0) > Date.now()
const count = (bot, test) => bot.inventory.items().filter(i => test(i.name)).reduce((n, i) => n + i.count, 0)
const tick = ctx => { ctx.actions++ } // marks real progress for the watchdog

function findItem (bot, names) {
  const items = bot.inventory.items().slice().sort((a, b) => Number(wornOut(a)) - Number(wornOut(b)))
  for (const name of names) {
    const item = items.find(i => i.name === name)
    if (item) return item
  }
  return null
}

const blockIdCache = new WeakMap()
function blockIds (bot, test, key = test) {
  let cache = blockIdCache.get(bot.registry)
  if (!cache) { cache = new Map(); blockIdCache.set(bot.registry, cache) }
  if (!cache.has(key)) cache.set(key, bot.registry.blocksArray.filter(b => test(b.name)).map(b => b.id))
  return cache.get(key)
}

// Avoid rescanning the same loaded area every decision when a resource is absent.
function resourceScan (ctx, key, search) {
  const p = ctx.bot.entity.position
  const old = ctx.emptyScans.get(key)
  if (old && Date.now() < old.until && p.distanceTo(old.pos) < 8) return null
  const result = search()
  if (result) ctx.emptyScans.delete(key)
  else ctx.emptyScans.set(key, { pos: p.clone(), until: Date.now() + 5000 })
  return result
}

function visibleEntity (bot, e) {
  if (!bot.entity || !e || !e.position) return false
  const start = bot.entity.position.offset(0, bot.entity.eyeHeight || 1.62, 0)
  const end = e.position.offset(0, (e.height || 1) * 0.6, 0)
  const delta = end.minus(start), distance = delta.norm()
  if (distance < 0.01) return true
  try {
    const hit = bot.world.raycast(start, delta.scaled(1 / distance), distance)
    return !hit || !hit.intersect || start.distanceTo(hit.intersect) >= distance - 0.2
  } catch { return false }
}
function nearestThreat (ctx, range = CONFIG.fightRange) {
  const { bot } = ctx
  if (!bot.entity) return null
  const me = bot.entity.position
  return bot.nearestEntity(e => isHostile(e) && !skipped(ctx, e.id) &&
    Math.abs(e.position.y - me.y) < 12 && e.position.distanceTo(me) < range && visibleEntity(bot, e))
}

// ---------- terrain awareness ----------
function isStandable (bot, p) {
  const floor = bot.blockAt(p.offset(0, -1, 0))
  const feet = bot.blockAt(p)
  const head = bot.blockAt(p.offset(0, 1, 0))
  if (!floor || !feet || !head) return false
  if (floor.boundingBox !== 'block' || feet.boundingBox !== 'empty' || head.boundingBox !== 'empty') return false
  return !BAD_FLOOR.test(floor.name) && !BAD_FLOOR.test(feet.name) && !BAD_FLOOR.test(head.name)
}

// Find a standable position in the column of p, searching downward from p.y + up.
function settle (bot, p, up = 3, down = 5) {
  for (let dy = up; dy >= -down; dy--) {
    const q = p.offset(0, dy, 0)
    if (isStandable(bot, q)) return q
  }
  return null
}

function standableAround (bot, radius, samples) {
  const me = bot.entity.position.floored()
  const out = []
  for (let i = 0; i < samples * 3 && out.length < samples; i++) {
    const a = Math.random() * Math.PI * 2
    const r = 2 + Math.random() * Math.max(1, radius - 2)
    const s = settle(bot, new Vec3(Math.floor(me.x + Math.cos(a) * r), me.y, Math.floor(me.z + Math.sin(a) * r)))
    if (s) out.push(s)
  }
  return out.sort((a, b) => a.distanceTo(me) - b.distanceTo(me))
}

function underRoof (bot) {
  const p = bot.entity.position.floored()
  for (let dy = 2; dy <= 32; dy++) {
    const b = bot.blockAt(p.offset(0, dy, 0))
    if (b && b.boundingBox === 'block' && !b.name.endsWith('_leaves')) return true
  }
  return false
}

const cellKey = p => `${Math.floor(p.x / CONFIG.cell)},${Math.floor(p.y / CONFIG.cell)},${Math.floor(p.z / CONFIG.cell)}`
function markVisited (ctx) {
  const k = cellKey(ctx.bot.entity.position)
  ctx.visited.set(k, (ctx.visited.get(k) || 0) + 1)
  if (ctx.visited.size > 3000) ctx.visited.delete(ctx.visited.keys().next().value)
}

const turn = ctx => { ctx.heading = [-ctx.heading[1], ctx.heading[0]] }

// ---------- movement ----------
function stopMovement (ctx) {
  try { ctx.bot.pathfinder.setGoal(null) } catch {}
  try { ctx.bot.clearControlStates() } catch {}
}

// Pathfinder may only break blocks that the current inventory can harvest.
// This is what prevents mining stone by hand, even while pathing through caves.
function syncMovements (ctx) {
  const { bot, moves } = ctx
  if (!moves) return
  const sig = bot.inventory.items().filter(i => /_(pickaxe|axe|shovel|hoe|sword|shears)$/.test(i.name))
    .map(i => i.name).sort().join()
  if (sig === ctx.toolSig) return
  ctx.toolSig = sig
  const types = new Set(bot.inventory.items().map(i => i.type))
  const cant = new Set(ctx.protectedIds)
  for (const b of ctx.needTool) {
    if (!Object.keys(b.harvestTools).some(id => types.has(Number(id)))) cant.add(b.id)
  }
  moves.blocksCantBreak = cant
}

function noteStuck (ctx, recovery) {
  const p = ctx.bot.entity.position
  if (ctx.stuckAnchor && p.distanceTo(ctx.stuckAnchor) > 25) {
    ctx.stuckEvents = []
    ctx.recoveryLevel = 0
  }
  ctx.stuckAnchor = p.clone()
  ctx.stuckEvents = ctx.stuckEvents.filter(t => Date.now() - t < 300000)
  if (!ctx.stuckEvents.length) ctx.recoveryLevel = 0
  ctx.stuckEvents.push(Date.now())
  if (!recovery) {
    ctx.recoveryLevel = Math.min((ctx.recoveryLevel || 0) + 1, 6)
    ctx.needsRecovery = true
  }
}

// Progress means getting closer to the goal (or digging/placing toward it). Walking
// back and forth, bobbing in water or standing still for stuckMs aborts the attempt.
async function goTo (ctx, goal, { ms = 20000, interruptible = true, recovery = false, dig = true } = {}) {
  const { bot } = ctx
  if (!ctx.alive || !bot.entity || ctx.aborted) return false
  syncMovements(ctx)
  ctx.moves.canDig = dig
  let cancelled = false
  let stuck = false
  ctx.moveInterrupted = false
  const measure = () => {
    try { return typeof goal.heuristic === 'function' ? goal.heuristic(bot.entity.position.floored()) : null } catch { return null }
  }
  let best = measure()
  let anchor = bot.entity.position.clone()
  let lastProgress = Date.now()
  let lastGoalProgress = lastProgress
  const cancel = () => { if (!cancelled) { cancelled = true; stopMovement(ctx) } }
  const timer = setTimeout(cancel, ms)
  const watch = setInterval(() => {
    if (!ctx.alive || !ctx.running || ctx.aborted || (interruptible && nearestThreat(ctx, 16))) { ctx.moveInterrupted = true; return cancel() }
    const now = Date.now()
    const p = bot.entity.position
    const h = measure()
    // A detour may move away from the goal, but a back-and-forth loop
    // must not reset the clock just by crossing the same short distance.
    if (p.distanceTo(anchor) >= 6) { anchor = p.clone(); lastProgress = now }
    if (h !== null && best !== null && h < best - 0.6) {
      best = h
      anchor = p.clone()
      lastProgress = now
      lastGoalProgress = now
    }
    if (bot.targetDigBlock) { lastProgress = now; lastGoalProgress = now; anchor = p.clone() }
    if (now - lastProgress > Math.max(CONFIG.stuckMs, 20000) ||
        (h !== null && now - lastGoalProgress > 45000)) { stuck = true; cancel() }
  }, 400)
  try {
    await bot.pathfinder.goto(goal)
    // Pathfinder may resolve on an empty no-path update, not only on arrival.
    return !cancelled && !!bot.entity && goal.isEnd(bot.entity.position.floored())
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    clearInterval(watch)
    ctx.moves.canDig = true
    stopMovement(ctx)
    if (stuck) noteStuck(ctx, recovery)
  }
}

async function jiggle (ctx) {
  const { bot } = ctx
  const d = ['forward', 'back', 'left', 'right'][Math.floor(Math.random() * 4)]
  bot.setControlState('jump', true)
  bot.setControlState(d, true)
  await sleep(500)
  bot.clearControlStates()
}

async function hop (ctx, radius = 8) {
  for (const p of standableAround(ctx.bot, radius, 16).slice(0, 4)) {
    if (!ctx.alive || ctx.aborted) return false
    if (await goTo(ctx, new goals.GoalBlock(p.x, p.y, p.z), { ms: 6000, recovery: true, interruptible: false })) return true
  }
  return false
}

async function fleeFrom (ctx, from, dist, ms = 3000) {
  const { bot } = ctx
  const me = bot.entity.position
  const base = Math.atan2(me.z - from.position.z, me.x - from.position.x)
  for (const off of [0, 0.8, -0.8, 1.6, -1.6]) {
    const a = base + off
    const spot = settle(bot, new Vec3(Math.floor(me.x + Math.cos(a) * dist), Math.floor(me.y), Math.floor(me.z + Math.sin(a) * dist)))
    if (spot && await goTo(ctx, new goals.GoalBlock(spot.x, spot.y, spot.z), { ms, interruptible: false, recovery: true })) return true
    if (!ctx.alive || ctx.aborted || !bot.entities[from.id]) return false
  }
  return false
}

// One careful stair/tunnel step: clears at most one block per call, then walks in.
// dy < 0 descends, dy > 0 climbs, dy = 0 tunnels. Every block goes through digBlock.
async function stairStep (ctx, dx, dz, dy) {
  const { bot } = ctx
  const feet = bot.entity.position.floored()
  let stand, clear
  if (dy < 0) { stand = feet.offset(dx, -1, dz); clear = [feet.offset(dx, 1, dz), feet.offset(dx, 0, dz), stand] }
  else if (dy > 0) { stand = feet.offset(dx, 1, dz); clear = [feet.offset(0, 2, 0), stand, feet.offset(dx, 2, dz)] }
  else { stand = feet.offset(dx, 0, dz); clear = [feet.offset(dx, 1, dz), stand] }
  const support = bot.blockAt(stand.offset(0, -1, 0))
  if (!support || support.boundingBox !== 'block' || BAD_FLOOR.test(support.name) || PROTECTED.test(support.name)) return false
  for (const p of clear) {
    const b = bot.blockAt(p)
    if (!b || /lava|water/.test(b.name) || PROTECTED.test(b.name) || FORBIDDEN_LOGS.has(b.name)) return false
    if (b.boundingBox === 'block') {
      if (!safeRock(bot, p)) return false
      return digBlock(ctx, p)
    }
  }
  return goTo(ctx, new goals.GoalBlock(stand.x, stand.y, stand.z), { ms: 8000, dig: false, interruptible: false })
}

async function climbOut (ctx) {
  let moved = 0
  for (let i = 0; i < 16 && ctx.alive && !ctx.aborted && underRoof(ctx.bot); i++) {
    const [dx, dz] = ctx.heading
    if (await stairStep(ctx, dx, dz, 1)) moved++
    else turn(ctx)
  }
  return moved > 0
}

// Clear the ceiling one block at a time, then let pathfinder jump-place
// scaffolding. Never excavate protected blocks or unsafe ceilings.
async function towerEscape (ctx) {
  const { bot } = ctx
  const start = bot.entity.position.floored()
  let climbed = 0
  for (let i = 0; i < 6 && ctx.running && ctx.alive && !ctx.aborted; i++) {
    if (nearestThreat(ctx, 10) || bot.entity.isInWater || bot.entity.isInLava) break
    const feet = bot.entity.position.floored()
    const floor = bot.blockAt(feet.offset(0, -1, 0))
    const scaffold = bot.inventory.items().find(item => ctx.moves.scafoldingBlocks.includes(item.type))
    if (!scaffold || !floor || floor.boundingBox !== 'block' || BAD_FLOOR.test(floor.name)) break
    const ceilingPos = feet.offset(0, 2, 0)
    const ceiling = bot.blockAt(ceilingPos)
    if (!ceiling || /water|lava|sand|gravel|concrete_powder|anvil/.test(ceiling.name) ||
        PROTECTED.test(ceiling.name) || FORBIDDEN_LOGS.has(ceiling.name)) break
    if (ceiling.boundingBox === 'block') {
      if (!safeRock(bot, ceilingPos) || !await digBlock(ctx, ceilingPos)) break
    } else if (ceiling.boundingBox !== 'empty') break
    const goal = new goals.GoalBlock(feet.x, feet.y + 1, feet.z)
    if (!await goTo(ctx, goal, { ms: 10000, recovery: true, dig: false })) break
    if (bot.entity.position.y < feet.y + 0.8) break
    climbed++
    tick(ctx)
  }
  stopMovement(ctx)
  if (climbed) {
    log(ctx.name, 'vertical recovery climbed ' + climbed + ' blocks')
    ctx.lastProgress = Date.now()
    return true
  }
  log(ctx.name, 'vertical recovery unavailable; will retry another route')
  return false
}

// Last-resort local escape. Only the named stone variants may be broken
// without a harvesting pickaxe; ore and player-built/protected blocks remain protected.
const EMERGENCY_STONE = new Set(['stone', 'deepslate', 'andesite', 'diorite', 'granite', 'tuff'])
async function emergencyEscape (ctx) {
  const { bot } = ctx
  const origin = bot.entity.position.floored()
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]]
  const start = Math.floor(Math.random() * dirs.length)
  for (let k = 0; k < dirs.length && ctx.running && ctx.alive && !ctx.aborted; k++) {
    if (nearestThreat(ctx, 10) || bot.entity.isInLava) break
    const [dx, dz] = dirs[(start + k) % dirs.length]
    const feet = bot.entity.position.floored()
    if (feet.distanceTo(origin) > 2) return true
    const dest = feet.offset(dx, 0, dz)
    const support = bot.blockAt(dest.offset(0, -1, 0))
    if (!support || support.boundingBox !== 'block' || BAD_FLOOR.test(support.name)) continue
    let blocked = false
    for (const pos of [dest.offset(0, 1, 0), dest]) {
      if (!ctx.running || !ctx.alive || ctx.aborted || nearestThreat(ctx, 10)) { blocked = true; break }
      let block = bot.blockAt(pos)
      if (!block || BAD_FLOOR.test(block.name) || PROTECTED.test(block.name) || FORBIDDEN_LOGS.has(block.name)) { blocked = true; break }
      if (block.boundingBox === 'empty') continue
      if (block.boundingBox !== 'block' || !EMERGENCY_STONE.has(block.name) ||
          !safeRock(bot, pos) || !bot.canDigBlock(block)) { blocked = true; break }
      try {
        const tool = bot.pathfinder.bestHarvestTool(block)
        if (tool && tool.name.endsWith('_pickaxe') && block.canHarvest(tool.type)) {
          await bot.equip(tool, 'hand')
        } else if (bot.heldItem) {
          await bot.unequip('hand')
        }
        block = bot.blockAt(pos)
        if (!block || !EMERGENCY_STONE.has(block.name) || !safeRock(bot, pos) || !bot.canDigBlock(block)) { blocked = true; break }
        ctx.emergencyDigKey = posKey(pos)
        log(ctx.name, 'emergency clearing ' + block.name + ' at ' + ctx.emergencyDigKey)
        await bot.dig(block, true)
        tick(ctx)
      } catch (err) {
        log(ctx.name, 'emergency clearing failed: ' + err.message)
        blocked = true
      } finally {
        ctx.emergencyDigKey = null
      }
      if (blocked) break
    }
    if (!blocked && await goTo(ctx, new goals.GoalBlock(dest.x, dest.y, dest.z),
      { ms: 8000, recovery: true, dig: false })) {
      ctx.lastProgress = Date.now()
      return true
    }
  }
  stopMovement(ctx)
  return false
}

// Escalating recovery, driven by how often navigation failed in the last 5 minutes.
async function recover (ctx) {
  const { bot } = ctx
  ctx.needsRecovery = false
  const now = Date.now()
  ctx.stuckEvents = ctx.stuckEvents.filter(t => now - t < 300000)
  const level = ctx.recoveryLevel || 1
  stopMovement(ctx)
  if (level >= 2) log(ctx.name, `unsticking (level ${level})`)
  if (level <= 1) return jiggle(ctx)
  if (level === 2) {
    if (await hop(ctx, 8)) return
    return jiggle(ctx)
  }
  if (level <= 5) {
    if (underRoof(bot) && await climbOut(ctx)) return
    if (await hop(ctx, 14)) return
    return jiggle(ctx)
  }
  if (skipped(ctx, 'hard-recovery')) {
    turn(ctx)
    await sleep(3000)
    return
  }
  skip(ctx, 'hard-recovery', 90000)
  if (await emergencyEscape(ctx)) return
  if (await towerEscape(ctx)) return
  turn(ctx)
  if (CONFIG.unstuckCommand) {
    log(ctx.name, 'sending unstuck command')
    try { bot.chat(CONFIG.unstuckCommand) } catch {}
  }
  await sleep(3000)
}

// Drowning and lava: swim up, leave the liquid, then carry on.
async function hazards (ctx) {
  const { bot } = ctx
  const e = bot.entity
  if (e.isInLava || (e.isInWater && bot.oxygenLevel !== undefined && bot.oxygenLevel < 8)) {
    bot.setControlState('jump', true)
    await hop(ctx, 10)
    bot.setControlState('jump', false)
    return true
  }
  return false
}

// ---------- survival and combat ----------
function foodPick (bot) {
  const items = bot.inventory.items()
  const by = list => { for (const n of list) { const i = items.find(x => x.name === n); if (i) return i } return null }
  return by(FOODS_GOOD) || (bot.food <= 14 ? by(FOODS_RAW) : null) || (bot.food <= 6 ? by(['rotten_flesh']) : null)
}

async function eat (ctx) {
  const { bot } = ctx
  let food = bot.health <= 8 ? findItem(bot, ['golden_apple']) : null
  if (!food) {
    if (bot.food >= 20 || (bot.food >= 18 && bot.health >= 20)) return false
    food = foodPick(bot)
  }
  if (!food) return false
  await bot.equip(food, 'hand')
  await bot.consume()
  tick(ctx)
  return true
}

async function equipWeapon (bot) {
  const weapon = findItem(bot, WEAPONS)
  if (weapon && (!bot.heldItem || bot.heldItem.name !== weapon.name)) {
    try { await bot.equip(weapon, 'hand') } catch {}
  }
}

function cooldown (bot) {
  const name = bot.heldItem ? bot.heldItem.name : ''
  if (name.endsWith('_sword')) return 650
  if (name.endsWith('_axe')) return /^(wooden|stone|copper)_/.test(name) ? 1250 : 1100
  return 500
}

async function equipArmor (ctx) {
  const { bot } = ctx
  const rank = name => { const n = ARMOR_TIERS.indexOf(name.split('_')[0]); return n < 0 ? Infinity : n }
  for (const [slot, suffix] of Object.entries(ARMOR)) {
    const worn = bot.inventory.slots[bot.getEquipmentDestSlot(slot)]
    const best = findItem(bot, ARMOR_TIERS.map(t => t + suffix))
    if (best && !skipped(ctx, 'gear:' + best.name) && (!worn || rank(best.name) < rank(worn.name) || (rank(best.name) === rank(worn.name) && wornOut(worn) && !wornOut(best)))) {
      try { await bot.equip(best, slot); tick(ctx) } catch { skip(ctx, 'gear:' + best.name, 60000) }
      return true
    }
  }
  return false
}

// The pathfinder follow goal stays set for the whole fight, so the bot never thrashes
// between "approach" and "stop". Attacks are paced by weapon cooldown.
async function fight (ctx, target) {
  const { bot } = ctx
  squad.alert = { pos: target.position.clone(), time: Date.now(), dimension: bot.game.dimension }
  await equipWeapon(bot)
  const started = Date.now()
  let lastHit = Date.now()
  const onHurt = entity => { if (entity.id === target.id) lastHit = Date.now() }
  bot.on('entityHurt', onHurt)
  let nextAttack = 0
  let following = false
  const follow = new goals.GoalFollow(target, 2)

  try {
  while (ctx.alive && !ctx.aborted) {
    const t = bot.entities[target.id]
    if (!t) break
    const dist = bot.entity.position.distanceTo(t.position)
    if (dist > CONFIG.fightRange + 8) break
    if (bot.health <= 7 && (foodPick(bot) || findItem(bot, ['golden_apple'])) && !skipped(ctx, 'retreat')) {
      skip(ctx, 'retreat', 8000)
      await fleeFrom(ctx, t, 12, 3500)
      await eat(ctx)
      await equipWeapon(bot)
      following = false
      continue
    }
    // Unreachable (flying, behind lava...): ignore it for a while.
    if (Date.now() - lastHit > 15000 || Date.now() - started > 60000) {
      skip(ctx, target.id, 30000)
      break
    }
    if (!following) {
      ctx.moves.canDig = true
      bot.pathfinder.setGoal(follow, true)
      following = true
    }
    if (dist <= 3.3 && Date.now() >= nextAttack && visibleEntity(bot, t)) {
      await equipWeapon(bot)
      await bot.lookAt(t.position.offset(0, (t.height || 1) * 0.8, 0), true)
      bot.attack(t)
      tick(ctx)
      nextAttack = Date.now() + cooldown(bot)
      if (t.name === 'creeper') {
        await fleeFrom(ctx, t, 7, 2000)
        following = false
      }
    }
    await sleep(100)
  }
  } finally {
    bot.removeListener('entityHurt', onHurt)
    stopMovement(ctx)
  }
}

// The command is shared across reconnects; each bot contributes sightings when the
// target is within its loaded entity range. Never infer a death from an unload.
function stopCommandedTasks () {
  for (const ctx of controllers) {
    ctx.aborted = true
    try { stopMovement(ctx) } catch {}
    try { ctx.bot.stopDigging() } catch {}
  }
}
function clearPlayerTarget (reason) {
  if (!squad.target) return
  log('command', `${reason}: ${squad.target.name}`)
  squad.target = null
  stopCommandedTasks()
}
function setupCommands (ctx) {
  const { bot } = ctx
  bot.on('chat', (username, message) => {
    if (username !== 'rainyxin') return
    if (/^claude\s+stop\s*$/i.test(message)) {
      clearPlayerTarget('attack cancelled')
      return
    }
    const match = /^claude\s+kill\s+([A-Za-z0-9_]{1,16})\s*$/i.exec(message)
    if (!match) return
    const name = match[1]
    if (name.toLowerCase() === 'rainyxin' || CONFIG.names.some(n => n.toLowerCase() === name.toLowerCase())) return
    // Each bot receives the same chat event; do not repeatedly interrupt the squad.
    if (squad.target && squad.target.name.toLowerCase() === name.toLowerCase() && Date.now() - squad.target.issuedAt < 3000) return
    squad.target = { name, issuedAt: Date.now(), sighting: null }
    log('command', `attack ordered by ${username}: ${name}`)
    stopCommandedTasks()
  })
  bot.on('entityDead', entity => {
    if (squad.target && entity.type === 'player' && entity.username &&
        entity.username.toLowerCase() === squad.target.name.toLowerCase()) clearPlayerTarget('target died')
  })
}
async function pursuePlayer (ctx, order) {
  const { bot } = ctx
  const player = Object.values(bot.players).find(p => p.username && p.username.toLowerCase() === order.name.toLowerCase())
  const target = player && player.entity
  if (target && target.position) {
    order.sighting = { pos: target.position.clone(), dimension: bot.game.dimension, time: Date.now() }
    const started = Date.now()
    let lastProgress = started, anchor = bot.entity.position.clone(), nextAttack = 0
    try {
      ctx.moves.canDig = false
      bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
      while (ctx.running && ctx.alive && !ctx.aborted && squad.target === order && Date.now() - started < 20000) {
        const current = bot.players[player.username]?.entity
        if (!current || current.id !== target.id || !current.position) break
        order.sighting = { pos: current.position.clone(), dimension: bot.game.dimension, time: Date.now() }
        const dist = bot.entity.position.distanceTo(current.position)
        if (bot.entity.position.distanceTo(anchor) >= 3) { anchor = bot.entity.position.clone(); lastProgress = Date.now() }
        if (dist <= 3.1 && visibleEntity(bot, current) && Date.now() >= nextAttack) {
          await equipWeapon(bot)
          if (ctx.aborted || squad.target !== order) break
          await bot.lookAt(current.position.offset(0, (current.height || 1.8) * 0.8, 0), true)
          if (ctx.aborted || squad.target !== order || bot.players[player.username]?.entity?.id !== current.id) break
          bot.attack(current)
          tick(ctx)
          nextAttack = Date.now() + cooldown(bot)
          lastProgress = Date.now()
        }
        if (Date.now() - lastProgress > 12000) { noteStuck(ctx, false); break }
        await sleep(150)
      }
    } finally { ctx.moves.canDig = true; stopMovement(ctx) }
    return true
  }
  const sighting = order.sighting
  if (sighting && sighting.dimension === bot.game.dimension && Date.now() - sighting.time < 120000 &&
      bot.entity.position.distanceTo(sighting.pos) > 8) {
    await goTo(ctx, new goals.GoalNear(sighting.pos.x, sighting.pos.y, sighting.pos.z, 5), { ms: 20000, dig: false })
    return true
  }
  // No global player coordinates exist on the client; explore until a bot sees them.
  await exploreFrontier(ctx, { radius: CONFIG.exploreDistance })
  return true
}

// ---------- gathering ----------
function nearestDrop (ctx) {
  const { bot } = ctx
  if (bot.inventory.emptySlotCount() <= 1) return null
  return bot.nearestEntity(e => e.name === 'item' && !skipped(ctx, e.id) &&
    e.position.distanceTo(bot.entity.position) < 16)
}

async function collect (ctx, drop) {
  const p = drop.position.floored()
  const arrived = await goTo(ctx, new goals.GoalBlock(p.x, p.y, p.z), { ms: 10000 })
  if (arrived) { await sleep(300); if (!ctx.bot.entities[drop.id]) tick(ctx) }
  if (!ctx.moveInterrupted) skip(ctx, drop.id, 20000)
}

// Never dig a block that requires a tool unless that tool can harvest it.
async function digBlock (ctx, pos) {
  const { bot } = ctx
  ctx.moveInterrupted = false
  let block = bot.blockAt(pos)
  if (!block || block.boundingBox !== 'block' || (PROTECTED.test(block.name) || FORBIDDEN_LOGS.has(block.name))) return false
  if (!bot.canDigBlock(block)) {
    if (!await goTo(ctx, new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 }), { ms: 25000 })) return false
    block = bot.blockAt(pos)
  }
  if (!block || block.boundingBox !== 'block' || !bot.canDigBlock(block) || (PROTECTED.test(block.name) || FORBIDDEN_LOGS.has(block.name))) return false
  const tool = bot.pathfinder.bestHarvestTool(block)
  const isRock = /stone|deepslate|_ore$|obsidian|tuff|granite|diorite|andesite|basalt/.test(block.name)
  if (isRock && (!tool || !tool.name.endsWith('_pickaxe') || !block.canHarvest(tool.type))) return false
  if (block.harvestTools && (!tool || !block.canHarvest(tool.type))) return false
  if (tool && (!bot.heldItem || bot.heldItem.slot !== tool.slot)) await bot.equip(tool, 'hand')
  if (isRock && (!bot.heldItem || !bot.heldItem.name.endsWith('_pickaxe') || !block.canHarvest(bot.heldItem.type))) return false
  await bot.dig(block, true)
  tick(ctx)
  return true
}

async function placeNearby (ctx, itemName, groundOk = () => true) {
  const { bot } = ctx
  const base = bot.entity.position.floored()
  for (const [dx, dz] of RING) {
    for (const dy of [0, -1, 1]) {
      const pos = base.offset(dx, dy, dz)
      const space = bot.blockAt(pos)
      const ground = bot.blockAt(pos.offset(0, -1, 0))
      if (!space || !ground || !REPLACEABLE.has(space.name)) continue
      if (ground.boundingBox !== 'block' || !groundOk(ground.name)) continue
      if (itemName === 'chest') {
        const above = bot.blockAt(pos.offset(0, 1, 0))
        if (!above || !['air', 'cave_air', 'void_air'].includes(above.name)) continue
        // Avoid merging with another chest or locking an existing double chest.
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => {
          const side = bot.blockAt(pos.offset(x, 0, z))
          return !side || side.name === 'chest' || side.name === 'trapped_chest'
        })) continue
      }
      const item = findItem(bot, [itemName])
      if (!item) return false
      try {
        await bot.equip(item, 'hand')
        await bot.placeBlock(ground, new Vec3(0, 1, 0))
        ctx.lastPlacedPos = pos.clone()
        tick(ctx)
        return true
      } catch {
        const now = bot.blockAt(pos)
        if (now && now.name === itemName) { ctx.lastPlacedPos = pos.clone(); return true }
      }
    }
  }
  return false
}

// Only logs with leaves above count as a tree, so log buildings are left alone.
function isTree (bot, pos) {
  for (let dy = 1; dy <= 8; dy++) {
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const b = bot.blockAt(pos.offset(dx, dy, dz))
      if (b && b.name.endsWith('_leaves')) return true
    }
  }
  return false
}

function findTree (ctx) {
  const { bot } = ctx
  const found = bot.findBlocks({ matching: blockIds(bot, isHarvestableLog), maxDistance: 32, count: 40 })
  return found.find(p => {
    const claim = squad.claims.get(posKey(p))
    if (claim && claim.name !== ctx.name && claim.until > Date.now()) return false
    return !skipped(ctx, posKey(p)) && isTree(bot, p)
  })
}

async function chopTree (ctx, start) {
  const { bot } = ctx
  const first = bot.blockAt(start)
  if (!first || !isHarvestableLog(first.name)) return
  const name = first.name
  const logs = [start]
  const seen = new Set([posKey(start)])
  for (let i = 0; i < logs.length && logs.length < 20; i++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const p = logs[i].offset(dx, dy, dz)
          if (seen.has(posKey(p))) continue
          seen.add(posKey(p))
          const b = bot.blockAt(p)
          if (b && b.name === name) logs.push(p)
        }
      }
    }
  }
  logs.sort((a, b) => a.y - b.y)
  for (const [key, claim] of squad.claims) if (claim.until <= Date.now()) squad.claims.delete(key)
  for (const p of logs) squad.claims.set(posKey(p), { name: ctx.name, until: Date.now() + 90000 })
  for (const p of logs) {
    if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 16)) return
    let ok = false
    try { ok = await digBlock(ctx, p) } finally { if (!ok && !ctx.moveInterrupted) skip(ctx, posKey(p), 60000) }
  }
}

async function plantSapling (ctx) {
  const { bot } = ctx
  const sapling = bot.inventory.items().find(i => SAPLINGS.has(i.name))
  if (!sapling || skipped(ctx, 'plant')) return false
  const crowded = bot.findBlock({ matching: blockIds(bot, n => SAPLINGS.has(n) || isLog(n), 'sapling-or-log'), maxDistance: 4 })
  const planted = !crowded && await placeNearby(ctx, sapling.name, n => SOIL.has(n))
  if (!planted) skip(ctx, 'plant', 15000)
  return planted
}

function findStone (ctx) {
  const { bot } = ctx
  const feet = bot.entity.position.floored()
  const ids = blockIds(bot, n => n === 'stone' || n === 'deepslate' || n === 'blackstone', 'stone')
  return bot.findBlocks({ matching: ids, maxDistance: 16, count: 64 }).find(p => {
    if (p.y < feet.y - 4 || skipped(ctx, posKey(p))) return false
    if (p.x === feet.x && p.z === feet.z && p.y < feet.y) return false
    return [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].every(([x, y, z]) => {
      const b = bot.blockAt(p.offset(x, y, z))
      if (!b || b.name === 'lava' || b.name === 'water') return false
      return !(y === 1 && (b.name === 'gravel' || b.name === 'sand'))
    })
  })
}

// ---------- crafting ----------
async function craft (ctx, itemName, table = null) {
  const { bot } = ctx
  if ((recentWindowFailures.get(ctx.name) || 0) > Date.now()) return false
  const item = bot.registry.itemsByName[itemName]
  if (!item) return false
  const recipe = bot.recipesFor(item.id, null, 1, table)[0]
  if (!recipe) return false
  try {
    await bot.craft(recipe, 1, table)
    return true
  } catch (err) {
    log(ctx.name, 'craft ' + itemName + ' failed: ' + (err.stack || err.message))
    if (/updateSlot|timeout/i.test(String(err.message))) {
      recentWindowFailures.set(ctx.name, Date.now() + 120000)
      try { if (bot.currentWindow) bot.closeWindow(bot.currentWindow).catch(() => {}) } catch {}
      if (ctx.running) { try { bot.quit('craft window synchronization failed') } catch {} }
    }
    throw err
  }
}

function amount (bot, name) { return count(bot, n => n === name) }
function hasPick (bot, tier) {
  const levels = ['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite']
  const min = tier === 'stone' ? 2 : tier === 'iron' ? 4 : 0
  return bot.inventory.items().some(i => i.name.endsWith('_pickaxe') && levels.indexOf(i.name.split('_')[0]) >= min)
}

async function makePlanks (ctx) {
  const wood = ctx.bot.inventory.items().find(i => isLog(i.name) && ctx.bot.registry.itemsByName[plankOf(i.name)])
  return !!wood && craft(ctx, plankOf(wood.name))
}

async function ensureTable (ctx) {
  const { bot } = ctx
  const id = bot.registry.blocksByName.crafting_table?.id
  if (id == null) return null
  let table = bot.findBlocks({ matching: id, maxDistance: 12, count: 12 }).map(p => bot.blockAt(p)).find(b => b && b.name === 'crafting_table' && !skipped(ctx, 'table:' + posKey(b.position)))
  if (!table) {
    if (!findItem(bot, ['crafting_table'])) {
      if (!await craft(ctx, 'crafting_table')) {
        if (await makePlanks(ctx)) await craft(ctx, 'crafting_table')
      }
    }
    if (!findItem(bot, ['crafting_table']) || !await placeNearby(ctx, 'crafting_table')) return null
    table = bot.blockAt(ctx.lastPlacedPos)
    if (!table || table.name !== 'crafting_table') return null
  }
  if (!table) return null
  const p = table.position
  if (bot.entity.position.distanceTo(p) > 3.5 &&
      !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2))) {
    if (!ctx.moveInterrupted) skip(ctx, 'table:' + posKey(p), 120000)
    return null
  }
  const current = bot.blockAt(p)
  return current && current.name === 'crafting_table' ? current : null
}

async function craftAtTable (ctx, name) {
  if ((recentWindowFailures.get(ctx.name) || 0) > Date.now()) return false
  const equipment = /_(pickaxe|axe|shovel|sword|helmet|chestplate|leggings|boots)$/.test(name)
  const craftKey = ctx.name + ':' + name
  if (equipment && (recentEquipmentCrafts.get(craftKey) || 0) > Date.now()) return false
  const table = await ensureTable(ctx)
  if (!table) return false
  if (equipment && (recentEquipmentCrafts.get(craftKey) || 0) > Date.now()) return false
  if (await craft(ctx, name, table)) {
    if (equipment) recentEquipmentCrafts.set(craftKey, Date.now() + 120000)
    log(ctx.name, 'crafted ' + name)
    tick(ctx)
    return true
  }
  return false
}

async function ensureSticks (ctx) {
  if (amount(ctx.bot, 'stick') >= 2) return false
  if (await craft(ctx, 'stick')) return true
  return makePlanks(ctx)
}

// Progression: wooden pickaxe, stone pickaxe, iron pickaxe, diamond pickaxe, then gear.
async function gearUp (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'craft')) return false
  let want = null
  const stone = count(bot, n => STONE_MATS.has(n))
  if (!hasPick(bot, 'stone')) {
    if (stone >= 3) want = 'stone_pickaxe'
    else if (!hasPick(bot, 'wood')) want = 'wooden_pickaxe'
  } else if (!hasPick(bot, 'iron') && amount(bot, 'iron_ingot') >= 3) {
    want = 'iron_pickaxe'
  } else if (hasPick(bot, 'iron') && !findItem(bot, tools('pickaxe', ['diamond', 'netherite'])) && amount(bot, 'diamond') >= 3) {
    want = 'diamond_pickaxe'
  }
  if (!want && hasPick(bot, 'stone')) {
    const tiers = ['diamond', 'iron']
    for (const tier of tiers) {
      const mat = tier === 'iron' ? 'iron_ingot' : 'diamond'
      const better = tier === 'iron' ? ['netherite', 'diamond', 'iron'] : ['netherite', 'diamond']
      // Preserve enough iron for an iron pickaxe, and enough diamonds for a diamond pickaxe.
      if ((tier === 'iron' && !hasPick(bot, 'iron')) ||
          (tier === 'diamond' && !findItem(bot, tools('pickaxe', ['diamond', 'netherite'])))) continue
      for (const [kind, cost] of [['sword', 2], ['chestplate', 8], ['leggings', 7], ['helmet', 5], ['boots', 4], ['axe', 3], ['shovel', 1]]) {
        const owned = better.some(t => bot.inventory.slots.some(i => i && i.name === t + '_' + kind))
        if (!owned && amount(bot, mat) >= cost) { want = tier + '_' + kind; break }
      }
      if (want) break
    }
    if (!want && stone >= 3 && !findItem(bot, tools('axe', GOOD))) want = 'stone_axe'
    if (!want && stone >= 2 && !findItem(bot, tools('sword', GOOD))) want = 'stone_sword'
  }
  // The inventory can lag behind a craft; never craft the same thing twice in a row.
  if (!want || skipped(ctx, 'made:' + want)) return false
  if (/_(pickaxe|axe|sword|shovel)$/.test(want) && amount(bot, 'stick') < 2) {
    return ensureSticks(ctx)
  }
  if (want === 'wooden_pickaxe' && !bot.recipesFor(bot.registry.itemsByName.wooden_pickaxe.id, null, 1, null).length) {
    // A table recipe cannot be queried without a table; make planks if necessary.
    const planks = count(bot, isPlank)
    if (planks < 7 && await makePlanks(ctx)) return true
  }
  skip(ctx, 'craft', 5000)
  const made = await craftAtTable(ctx, want)
  if (made) {
    ctx.skipped.delete('craft')
    skip(ctx, 'made:' + want, 8000)
    await sleep(500)
  }
  return made
}

const ORES = {
  iron: new Set(['iron_ore', 'deepslate_iron_ore']),
  diamond: new Set(['diamond_ore', 'deepslate_diamond_ore']),
  coal: new Set(['coal_ore', 'deepslate_coal_ore']),
  lapis: new Set(['lapis_ore', 'deepslate_lapis_ore'])
}
const FUEL = ['coal', 'charcoal', 'coal_block', 'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks', 'mangrove_planks', 'cherry_planks', 'bamboo_planks', 'pale_oak_planks']

function safeRock (bot, p) {
  const feet = bot.entity.position.floored()
  if (p.x === feet.x && p.z === feet.z && p.y < feet.y) return false
  return [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]].every(([x, y, z]) => {
    const b = bot.blockAt(p.offset(x, y, z))
    return b && b.name !== 'lava' && b.name !== 'water' &&
      !(y === 1 && /sand|gravel|concrete_powder/.test(b.name))
  })
}

function findOre (ctx, kind) {
  const { bot } = ctx
  const me = bot.entity.position
  const ids = blockIds(bot, n => ORES[kind].has(n), 'ore:' + kind)
  return bot.findBlocks({ matching: ids, maxDistance: 32, count: 80 }).find(p =>
    !skipped(ctx, posKey(p)) && Math.abs(p.y - me.y) <= 24 && safeRock(bot, p) &&
    (!squad.claims.get(posKey(p)) || squad.claims.get(posKey(p)).until < Date.now()))
}

async function mineAt (ctx, p) {
  squad.claims.set(posKey(p), { name: ctx.name, until: Date.now() + 30000 })
  let ok = false
  try { ok = await digBlock(ctx, p) } finally {
    squad.claims.delete(posKey(p))
    if (!ok && !ctx.moveInterrupted) skip(ctx, posKey(p), 90000)
  }
  return ok
}

async function openWithTimeout (ctx, open, position) {
  const key = position && ctx.bot.game.dimension + ':' + posKey(position)
  if (key && (squad.containerCooldown.get(key) || 0) > Date.now()) throw new Error('container temporarily unavailable')
  // Mineflayer's openBlock listener cannot be cancelled. Do not start another
  // open while a timed-out request remains pending; close any late window.
  if (ctx.pendingOpen) throw new Error('waiting for a previous container response')
  let timer
  let expired = false
  const pending = Promise.resolve().then(open)
  ctx.pendingOpen = pending
  pending.then(window => {
    if (expired && window) {
      try { window.close() } catch {}
    }
  }, () => {}).finally(() => {
    if (ctx.pendingOpen === pending) ctx.pendingOpen = null
  })
  try {
    return await Promise.race([
      pending,
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          expired = true
          if (key) squad.containerCooldown.set(key, Date.now() + 120000)
          for (const [k, until] of squad.containerCooldown) if (until <= Date.now()) squad.containerCooldown.delete(k)
          reject(new Error('container open timed out; resetting connection'))
          if (ctx.running) { try { ctx.bot.quit('container open timed out') } catch {} }
        }, 12000)
      })
    ])
  } finally { clearTimeout(timer) }
}

// Smelting is asynchronous: load the furnace, go do other work, come back when it is done.
async function smeltIron (ctx) {
  const { bot } = ctx
  const raw = findItem(bot, ['raw_iron', 'iron_ore', 'deepslate_iron_ore'])
  const collecting = !!ctx.smelting && Date.now() >= ctx.smelting.readyAt
  if (!raw && !collecting) return false
  if (skipped(ctx, 'furnace')) return false
  skip(ctx, 'furnace', 15000)
  let block = ctx.furnacePos && bot.blockAt(ctx.furnacePos)
  if (ctx.furnacePos && !block) {
    const p = ctx.furnacePos
    if (!await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2), { ms: 25000 })) {
      if (!ctx.moveInterrupted) { ctx.furnacePos = null; ctx.smelting = null; skip(ctx, 'furnace', 30000) }
      return false
    }
    block = bot.blockAt(p)
  }
  if (ctx.furnacePos && (!block || block.name !== 'furnace')) { ctx.furnacePos = null; ctx.smelting = null }
  if (!ctx.furnacePos) {
    if (!raw) return false
    if (!findItem(bot, ['furnace'])) {
      if (!await craftAtTable(ctx, 'furnace')) { skip(ctx, 'furnace', 15000); return false }
    }
    if (!await placeNearby(ctx, 'furnace')) { skip(ctx, 'furnace', 15000); return false }
    block = bot.blockAt(ctx.lastPlacedPos)
    if (!block || block.name !== 'furnace') return false
    ctx.furnacePos = ctx.lastPlacedPos.clone()
  }
  const p = ctx.furnacePos
  if (bot.entity.position.distanceTo(p) > 3.5 &&
      !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2))) {
    if (!ctx.moveInterrupted) { ctx.furnacePos = null; ctx.smelting = null; skip(ctx, 'furnace', 30000) }
    return false
  }
  block = bot.blockAt(p)
  if (!block || block.name !== 'furnace') { ctx.furnacePos = null; ctx.smelting = null; return false }
  if (!findItem(bot, FUEL) && count(bot, isLog) > 0) await makePlanks(ctx)
  if (!collecting && !findItem(bot, FUEL)) { skip(ctx, 'furnace', 60000); return false }
  let furnace
  let worked = false
  try {
    furnace = await openWithTimeout(ctx, () => bot.openFurnace(block), p)
    if (furnace.outputItem()) { await furnace.takeOutput(); worked = true }
    const input = furnace.inputItem()
    if (raw && (!input || input.type === raw.type)) {
      const n = Math.min(raw.count, input ? 64 - input.count : 64)
      if (n > 0) { await furnace.putInput(raw.type, raw.metadata, n); worked = true }
    }
    if (furnace.inputItem() && !furnace.fuelItem() && !furnace.fuel) {
      const fuel = findItem(bot, FUEL)
      if (fuel) {
        const n = Math.min(fuel.count, fuel.name === 'coal_block' ? 1 :
          /^(coal|charcoal)$/.test(fuel.name) ? Math.ceil(furnace.inputItem().count / 8) :
          Math.ceil(furnace.inputItem().count / 1.5))
        await furnace.putFuel(fuel.type, fuel.metadata, n)
        worked = true
      }
    }
    const left = furnace.inputItem()
    ctx.smelting = left ? { readyAt: Date.now() + left.count * 10500 + 1500 } : null
  } catch (err) {
    log(ctx.name, 'furnace: ' + err.message)
  } finally {
    if (furnace) { try { furnace.close() } catch {} }
    skip(ctx, 'furnace', 30000)
  }
  if (worked) tick(ctx)
  return worked
}

// ---------- exploration ----------
// Frontier exploration: choose a standable spot that is far from where we have been.
// Works in caves and on the surface; unreachable spots are blacklisted.
function pickFrontier (ctx, radius, up) {
  const { bot } = ctx
  const me = bot.entity.position.floored()
  let best = null
  let bestScore = -Infinity
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2
    const r = 6 + Math.random() * Math.max(1, radius - 6)
    const spot = settle(bot, new Vec3(Math.floor(me.x + Math.cos(a) * r), me.y + Math.floor(rnd(-4, 5)), Math.floor(me.z + Math.sin(a) * r)))
    if (!spot) continue
    const key = cellKey(spot)
    if (skipped(ctx, 'bad:' + key)) continue
    const score = -(ctx.visited.get(key) || 0) * 6 + r * 0.15 + up * (spot.y - me.y) * 0.4 + Math.random() * 2
    if (score > bestScore) { bestScore = score; best = spot }
  }
  return best
}

async function exploreFrontier (ctx, { up = 0, radius = 26 } = {}) {
  const spot = pickFrontier(ctx, radius, up)
  if (!spot) {
    turn(ctx)
    await sleep(500)
    return false
  }
  const ok = await goTo(ctx, new goals.GoalNear(spot.x, spot.y, spot.z, 1), { ms: 25000 })
  if (!ok && !ctx.moveInterrupted) {
    skip(ctx, 'bad:' + cellKey(spot), 180000)
    await sleep(Math.min(3000, 400 * ++ctx.roamFails))
  } else ctx.roamFails = 0
  return ok
}

async function stairRun (ctx, dy, steps) {
  let moved = 0
  for (let i = 0; i < steps && ctx.alive && !ctx.aborted && !nearestThreat(ctx, 12); i++) {
    const [dx, dz] = ctx.heading
    if (await stairStep(ctx, dx, dz, dy)) { moved++; ctx.stairFails = 0 } else {
      turn(ctx)
      if (++ctx.stairFails > 4) { ctx.stairFails = 0; await exploreFrontier(ctx); break }
    }
    if (dy === 0 && findOre(ctx, 'iron')) break
  }
  return moved > 0
}

async function seekSurface (ctx) {
  if (!ctx.underground) return exploreFrontier(ctx, { radius: CONFIG.exploreDistance })
  if (ctx.ascendFails < 3) {
    if (await exploreFrontier(ctx, { up: 3 })) { ctx.ascendFails = 0; return true }
    ctx.ascendFails++
    return false
  }
  ctx.ascendFails = 0
  return climbOut(ctx)
}

// Move on toward fresh ground: dig down to mining depth, then tunnel or explore caves.
async function searchUnderground (ctx) {
  const { bot } = ctx
  const targetY = hasPick(bot, 'iron') ? -48 : 14
  if (bot.entity.position.y > targetY + 6) return stairRun(ctx, -1, 12)
  if (Math.random() < 0.6) return stairRun(ctx, 0, 12)
  return exploreFrontier(ctx)
}

// ---------- storage ----------
// Keep useful survival and progression supplies. Only excess common blocks and
// unrelated items are stored; tools, armor and valuable materials stay aboard.
function storagePlan (bot) {
  const reserves = { dirt: 64, cobblestone: 64, cobbled_deepslate: 64, blackstone: 32,
    netherrack: 64, gravel: 16, sand: 16, iron_ingot: 12, diamond: 8, lapis_lazuli: 24,
    stick: 16, bread: 16, oak_log: 16, sugar_cane: 32 }
  const seen = {}
  const keep = n => isLog(n) || isPlank(n) || FOODS.includes(n) || FUEL.includes(n) ||
    SAPLINGS.has(n) || /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$/.test(n) ||
    /^(stick|crafting_table|furnace|chest|raw_iron|iron_ingot|iron_ore|deepslate_iron_ore|diamond|lapis_lazuli|sugar_cane|paper|book|leather|obsidian|bookshelf|enchanting_table|torch|shield|bucket|water_bucket)$/.test(n)
  const plan = []
  for (const item of bot.inventory.items()) {
    const n = item.name
    if (/_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$/.test(n)) {
      const copies = bot.inventory.slots.filter(i => i && i.name === n)
        .sort((a, b) => Number(wornOut(a)) - Number(wornOut(b)) || a.slot - b.slot)
      if (copies.length > 2 && copies.slice(2).some(i => i.slot === item.slot)) {
        plan.push({ item, count: 1, exactSlot: true })
      }
      continue
    }
    if (keep(n) && reserves[n] === undefined) continue
    const previous = seen[n] || 0
    seen[n] = previous + item.count
    const reserve = reserves[n] || 0
    const excess = Math.max(0, seen[n] - reserve) - Math.max(0, previous - reserve)
    if (excess) plan.push({ item, count: excess })
  }
  return plan
}

function chestPositions (bot, p) {
  const result = [p]
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const q = p.offset(x, 0, z)
    const block = bot.blockAt(q)
    if (!block) return null
    if (block.name === 'chest' || block.name === 'trapped_chest') result.push(q)
  }
  return result
}

function chestClear (bot, p) {
  const block = bot.blockAt(p)
  if (!block || block.name !== 'chest') return false
  const positions = chestPositions(bot, p)
  return !!positions && positions.every(q => {
    const above = bot.blockAt(q.offset(0, 1, 0))
    return above && ['air', 'cave_air', 'void_air'].includes(above.name)
  })
}

// Calculate actual capacity for this item, including partly filled compatible stacks.
function chestCapacity (window, item) {
  let capacity = 0
  const nbt = JSON.stringify(item.nbt ?? null)
  for (let i = 0; i < window.inventoryStart; i++) {
    const slot = window.slots[i]
    if (!slot) capacity += item.stackSize
    else if (slot.type === item.type && slot.metadata === item.metadata &&
             JSON.stringify(slot.nbt ?? null) === nbt) {
      capacity += Math.max(0, slot.stackSize - slot.count)
    }
  }
  return capacity
}

async function storeItems (ctx) {
  const { bot } = ctx
  const plan = storagePlan(bot)
  if (!plan.length || skipped(ctx, 'storage')) return false
  const free = bot.inventory.emptySlotCount()
  if (free > 7 && plan.length < 8) return false
  let pos = null
  let lockedKeys = []
  let unavailable = false
  const chestId = bot.registry.blocksByName.chest?.id
  if (chestId == null) return false
  const nearby = bot.findBlocks({ matching: chestId, maxDistance: 16, count: 40 })
  for (const p of nearby) {
    const key = posKey(p)
    if (skipped(ctx, 'chest:' + key) || !chestClear(bot, p)) continue
    const keys = chestPositions(bot, p).map(posKey)
    if (keys.some(k => squad.chestLocks.has(k))) { unavailable = true; continue }
    for (const k of keys) squad.chestLocks.set(k, ctx.name)
    lockedKeys = keys
    let window
    try {
      if (bot.entity.position.distanceTo(p) > 3.5 &&
          !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2), { ms: 12000 })) {
        unavailable = true
        if (ctx.moveInterrupted) return false
        continue
      }
      if (!chestClear(bot, p)) { skip(ctx, 'chest:' + key, 60000); continue }
      window = await openWithTimeout(ctx, () => bot.openContainer(bot.blockAt(p)), p)
      if (plan.some(entry => chestCapacity(window, entry.item) > 0)) { pos = p; break }
      skip(ctx, 'chest:' + key, 30000)
    } catch (err) {
      log(ctx.name, 'chest inspection failed: ' + err.message)
      skip(ctx, 'chest:' + key, 60000)
    } finally {
      try { if (window) await window.close() } catch (err) {
        pos = null
        throw err
      } finally {
        if (!pos) { for (const k of lockedKeys) squad.chestLocks.delete(k); lockedKeys = [] }
      }
    }
  }
  if (!pos) {
    if (ctx.aborted || nearestThreat(ctx, 10) || unavailable) { skip(ctx, 'storage', 10000); return false }
    if (!findItem(bot, ['chest'])) {
      if (!await craftAtTable(ctx, 'chest')) {
        if (await makePlanks(ctx)) return true
        skip(ctx, 'storage', 10000)
        return false
      }
    }
    if (!await placeNearby(ctx, 'chest')) {
      skip(ctx, 'storage', 15000)
      return false
    }
    pos = ctx.lastPlacedPos.clone()
    rememberBase(bot, pos)
    lockedKeys = [posKey(pos)]
    squad.chestLocks.set(posKey(pos), ctx.name)
  }
  let window
  let stored = false
  try {
    if (!chestClear(bot, pos)) { skip(ctx, 'chest:' + posKey(pos), 30000); return false }
    window = await openWithTimeout(ctx, () => bot.openContainer(bot.blockAt(pos)), pos)
    for (const entry of plan) {
      if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 10)) break
      const capacity = chestCapacity(window, entry.item)
      const quantity = Math.min(entry.count, capacity)
      if (!quantity) continue
      try {
        if (entry.exactSlot) {
          const source = entry.item.slot + window.inventoryStart - bot.inventory.inventoryStart
          const current = window.slots[source]
          const destination = window.slots.slice(0, window.inventoryStart).findIndex(slot => !slot)
          if (!current || destination < 0 || current.type !== entry.item.type ||
              current.metadata !== entry.item.metadata ||
              !isDeepStrictEqual(current.nbt, entry.item.nbt) ||
              !isDeepStrictEqual(current.components, entry.item.components)) continue
          await bot.moveSlotItem(source, destination)
        } else {
          await window.deposit(entry.item.type, entry.item.metadata, quantity, entry.item.nbt)
        }
        stored = true
      } catch (err) {
        log(ctx.name, 'could not store ' + entry.item.name + ': ' + err.message)
      }
    }
    if (stored) { log(ctx.name, 'stored surplus items at ' + posKey(pos)); tick(ctx) }
    return stored
  } finally {
    try { if (window) await window.close() } finally {
      for (const k of lockedKeys) squad.chestLocks.delete(k)
      skip(ctx, 'storage', stored ? 30000 : 10000)
    }
  }
}


// Cane planting uses vanilla soil and water rules. Harvest only the upper
// segments so existing plants continue to grow.
async function manageCane (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'cane') || !bot.registry.blocksByName.sugar_cane) return false
  skip(ctx, 'cane', 12000)
  const item = findItem(bot, ['sugar_cane'])
  if (item && item.count > 0) {
    const soilIds = blockIds(bot, n => ['grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'podzol', 'sand', 'red_sand', 'mud'].includes(n), 'cane-soil')
    const soils = bot.findBlocks({ matching: soilIds, maxDistance: 8, count: 150 })
    for (const p of soils) {
      if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
      if (skipped(ctx, 'cane-soil:' + posKey(p))) continue
      const soil = bot.blockAt(p), air = bot.blockAt(p.offset(0, 1, 0))
      if (!soil || !air || !['air', 'cave_air', 'void_air'].includes(air.name)) continue
      if (![[1,0],[-1,0],[0,1],[0,-1]].some(([x,z]) => {
        const b = bot.blockAt(p.offset(x,0,z))
        return b && (b.name === 'water' || b.name === 'frosted_ice')
      })) continue
      if (bot.entity.position.distanceTo(p) > 4 &&
          !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 3), { ms: 8000 })) {
        if (!ctx.moveInterrupted) skip(ctx, 'cane-soil:' + posKey(p), 60000)
        if (ctx.moveInterrupted) return false
        continue
      }
      try {
        const cane = findItem(bot, ['sugar_cane'])
        if (!cane) break
        await bot.equip(cane, 'hand')
        await bot.placeBlock(bot.blockAt(p), new Vec3(0, 1, 0))
        rememberFarm(bot, p.offset(0, 1, 0))
        tick(ctx)
        return true
      } catch {}
    }
  }
  const plants = bot.findBlocks({ matching: bot.registry.blocksByName.sugar_cane.id, maxDistance: 24, count: 100 })
  for (const p of plants) {
    if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
    const below = bot.blockAt(p.offset(0, -1, 0))
    if (!below || below.name !== 'sugar_cane' || skipped(ctx, 'cane:' + posKey(p))) continue
    let root = p
    for (let i = 0; i < 3; i++) {
      const lower = bot.blockAt(root.offset(0, -1, 0))
      if (!lower || lower.name !== 'sugar_cane') break
      root = root.offset(0, -1, 0)
    }
    if (!squad.farms.has(farmKey(bot, root))) {
      // Leave unmarked cane alone near player infrastructure or adjacent cane rows.
      const markers = blockIds(bot, n => /chest|barrel|furnace|crafting_table|farmland|fence|wall|planks|stairs|slab|glass|_door$|bookshelf|enchanting_table|torch/.test(n), 'cane-buildings')
      if (bot.findBlock({ matching: markers, point: root, maxDistance: 8 })) continue
      const nearbyRoots = plants.filter(q => Math.abs(q.x - root.x) <= 4 && Math.abs(q.z - root.z) <= 4)
      if (nearbyRoots.length >= 5) continue
    }
    try {
      let b = bot.blockAt(p)
      if (!b || b.name !== 'sugar_cane') continue
      if (!bot.canDigBlock(b) && !await goTo(ctx, new goals.GoalLookAtBlock(p, bot.world, { reach: 4 }), { ms: 10000 })) { if (!ctx.moveInterrupted) skip(ctx, 'cane:' + posKey(p), 60000); continue }
      b = bot.blockAt(p)
      const lower = bot.blockAt(p.offset(0, -1, 0))
      if (!b || b.name !== 'sugar_cane' || !lower || lower.name !== 'sugar_cane' || !bot.canDigBlock(b)) continue
      await bot.dig(b, true)
      tick(ctx)
      return true
    } catch {}
    skip(ctx, 'cane:' + posKey(p), 60000)
  }
  return false
}

// Prefer a spare before the last usable pickaxe breaks. Damage metadata is
// read from prismarine-item so this works with modern data components.
function wornOut (item) {
  try { return !!item && item.maxDurability > 0 && item.durabilityUsed / item.maxDurability >= 0.8 } catch { return false }
}
async function maintainPickaxe (ctx) {
  const { bot } = ctx
  const equipment = bot.inventory.slots.filter(i => i && /^(diamond|iron|stone)_(pickaxe|axe|shovel|sword|helmet|chestplate|leggings|boots)$/.test(i.name))
  const pick = equipment.find(i => wornOut(i) &&
    !equipment.some(other => other !== i && other.name === i.name && !wornOut(other)))
  if (!pick || skipped(ctx, 'spare:' + pick.name)) return false
  if (equipment.filter(i => i.name === pick.name).length >= 3) return false
  const material = pick.name.startsWith('diamond') ? 'diamond' : pick.name.startsWith('iron') ? 'iron_ingot' : null
  const kind = pick.name.split('_')[1]
  const cost = { pickaxe: 3, axe: 3, shovel: 1, sword: 2, helmet: 5, chestplate: 8, leggings: 7, boots: 4 }[kind]
  if (material ? amount(bot, material) < cost : count(bot, n => STONE_MATS.has(n)) < cost) return false
  if (/^(pickaxe|axe|shovel|sword)$/.test(kind) && amount(bot, 'stick') < 2) return ensureSticks(ctx)
  skip(ctx, 'spare:' + pick.name, 30000)
  return craftAtTable(ctx, pick.name)
}

// Withdraw a modest amount of needed supplies from nearby shared chests.
async function takeSupplies (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'supply') || bot.inventory.emptySlotCount() < 2 || ctx.pendingOpen) return false
  skip(ctx, 'supply', 60000)
  const wants = [['stick', 4], ['bread', 8], ['cooked_beef', 8], ['iron_ingot', 3], ['diamond', 3], ['lapis_lazuli', 6], ['leather', 3], ['book', 1], ['obsidian', 4]]
    .filter(([name, n]) => amount(bot, name) < n)
  if (!wants.length || !bot.registry.blocksByName.chest) return false
  const nearby = bot.findBlocks({ matching: bot.registry.blocksByName.chest.id, maxDistance: 12, count: 12 })
  for (const p of nearby) {
    if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
    if (!chestClear(bot, p)) continue
    const keys = chestPositions(bot, p).map(posKey)
    if (keys.some(k => squad.chestLocks.has(k))) continue
    for (const k of keys) squad.chestLocks.set(k, ctx.name)
    let w
    try {
      if (bot.entity.position.distanceTo(p) > 3.5 &&
          !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2), { ms: 10000 })) continue
      w = await openWithTimeout(ctx, () => bot.openContainer(bot.blockAt(p)), p)
      for (const [name, target] of wants) {
        const item = w.containerItems().find(i => i.name === name)
        if (!item) continue
        await w.withdraw(item.type, item.metadata, Math.min(item.count, target - amount(bot, name)), item.nbt)
        log(ctx.name, 'withdrew ' + name + ' from ' + posKey(p))
        tick(ctx)
        return true
      }
    } catch (err) {
      log(ctx.name, 'supply chest: ' + err.message)
    } finally {
      try { if (w) await w.close() } finally { for (const k of keys) squad.chestLocks.delete(k) }
    }
  }
  return false
}


// Grow a renewable food reserve from mature wheat; always replant if possible.
async function replenishFood (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'food-supply') || count(bot, n => FOODS_GOOD.includes(n) || FOODS_RAW.includes(n)) >= 12) return false
  skip(ctx, 'food-supply', 15000)
  if (amount(bot, 'wheat') >= 3 && await craftAtTable(ctx, 'bread')) return true
  const wheatId = bot.registry.blocksByName.wheat?.id
  if (wheatId == null) return false
  const candidates = bot.findBlocks({ matching: wheatId, maxDistance: 20, count: 40 })
  for (const p of candidates) {
    if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
    if (skipped(ctx, 'wheat:' + posKey(p)) || !squad.farms.has(farmKey(bot, p))) continue
    let b = bot.blockAt(p)
    if (!b || b.getProperties().age !== 7) continue
    if (!bot.canDigBlock(b) && !await goTo(ctx, new goals.GoalLookAtBlock(p, bot.world, { reach: 4 }), { ms: 10000 })) { if (!ctx.moveInterrupted) skip(ctx, 'wheat:' + posKey(p), 60000); continue }
    b = bot.blockAt(p)
    if (!b || b.name !== 'wheat' || b.getProperties().age !== 7 || !bot.canDigBlock(b)) continue
    await bot.dig(b, true)
    const seed = findItem(bot, ['wheat_seeds'])
    const soil = bot.blockAt(p.offset(0, -1, 0))
    if (seed && soil && soil.name === 'farmland') {
      try {
        await bot.equip(seed, 'hand')
        await bot.placeBlock(soil, new Vec3(0, 1, 0))
        rememberFarm(bot, p)
      } catch {}
    }
    tick(ctx)
    return true
  }
  // Seed only empty farmland near the recorded shared base. Remember our
  // placement so that unrelated crops are never selected for wheat harvest.
  const base = squad.base
  const seeds = findItem(bot, ['wheat_seeds'])
  const farmlandId = bot.registry.blocksByName.farmland?.id
  if (base && seeds && farmlandId != null && base.dimension === bot.game.dimension &&
      bot.entity.position.distanceTo(new Vec3(base.x, base.y, base.z)) < 20) {
    const soils = bot.findBlocks({ matching: farmlandId, maxDistance: 8, count: 40 })
    for (const p of soils) {
      if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
      if (p.distanceTo(new Vec3(base.x, base.y, base.z)) > 12) continue
      const air = bot.blockAt(p.offset(0, 1, 0))
      if (!air || !['air', 'cave_air', 'void_air'].includes(air.name)) continue
      if (bot.entity.position.distanceTo(p) > 4 &&
          !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 3), { ms: 8000 })) continue
      const soil = bot.blockAt(p), seed = findItem(bot, ['wheat_seeds'])
      if (!soil || soil.name !== 'farmland' || !seed) continue
      try {
        await bot.equip(seed, 'hand')
        await bot.placeBlock(soil, new Vec3(0, 1, 0))
        rememberFarm(bot, p.offset(0, 1, 0))
        tick(ctx)
        return true
      } catch {}
    }
  }
  return false
}

// Turn cane into paper only after a local cane population has been established.
async function craftBooks (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'books')) return false
  skip(ctx, 'books', 15000)
  if (amount(bot, 'paper') >= 3 && amount(bot, 'leather') && await craft(ctx, 'book')) { tick(ctx); return true }
  if (amount(bot, 'sugar_cane') < 11 || !bot.registry.blocksByName.sugar_cane) return false
  const plants = bot.findBlocks({ matching: bot.registry.blocksByName.sugar_cane.id, maxDistance: 24, count: 96 })
  const roots = plants.filter(p => { const b = bot.blockAt(p.offset(0, -1, 0)); return b && b.name !== 'sugar_cane' })
  if (roots.length < 16) return false
  if (await craftAtTable(ctx, 'paper')) { tick(ctx); return true }
  return false
}

async function buildBookshelves (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'bookshelf') || !bot.registry.blocksByName.enchanting_table) return false
  skip(ctx, 'bookshelf', 30000)
  const table = bot.findBlock({ matching: bot.registry.blocksByName.enchanting_table.id, maxDistance: 8 })
  if (!table) return false
  const p = table.position
  const positions = []
  for (const x of [-2, 0, 2]) for (const z of [-2, 0, 2]) {
    if (x === 0 && z === 0) continue
    for (const y of [0, 1]) positions.push(p.offset(x, y, z))
  }
  const shelves = positions.filter(q => bot.blockAt(q)?.name === 'bookshelf').length
  if (shelves >= 15) return false
  if (!findItem(bot, ['bookshelf'])) {
    if (amount(bot, 'book') < 3 || !await craftAtTable(ctx, 'bookshelf')) return false
  }
  for (const q of positions) {
    if (!ctx.alive || ctx.aborted || nearestThreat(ctx, 12)) return false
    const space = bot.blockAt(q), support = bot.blockAt(q.offset(0, -1, 0))
    const gap = bot.blockAt(p.offset(Math.trunc((q.x - p.x) / 2), q.y - p.y, Math.trunc((q.z - p.z) / 2)))
    if (!space || !support || !gap || space.name !== 'air' || support.boundingBox !== 'block' || gap.name !== 'air') continue
    if (bot.entity.position.distanceTo(q) > 4 &&
        !await goTo(ctx, new goals.GoalNear(q.x, q.y, q.z, 3), { ms: 8000 })) continue
    try {
      const shelf = findItem(bot, ['bookshelf'])
      if (!shelf) return false
      await bot.equip(shelf, 'hand')
      await bot.placeBlock(bot.blockAt(q.offset(0, -1, 0)), new Vec3(0, 1, 0))
      tick(ctx)
      return true
    } catch {}
  }
  return false
}

async function enchantGear (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'enchant') || ctx.pendingOpen || bot.inventory.emptySlotCount() < 2 ||
      (bot.experience?.level || 0) < 1 || amount(bot, 'lapis_lazuli') < 1) return false
  skip(ctx, 'enchant', 60000)
  const item = bot.inventory.items().find(i => /^(diamond|iron)_(pickaxe|axe|sword|shovel|helmet|chestplate|leggings|boots)$/.test(i.name) &&
    !wornOut(i) && (!i.enchants || Object.keys(i.enchants).length === 0))
  if (!item) return false
  const id = bot.registry.blocksByName.enchanting_table?.id
  if (id == null) return false
  let table = bot.findBlock({ matching: id, maxDistance: 16 })
  if (!table && (findItem(bot, ['enchanting_table']) || (amount(bot, 'obsidian') >= 4 && amount(bot, 'diamond') >= 2 && amount(bot, 'book') >= 1))) {
    if (!findItem(bot, ['enchanting_table']) && !await craftAtTable(ctx, 'enchanting_table')) return false
    if (!await placeNearby(ctx, 'enchanting_table')) return false
    table = bot.blockAt(ctx.lastPlacedPos)
  }
  if (!table) return false
  const p = table.position, key = 'enchant:' + posKey(p)
  if (squad.stations.has(key)) return false
  squad.stations.set(key, ctx.name)
  let window
  try {
    if (bot.entity.position.distanceTo(p) > 3.5 && !await goTo(ctx, new goals.GoalNear(p.x, p.y, p.z, 2), { ms: 12000 })) return false
    table = bot.blockAt(p)
    if (!table || table.name !== 'enchanting_table') return false
    const target = bot.inventory.slots[item.slot], lapis = findItem(bot, ['lapis_lazuli'])
    if (!target || target.name !== item.name || !lapis) return false
    window = await openWithTimeout(ctx, () => bot.openEnchantmentTable(table), p)
    await window.putTargetItem(target)
    const lapisNow = findItem(bot, ['lapis_lazuli'])
    if (!lapisNow) return false
    await window.putLapis(lapisNow)
    const deadline = Date.now() + 5000
    while (Date.now() < deadline && ctx.alive && !ctx.aborted &&
      window.enchantments.some(x => x.level < 0)) await sleep(100)
    const options = window.enchantments
    let choice = -1
    const levels = bot.experience?.level || 0
    const lapisCount = window.slots[1]?.count || 0
    for (let i = 0; i < 3; i++) if (options[i].level > 0 && options[i].level <= levels && i + 1 <= lapisCount) choice = i
    if (choice < 0 || ctx.aborted) return false
    await window.enchant(choice)
    log(ctx.name, 'enchanted ' + item.name)
    tick(ctx)
    return true
  } catch (err) {
    skip(ctx, 'enchant', 300000)
    log(ctx.name, 'enchanting failed: ' + (err.stack || err.message))
    return false
  } finally {
    if (window) {
      try { if (window.targetItem()) await window.takeTargetItem() } catch (err) { log(ctx.name, 'cannot retrieve enchantment item: ' + err.message) }
      try { if (window.slots[1]) await bot.putAway(1) } catch {}
      try { await window.close() } catch {}
    }
    squad.stations.delete(key)
  }
}

// Periodically return to the first shared chest, without constraining exploration.
async function visitBase (ctx) {
  const b = squad.base, bot = ctx.bot
  if (!b || b.dimension !== bot.game.dimension || skipped(ctx, 'base-visit')) return false
  skip(ctx, 'base-visit', 600000 + Math.floor(Math.random() * 120000))
  const distance = bot.entity.position.distanceTo(new Vec3(b.x, b.y, b.z))
  if (distance < 12) {
    const block = bot.blockAt(new Vec3(b.x, b.y, b.z))
    if (block && block.name !== 'chest') {
      squad.base = null
      try { fs.unlinkSync(BASE_FILE) } catch {}
      log(ctx.name, 'shared base chest is gone; another can be selected')
    }
    return false
  }
  if (distance > 128) return false
  return goTo(ctx, new goals.GoalNear(b.x, b.y, b.z, 4), { ms: 30000 })
}

// Hunt a nearby adult cow only when leather or ordinary food is scarce.
async function huntCow (ctx) {
  const { bot } = ctx
  if (skipped(ctx, 'cow-hunt') || (amount(bot, 'leather') >= 6 &&
      count(bot, n => FOODS_GOOD.includes(n) || FOODS_RAW.includes(n)) >= 12)) return false
  skip(ctx, 'cow-hunt', 30000)
  const babyIndex = bot.registry.entitiesByName.cow?.metadataKeys?.indexOf('baby') ?? -1
  const cow = bot.nearestEntity(e => e.name === 'cow' && e.position &&
    !(babyIndex >= 0 && e.metadata?.[babyIndex] === true) &&
    !skipped(ctx, 'cow:' + e.id) &&
    e.position.distanceTo(bot.entity.position) < 20 && visibleEntity(bot, e))
  if (!cow) return false
  const started = Date.now()
  let next = 0
  try {
    while (ctx.running && ctx.alive && !ctx.aborted && bot.entities[cow.id] &&
           Date.now() - started < 15000 && !nearestThreat(ctx, 12)) {
      const current = bot.entities[cow.id]
      if (!visibleEntity(bot, current)) break
      if (bot.entity.position.distanceTo(current.position) > 3) {
        if (!await goTo(ctx, new goals.GoalNear(current.position.x, current.position.y, current.position.z, 2), { ms: 5000 })) break
      } else if (Date.now() >= next) {
        await equipWeapon(bot)
        await bot.lookAt(current.position.offset(0, 0.8, 0), true)
        bot.attack(current)
        next = Date.now() + cooldown(bot)
      }
      await sleep(150)
    }
  } finally { stopMovement(ctx); skip(ctx, 'cow:' + cow.id, 60000) }
  return true
}

// ---------- decision loop ----------
async function step (ctx) {
  const { bot } = ctx
  if (!bot.entity) return
  if (Date.now() < ctx.authWaitUntil) return
  markVisited(ctx)
  if (ctx.skipped.size > 500) for (const [key, until] of ctx.skipped) if (until <= Date.now()) ctx.skipped.delete(key)
  if (squad.claims.size > 500) for (const [key, claim] of squad.claims) if (claim.until <= Date.now()) squad.claims.delete(key)
  ctx.underground = bot.entity.position.y < 60 && underRoof(bot)
  ctx.moves.allowParkour = !ctx.underground // parkour in caves mostly ends in falls
  syncMovements(ctx)

  if (await hazards(ctx)) return
  const warden = bot.nearestEntity(e => e.name === 'warden' && e.position.distanceTo(bot.entity.position) < 24)
  if (warden) return fleeFrom(ctx, warden, 30, 6000)
  if (squad.target) {
    if (ctx.needsRecovery) {
      ctx.recovering = true
      try { return await recover(ctx) } finally { ctx.recovering = false }
    }
    if (bot.health <= 7 && await eat(ctx)) return
    return pursuePlayer(ctx, squad.target)
  }
  const threat = nearestThreat(ctx)
  if (threat) return fight(ctx, threat)
  const alert = squad.alert
  if (alert && Date.now() - alert.time < 12000 && alert.dimension === bot.game.dimension &&
      bot.entity.position.distanceTo(alert.pos) < 24 && bot.entity.position.distanceTo(alert.pos) > 8 &&
      !skipped(ctx, 'support')) {
    skip(ctx, 'support', 15000)
    await goTo(ctx, new goals.GoalNear(alert.pos.x, alert.pos.y, alert.pos.z, 6), { ms: 8000 })
    return
  }
  if (ctx.needsRecovery) {
    ctx.recovering = true
    try { return await recover(ctx) } finally { ctx.recovering = false }
  }
  if (await eat(ctx)) return
  if (await replenishFood(ctx)) return
  if (await storeItems(ctx)) return
  if (await takeSupplies(ctx)) return
  const drop = nearestDrop(ctx)
  if (drop) return collect(ctx, drop)
  if (await equipArmor(ctx)) return
  if (await maintainPickaxe(ctx)) return
  if (await gearUp(ctx)) return
  if (await smeltIron(ctx)) return
  if (await manageCane(ctx)) return
  if (await huntCow(ctx)) return
  if (await craftBooks(ctx)) return
  if (await buildBookshelves(ctx)) return
  if (await enchantGear(ctx)) return
  if (await plantSapling(ctx)) return

  if (await visitBase(ctx)) return

  const needWood = count(bot, isLog) < 4 && count(bot, isPlank) < 8
  if (needWood) {
    const tree = resourceScan(ctx, 'tree', () => findTree(ctx))
    if (tree) return chopTree(ctx, tree)
    // Travel to the surface only when wood is actually needed for tools.
    if (amount(bot, 'stick') < 4 && count(bot, isLog) === 0 && count(bot, isPlank) < 2 &&
        (ctx.underground || !hasPick(bot, 'stone') || underRoof(bot))) {
      if (underRoof(bot)) ctx.underground = true
      await seekSurface(ctx)
      return
    }
  }
  const stone = count(bot, n => STONE_MATS.has(n))
  if (hasPick(bot, 'wood') && stone < (hasPick(bot, 'stone') ? 16 : 3)) {
    const rock = resourceScan(ctx, 'stone', () => findStone(ctx))
    if (rock) return mineAt(ctx, rock)
  }
  if (hasPick(bot, 'stone')) {
    if (findItem(bot, tools('pickaxe', ['diamond', 'netherite'])) && amount(bot, 'obsidian') < 4) {
      const obs = resourceScan(ctx, 'obsidian', () => {
        const id = bot.registry.blocksByName.obsidian?.id
        if (id == null) return null
        return bot.findBlocks({ matching: id, maxDistance: 16, count: 24 }).find(p => !skipped(ctx, posKey(p)) && safeRock(bot, p))
      })
      if (obs) return mineAt(ctx, obs)
    }
    if (hasPick(bot, 'iron')) {
      const diamond = resourceScan(ctx, 'diamond', () => findOre(ctx, 'diamond'))
      if (diamond) return mineAt(ctx, diamond)
    }
    if (amount(bot, 'coal') + amount(bot, 'charcoal') < 8) {
      const coal = resourceScan(ctx, 'coal', () => findOre(ctx, 'coal'))
      if (coal) return mineAt(ctx, coal)
    }
    if (amount(bot, 'lapis_lazuli') < 12) {
      const lapis = resourceScan(ctx, 'lapis', () => findOre(ctx, 'lapis'))
      if (lapis) return mineAt(ctx, lapis)
    }
    const iron = resourceScan(ctx, 'iron', () => findOre(ctx, 'iron'))
    if (iron) return mineAt(ctx, iron)
    await searchUnderground(ctx)
    return
  }
  await exploreFrontier(ctx, { radius: ctx.underground ? 26 : CONFIG.exploreDistance })
}

// Abort timed-out decisions, and wait for the old task before starting another.
async function brain (ctx) {
  while (ctx.running) {
    if (!ctx.alive) { await sleep(500); continue }
    ctx.aborted = false
    let timer
    const task = step(ctx).then(() => null, err => err || new Error('unknown error'))
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), CONFIG.stepTimeoutMs) })
    const result = await Promise.race([task, timeout])
    clearTimeout(timer)
    ctx.abortSince = 0
    if (result === 'timeout') {
      ctx.aborted = true
      stopMovement(ctx)
      try { ctx.bot.stopDigging() } catch {}
      log(ctx.name, 'decision timed out; cancelling movement and digging')
      ctx.needsRecovery = true
      const settled = await Promise.race([task.then(() => true), sleep(8000).then(() => false)])
      if (!settled) {
        log(ctx.name, 'previous decision did not stop; resetting connection')
        try { ctx.bot.quit('unresponsive action') } catch {}
        return
      }
      ctx.failures++
    } else if (result) {
      if (ctx.aborted || !ctx.alive) continue
      ctx.failures++
      log(ctx.name, `task failed: ${result.stack || result.message || result}`)
      stopMovement(ctx)
      await sleep(1000)
    } else {
      ctx.failures = 0
    }
    if (ctx.failures >= 8) {
      log(ctx.name, 'too many consecutive failures, trying recovery')
      ctx.failures = 0
      if (ctx.alive && ctx.bot.entity) noteStuck(ctx, false)
      await sleep(3000)
    }
    await sleep(150)
  }
}

// ---------- connection ----------
// Paper 26.3+ kicks clients that never send tick_end, which some Mineflayer releases omit.
function patchTickEnd (bot) {
  const client = bot._client
  const write = client.write.bind(client)
  let builtIn = false
  client.write = (name, params) => {
    if (name === 'tick_end') builtIn = true
    write(name, params)
    if (!builtIn && (name === 'position' || name === 'position_look') && client.state === 'play') write('tick_end', {})
  }
}

function setupMovements (ctx) {
  const { bot } = ctx
  const moves = new Movements(bot)
  moves.canDig = true // which blocks may be broken is controlled by syncMovements
  moves.allowParkour = true
  moves.allowSprinting = true
  moves.allow1by1towers = true
  moves.dontCreateFlow = true
  moves.dontMineUnderFallingBlock = true
  moves.maxDropDown = 3
  // Blocks used for bridging and towering.
  moves.scafoldingBlocks = ['cobblestone', 'cobbled_deepslate', 'dirt', 'netherrack']
    .map(n => bot.registry.itemsByName[n]?.id).filter(id => id != null)
  ctx.protectedIds = new Set()
  for (const b of bot.registry.blocksArray) if (PROTECTED.test(b.name) || FORBIDDEN_LOGS.has(b.name)) ctx.protectedIds.add(b.id)
  ctx.needTool = bot.registry.blocksArray.filter(b => b.harvestTools)
  moves.blocksCantBreak = new Set(ctx.protectedIds)
  if (moves.blocksToAvoid) {
    for (const n of ['lava', 'fire', 'soul_fire', 'cactus', 'magma_block', 'sweet_berry_bush', 'campfire', 'soul_campfire', 'powder_snow', 'cobweb']) {
      const b = bot.registry.blocksByName[n]
      if (b) moves.blocksToAvoid.add(b.id)
    }
  }
  ctx.moves = moves
  bot.pathfinder.setMovements(moves)
  bot.pathfinder.thinkTimeout = 3000
  bot.pathfinder.tickTimeout = CONFIG.pathTickMs // bounded per search slice
  syncMovements(ctx)
}

let nextJoin = 0
const quickFails = new Map()
function scheduleJoin (name, delay = 0) {
  const at = Math.max(Date.now() + delay, nextJoin)
  nextJoin = at + CONFIG.joinGapMs
  setTimeout(() => createBot(name), at - Date.now())
}

function setupAutoLogin (bot, name, ctx) {
  let loggedIn = false
  let lastSent = 0
  let timer = null
  const send = () => {
    if (!ctx.running || loggedIn || Date.now() - lastSent < 8000) return
    const firstAttempt = lastSent === 0
    lastSent = Date.now()
    if (firstAttempt) ctx.authWaitUntil = lastSent + 5000
    try {
      bot.chat('/login ' + CONFIG.loginPassword)
      log(name, 'sent login command')
    } catch (err) { log(name, 'login command failed: ' + err.message) }
  }
  bot.once('spawn', () => { timer = setTimeout(send, 2000) })
  bot.on('messagestr', (message, position) => {
    if (position === 'chat' || loggedIn) return
    const msg = message.toLowerCase()
    if (/successfully logged in|successful login|login successful|logged-in due|already logged in|already logged|已成功登录|成功登录|已经登录|你已经登陆过/.test(msg)) {
      loggedIn = true
      ctx.authWaitUntil = 0
      return
    }
    if (/\/login|please log ?in|请登录|请输入密码/.test(msg)) {
      loggedIn = false
      if (timer) clearTimeout(timer)
      timer = setTimeout(send, Math.max(1000, 8000 - (Date.now() - lastSent)))
    }
  })
  bot.once('end', () => { if (timer) clearTimeout(timer) })
}

function createBot (name) {
  const bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    version: CONFIG.version,
    username: name,
    auth: 'offline',
    viewDistance: CONFIG.viewDistance
  })
  patchTickEnd(bot)
  bot.loadPlugin(pathfinder)
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const ctx = {
    bot,
    name,
    alive: false,
    running: true,
    spawned: false,
    aborted: false,
    skipped: new Map(),
    emptyScans: new Map(),
    visited: new Map(),
    authWaitUntil: Date.now() + 7000,
    heading: directions[Math.max(0, CONFIG.names.indexOf(name)) % 4],
    stuckEvents: [],
    recoveryLevel: 0,
    stuckAnchor: null,
    needsRecovery: false,
    underground: false,
    failures: 0,
    stairFails: 0,
    ascendFails: 0,
    roamFails: 0,
    actions: 0,
    seenActions: 0,
    smelting: null,
    anchor: null,
    bornAt: Date.now(),
    lastTick: Date.now(),
    lastProgress: Date.now()
  }
  controllers.add(ctx)
  setupCommands(ctx)
  setupAutoLogin(bot, name, ctx)

  ctx.connectTimer = setTimeout(() => {
    if (!ctx.spawned) { try { bot.end('connect timeout') } catch {} }
  }, 60000)

  bot.once('spawn', () => {
    ctx.spawned = true
    clearTimeout(ctx.connectTimer)
    ctx.anchor = bot.entity.position.clone()
    setupMovements(ctx)
    log(name, 'joined')
    brain(ctx)
    ctx.watchdog = setInterval(() => {
      if (!ctx.alive || !bot.entity) return
      const now = Date.now()
      const p = bot.entity.position
      if (now < ctx.authWaitUntil || p.distanceTo(ctx.anchor) >= 6 || ctx.actions !== ctx.seenActions) {
        ctx.anchor = p.clone()
        ctx.seenActions = ctx.actions
        ctx.lastProgress = now
      } else if (!ctx.recovering && now - ctx.lastProgress > CONFIG.idleStuckMs) {
        ctx.lastProgress = now
        if (!ctx.needsRecovery) {
          log(name, 'no progress for a minute; cancelling current movement and requesting recovery')
          noteStuck(ctx, false)
        }
        ctx.aborted = true
        stopMovement(ctx)
        try { bot.stopDigging() } catch {}
        if (!ctx.abortSince) ctx.abortSince = now
      }
      if (ctx.abortSince && now - ctx.abortSince > 20000 && !ctx.recovering) {
        log(name, 'unresponsive decision after cancellation; reconnecting')
        ctx.abortSince = 0
        try { bot.quit('unresponsive decision') } catch {}
      }
      if (now - ctx.lastTick > 30000 && now - (ctx.lastTickWarning || 0) > 60000) {
        ctx.lastTickWarning = now
        log(name, 'physics ticks absent; waiting for client physics to resume')
      }
    }, 2000)
  })
  bot.on('spawn', () => {
    ctx.alive = true
    ctx.aborted = false
    ctx.lastProgress = Date.now()
    if (bot.entity) ctx.anchor = bot.entity.position.clone()
  })
  bot.on('physicsTick', () => {
    ctx.lastTick = Date.now()
    // Hard guard: stop any dig that would be done without a tool able to harvest the block.
    const b = bot.targetDigBlock
    if (b && b.harvestTools && !(ctx.emergencyDigKey === posKey(b.position) && EMERGENCY_STONE.has(b.name)) && !b.canHarvest(bot.heldItem ? bot.heldItem.type : null)) {
      try { bot.stopDigging() } catch {}
      skip(ctx, posKey(b.position), 60000)
      ctx.toolSig = null
      syncMovements(ctx)
    }
  })
  bot.on('death', () => {
    ctx.alive = false
    ctx.aborted = true
    ctx.recoveryLevel = 0
    ctx.stuckEvents = []
    ctx.stuckAnchor = null
    ctx.abortSince = 0
    for (const key of recentEquipmentCrafts.keys()) if (key.startsWith(name + ':')) recentEquipmentCrafts.delete(key)
    try { bot.stopDigging() } catch {}
    ctx.furnacePos = null
    ctx.smelting = null
    ctx.needsRecovery = false
    stopMovement(ctx)
    log(name, 'died, respawning')
  })
  bot.on('kicked', reason => log(name, `kicked: ${JSON.stringify(reason)}`))
  bot.on('error', err => {
    log(name, `error: ${err.message}`)
    if (!ctx.spawned) setTimeout(() => { if (ctx.running) { try { bot.end('connection error') } catch {} } }, 3000)
  })
  bot.once('end', reason => {
    controllers.delete(ctx)
    ctx.running = false
    ctx.alive = false
    clearTimeout(ctx.connectTimer)
    clearInterval(ctx.watchdog)
    try { stopMovement(ctx) } catch {}
    for (const [key, owner] of squad.chestLocks) if (owner === name) squad.chestLocks.delete(key)
    for (const [key, owner] of squad.stations) if (owner === name) squad.stations.delete(key)
    const quick = Date.now() - ctx.bornAt < 30000
    const fails = quick ? (quickFails.get(name) || 0) + 1 : 0
    quickFails.set(name, fails)
    const delay = Math.min(10000 * 2 ** Math.min(fails, 4), 120000)
    log(name, `disconnected (${reason}), rejoining in ${Math.round(delay / 1000)}s`)
    scheduleJoin(name, delay)
  })
}

process.on('unhandledRejection', err => console.error('unhandled rejection:', err))
process.on('uncaughtException', err => console.error('uncaught exception:', err))

for (const name of CONFIG.names.slice(0, CONFIG.count)) scheduleJoin(name)
