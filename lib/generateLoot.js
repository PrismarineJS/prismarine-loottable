function randInt (rng, min, max) {
  const lo = Math.ceil(min)
  const hi = Math.floor(max)
  if (hi <= lo) return lo
  return lo + Math.floor(rng() * (hi - lo + 1))
}

function binomialSample (n, p, rng) {
  const trials = Math.max(0, Math.round(n))
  const prob = Math.max(0, Math.min(1, p))
  let successes = 0
  for (let i = 0; i < trials; i++) {
    if (rng() < prob) successes++
  }
  return successes
}

function resolveIntProvider (provider, rng, fallback = 0) {
  if (provider === undefined || provider === null) return fallback
  if (typeof provider === 'number') return Math.round(provider)
  if (typeof provider === 'object') {
    if (provider.type === 'minecraft:binomial') {
      const n = resolveIntProvider(provider.n, rng, 0)
      const p = resolveFloatProvider(provider.p, rng, 0)
      return binomialSample(n, p, rng)
    }
    if (provider.value !== undefined) {
      return resolveIntProvider(provider.value, rng, fallback)
    }
    if (provider.min !== undefined || provider.max !== undefined) {
      const lo = resolveIntProvider(provider.min, rng, 0)
      const hi = resolveIntProvider(provider.max, rng, lo)
      return randInt(rng, lo, hi)
    }
  }
  return fallback
}

function resolveFloatProvider (provider, rng, fallback = 0) {
  if (provider === undefined || provider === null) return fallback
  if (typeof provider === 'number') return provider
  if (typeof provider === 'object') {
    if (provider.type === 'minecraft:binomial') {
      return binomialSample(
        resolveIntProvider(provider.n, rng, 0),
        resolveFloatProvider(provider.p, rng, 0),
        rng
      )
    }
    if (provider.value !== undefined) {
      return resolveFloatProvider(provider.value, rng, fallback)
    }
    if (provider.min !== undefined || provider.max !== undefined) {
      const lo = resolveFloatProvider(provider.min, rng, 0)
      const hi = resolveFloatProvider(provider.max, rng, lo)
      if (hi <= lo) return lo
      return lo + rng() * (hi - lo)
    }
  }
  return fallback
}

function stripNamespace (id) {
  return typeof id === 'string' ? id.replace(/^minecraft:/, '') : ''
}

function getEnchantmentLevel (enchantmentId, ctx) {
  const key = stripNamespace(enchantmentId)
  if (ctx.enchantments && typeof ctx.enchantments === 'object') {
    if (typeof ctx.enchantments[enchantmentId] === 'number') return ctx.enchantments[enchantmentId]
    if (typeof ctx.enchantments[key] === 'number') return ctx.enchantments[key]
  }
  if (key === 'silk_touch') return ctx.silkTouch ? 1 : 0
  if (key === 'fortune') return ctx.fortune
  if (key === 'looting') return ctx.looting
  return 0
}

function matchesLevelBounds (level, levelsSpec) {
  if (levelsSpec === undefined || levelsSpec === null) return level >= 1
  if (typeof levelsSpec === 'number') return level === levelsSpec
  if (typeof levelsSpec === 'object') {
    if (typeof levelsSpec.min === 'number' && level < levelsSpec.min) return false
    if (typeof levelsSpec.max === 'number' && level > levelsSpec.max) return false
  }
  return true
}

function evaluateMatchTool (predicate, ctx) {
  if (!predicate || typeof predicate !== 'object') return true

  if (predicate.items !== undefined && ctx.tool !== undefined) {
    const toolName = typeof ctx.tool === 'string' ? ctx.tool : (ctx.tool && ctx.tool.name)
    if (toolName) {
      const allowed = [].concat(predicate.items).map(stripNamespace)
      if (!allowed.includes(stripNamespace(toolName))) return false
    }
  }

  const enchList = predicate.enchantments ||
    (predicate.predicates && predicate.predicates['minecraft:enchantments']) ||
    []

  for (const entry of enchList) {
    const names = [].concat(entry.enchantment ?? entry.enchantments ?? [])
    if (names.length === 0) continue
    const matched = names.some(name => matchesLevelBounds(getEnchantmentLevel(name, ctx), entry.levels))
    if (!matched) return false
  }

  return true
}

function evaluateCondition (condition, ctx, rng) {
  if (!condition || typeof condition !== 'object') return true
  const type = condition.condition || condition.type

  switch (type) {
    case 'minecraft:inverted':
      return !evaluateCondition(condition.term, ctx, rng)

    case 'minecraft:alternative':
    case 'minecraft:any_of':
      return (condition.terms || []).some(term => evaluateCondition(term, ctx, rng))

    case 'minecraft:all_of':
      return (condition.terms || []).every(term => evaluateCondition(term, ctx, rng))

    case 'minecraft:random_chance':
      return rng() < resolveFloatProvider(condition.chance, rng, 1)

    case 'minecraft:random_chance_with_looting': {
      const base = resolveFloatProvider(condition.chance, rng, 0)
      const mult = resolveFloatProvider(condition.looting_multiplier, rng, 0)
      return rng() < (base + mult * ctx.looting)
    }

    case 'minecraft:random_chance_with_enchanted_bonus': {
      const unenchanted = typeof condition.unenchanted_chance === 'number'
        ? condition.unenchanted_chance
        : (typeof condition.chance === 'number' ? condition.chance : 1)
      let chance = unenchanted
      if (ctx.looting > 0 && condition.enchanted_chance !== undefined) {
        const bonus = condition.enchanted_chance
        if (typeof bonus === 'number') {
          chance = bonus
        } else if (bonus && typeof bonus === 'object') {
          if (bonus.type === 'minecraft:linear') {
            chance = (bonus.base ?? unenchanted) + (bonus.per_level_above_first ?? 0) * (ctx.looting - 1)
          } else if (typeof bonus.value === 'number') {
            chance = bonus.value
          }
        }
      }
      return rng() < chance
    }

    case 'minecraft:killed_by_player':
      return condition.inverse ? !ctx.killedByPlayer : Boolean(ctx.killedByPlayer)

    case 'minecraft:survives_explosion':
      if (ctx.explosionRadius > 0) {
        return rng() < (1 / ctx.explosionRadius)
      }
      return true

    case 'minecraft:match_tool':
      return evaluateMatchTool(condition.predicate, ctx)

    case 'minecraft:table_bonus': {
      const chances = Array.isArray(condition.chances) ? condition.chances : []
      if (chances.length === 0) return true
      const level = Math.max(0, getEnchantmentLevel(condition.enchantment, ctx))
      const chance = chances[Math.min(level, chances.length - 1)]
      return rng() < chance
    }

    case 'minecraft:block_state_property': {
      if (!condition.properties || typeof condition.properties !== 'object') return true
      if (!ctx.blockProperties) return true
      for (const [prop, expected] of Object.entries(condition.properties)) {
        const actual = ctx.blockProperties[prop]
        if (actual === undefined || String(actual) !== String(expected)) return false
      }
      return true
    }

    case 'minecraft:weather_check': {
      if (typeof condition.raining === 'boolean' && typeof ctx.raining === 'boolean') {
        if (condition.raining !== ctx.raining) return false
      }
      if (typeof condition.thundering === 'boolean' && typeof ctx.thundering === 'boolean') {
        if (condition.thundering !== ctx.thundering) return false
      }
      return true
    }

    default:
      return !ctx.strictConditions
  }
}

function evaluateConditions (conditions, ctx, rng) {
  if (!Array.isArray(conditions) || conditions.length === 0) return true
  for (const cond of conditions) {
    if (!evaluateCondition(cond, ctx, rng)) return false
  }
  return true
}

function computeEffectiveWeight (entry, luck) {
  const baseWeight = entry.weight !== undefined ? entry.weight : 1
  const quality = entry.quality !== undefined ? entry.quality : 0
  return Math.max(0, Math.floor(baseWeight + (quality * luck)))
}

function collectCandidates (entry, ctx, rng, inheritedFunctions = []) {
  if (!entry || typeof entry !== 'object') return { matched: false, candidates: [] }
  if (!evaluateConditions(entry.conditions, ctx, rng)) {
    return { matched: false, candidates: [] }
  }

  const combinedFunctions = entry.functions && entry.functions.length > 0
    ? inheritedFunctions.concat(entry.functions)
    : inheritedFunctions

  switch (entry.type) {
    case 'minecraft:item':
    case 'minecraft:empty':
    case 'minecraft:loot_table':
      return {
        matched: true,
        candidates: [{
          entry,
          weight: computeEffectiveWeight(entry, ctx.luck),
          functions: combinedFunctions
        }]
      }

    case 'minecraft:group': {
      const candidates = []
      for (const child of entry.children || []) {
        const res = collectCandidates(child, ctx, rng, combinedFunctions)
        if (res.matched) candidates.push(...res.candidates)
      }
      return { matched: true, candidates }
    }

    case 'minecraft:alternatives': {
      for (const child of entry.children || []) {
        const res = collectCandidates(child, ctx, rng, combinedFunctions)
        if (res.matched && res.candidates.length > 0) {
          return { matched: true, candidates: res.candidates }
        }
      }
      return { matched: false, candidates: [] }
    }

    case 'minecraft:sequence': {
      const candidates = []
      for (const child of entry.children || []) {
        const res = collectCandidates(child, ctx, rng, combinedFunctions)
        if (!res.matched) break
        candidates.push(...res.candidates)
      }
      return { matched: candidates.length > 0, candidates }
    }

    default:
      return { matched: false, candidates: [] }
  }
}

function applyLootFunction (drop, func, ctx, rng) {
  if (!func || typeof func !== 'object') return
  if (!evaluateConditions(func.conditions, ctx, rng)) return

  const type = func.function || func.type
  switch (type) {
    case 'minecraft:set_count': {
      let value
      if (typeof func.count === 'number') {
        value = Math.round(func.count)
      } else if (func.uniform) {
        value = randInt(rng, func.uniform.min, func.uniform.max)
      } else if (func.binomial) {
        value = binomialSample(func.binomial.n, func.binomial.p ?? 0.5, rng)
      } else if (func.count && typeof func.count === 'object') {
        value = resolveIntProvider(func.count, rng, drop.count)
      }
      if (value !== undefined) {
        drop.count = func.add ? (drop.count + value) : value
      }
      break
    }

    case 'minecraft:looting_enchant':
    case 'minecraft:enchanted_count_increase': {
      if (ctx.looting > 0) {
        let perLevel
        if (typeof func.count === 'number') {
          perLevel = func.count * ctx.looting
        } else if (func.count && typeof func.count === 'object') {
          const lo = resolveFloatProvider(func.count.min ?? func.count.value, rng, 0) * ctx.looting
          const hi = resolveFloatProvider(func.count.max ?? func.count.value, rng, lo) * ctx.looting
          perLevel = lo + rng() * Math.max(0, hi - lo)
        } else {
          perLevel = 0
        }
        drop.count += Math.round(perLevel)
        if (typeof func.limit === 'number' && func.limit > 0) {
          drop.count = Math.min(drop.count, func.limit)
        }
      }
      break
    }

    case 'minecraft:apply_bonus': {
      const level = Math.max(0, getEnchantmentLevel(func.enchantment, ctx))
      const params = func.parameters || {}
      if (func.formula === 'minecraft:ore_drops') {
        if (level > 0) {
          const bonus = Math.max(0, randInt(rng, 0, level + 1) - 1)
          drop.count *= (bonus + 1)
        }
      } else if (func.formula === 'minecraft:uniform_bonus_count') {
        const mult = typeof params.bonusMultiplier === 'number' ? params.bonusMultiplier : 1
        if (level > 0) {
          drop.count += randInt(rng, 0, mult * level)
        }
      } else if (func.formula === 'minecraft:binomial_with_bonus_count') {
        const extra = typeof params.extra === 'number' ? params.extra : 0
        const prob = typeof params.probability === 'number' ? params.probability : 0
        drop.count += binomialSample(extra + level, prob, rng)
      }
      break
    }

    case 'minecraft:limit_count': {
      if (typeof func.limit === 'number') {
        drop.count = Math.min(drop.count, func.limit)
      } else if (func.limit && typeof func.limit === 'object') {
        if (typeof func.limit.min === 'number') drop.count = Math.max(drop.count, func.limit.min)
        if (typeof func.limit.max === 'number') drop.count = Math.min(drop.count, func.limit.max)
      }
      break
    }

    case 'minecraft:explosion_decay': {
      if (ctx.explosionRadius > 0 && drop.count > 0) {
        let surviving = 0
        const prob = 1 / ctx.explosionRadius
        for (let i = 0; i < drop.count; i++) {
          if (rng() < prob) surviving++
        }
        drop.count = surviving
      }
      break
    }

    case 'minecraft:set_damage': {
      const dmg = resolveFloatProvider(func.damage, rng, 0)
      const next = func.add && typeof drop.damage === 'number' ? (drop.damage + dmg) : dmg
      drop.damage = Math.max(0, Math.min(1, next))
      break
    }

    case 'minecraft:set_nbt': {
      if (func.tag !== undefined) drop.nbt = func.tag
      break
    }
  }
}

function formatDrop (drop, options) {
  if (typeof options.createItem === 'function') {
    return options.createItem(drop)
  }
  if (typeof options.Item === 'function' && options.mcData && options.mcData.itemsByName) {
    const def = options.mcData.itemsByName[stripNamespace(drop.itemType)]
    if (def) {
      const item = new options.Item(def.id, drop.count)
      if (drop.nbt !== undefined) item.nbt = drop.nbt
      return item
    }
  }
  const out = {
    itemType: drop.itemType,
    count: drop.count
  }
  if (drop.damage !== undefined) out.damage = drop.damage
  if (drop.nbt !== undefined) out.nbt = drop.nbt
  return out
}

function generateRawDrops (lootTable, ctx, rng, depth = 0) {
  if (!lootTable || typeof lootTable !== 'object' || depth > 16) return []

  const results = []
  const tableFunctions = Array.isArray(lootTable.functions) ? lootTable.functions : []

  for (const pool of lootTable.pools || []) {
    if (!evaluateConditions(pool.conditions, ctx, rng)) continue

    const baseRolls = resolveIntProvider(pool.rolls !== undefined ? pool.rolls : 1, rng, 1)
    const bonusRolls = pool.bonus_rolls !== undefined
      ? Math.floor(resolveFloatProvider(pool.bonus_rolls, rng, 0) * ctx.luck)
      : 0
    const totalRolls = Math.max(0, baseRolls + bonusRolls)
    const poolFunctions = Array.isArray(pool.functions) ? pool.functions : []

    for (let r = 0; r < totalRolls; r++) {
      const candidates = []
      for (const entry of pool.entries || []) {
        const res = collectCandidates(entry, ctx, rng)
        if (res.matched) {
          for (const cand of res.candidates) {
            if (cand.weight > 0) candidates.push(cand)
          }
        }
      }

      let totalWeight = 0
      for (const cand of candidates) totalWeight += cand.weight
      if (totalWeight <= 0) continue

      let ticket = Math.floor(rng() * totalWeight)
      let chosen = candidates[candidates.length - 1]
      for (const cand of candidates) {
        if (ticket < cand.weight) {
          chosen = cand
          break
        }
        ticket -= cand.weight
      }

      if (chosen.entry.type === 'minecraft:empty') continue

      if (chosen.entry.type === 'minecraft:loot_table') {
        const subRef = chosen.entry.value !== undefined ? chosen.entry.value : chosen.entry.name
        const subTable = (subRef && typeof subRef === 'object')
          ? subRef
          : (ctx.tables && typeof subRef === 'string' ? (ctx.tables[subRef] || ctx.tables[stripNamespace(subRef)]) : null)
        if (subTable) {
          const subDrops = generateRawDrops(subTable, ctx, rng, depth + 1)
          for (const subDrop of subDrops) {
            for (const fn of chosen.functions) applyLootFunction(subDrop, fn, ctx, rng)
            for (const fn of poolFunctions) applyLootFunction(subDrop, fn, ctx, rng)
            for (const fn of tableFunctions) applyLootFunction(subDrop, fn, ctx, rng)
            if (subDrop.count > 0) results.push(subDrop)
          }
        }
        continue
      }

      const drop = {
        itemType: chosen.entry.name,
        count: 1
      }
      for (const fn of chosen.functions) applyLootFunction(drop, fn, ctx, rng)
      for (const fn of poolFunctions) applyLootFunction(drop, fn, ctx, rng)
      for (const fn of tableFunctions) applyLootFunction(drop, fn, ctx, rng)

      if (drop.count > 0) {
        results.push(drop)
      }
    }
  }

  return results
}

function generateLoot (lootTable, options = {}) {
  const opts = options || {}
  const rng = typeof opts.random === 'function' ? opts.random : Math.random
  const blockProperties = opts.blockProperties
    ? Object.assign({}, opts.blockProperties)
    : (opts.age !== undefined ? { age: String(opts.age) } : null)

  const ctx = {
    fortune: typeof opts.fortune === 'number' ? opts.fortune : 0,
    looting: typeof opts.looting === 'number' ? opts.looting : 0,
    luck: typeof opts.luck === 'number' ? opts.luck : 0,
    silkTouch: Boolean(opts.silkTouch),
    killedByPlayer: Boolean(opts.killedByPlayer),
    explosionRadius: typeof opts.explosionRadius === 'number' ? opts.explosionRadius : 0,
    blockProperties,
    raining: opts.raining,
    thundering: opts.thundering,
    enchantments: opts.enchantments,
    tool: opts.tool,
    tables: opts.tables,
    strictConditions: Boolean(opts.strictConditions)
  }

  const rawDrops = generateRawDrops(lootTable, ctx, rng, 0)
  return rawDrops.map(drop => formatDrop(drop, opts))
}

module.exports = generateLoot
