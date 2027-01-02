/* eslint-env mocha */
const assert = require('assert')
const { generateLoot } = require('prismarine-loottable')

function sequenceRng (values) {
  let idx = 0
  return () => {
    const v = values[idx % values.length]
    idx++
    return v
  }
}

describe('generateLoot', () => {
  it('returns an empty array for empty or missing pools', () => {
    assert.deepStrictEqual(generateLoot(null), [])
    assert.deepStrictEqual(generateLoot({}), [])
    assert.deepStrictEqual(generateLoot({ pools: [] }), [])
  })

  it('rolls weighted pool entries with luck quality and set_count providers', () => {
    const table = {
      pools: [{
        rolls: { type: 'minecraft:constant', value: 2 },
        bonus_rolls: 1,
        entries: [
          {
            type: 'minecraft:item',
            name: 'minecraft:apple',
            weight: 1,
            quality: 0,
            functions: [{ function: 'minecraft:set_count', count: 2 }]
          },
          {
            type: 'minecraft:item',
            name: 'minecraft:golden_apple',
            weight: 1,
            quality: 2,
            functions: [{ function: 'minecraft:set_count', count: { type: 'minecraft:uniform', min: 3, max: 5 } }]
          }
        ]
      }]
    }

    // With luck = 1: apple weight = 1, golden_apple weight = floor(1 + 2*1) = 3 (total 4).
    // base rolls = 2, bonus rolls = floor(1 * 1) = 1 -> 3 total rolls.
    const rng = sequenceRng([0.0, 0.5, 0.5, 0.99, 0.99])
    const loot = generateLoot(table, { luck: 1, random: rng })
    assert.deepStrictEqual(loot, [
      { itemType: 'minecraft:apple', count: 2 },
      { itemType: 'minecraft:golden_apple', count: 4 },
      { itemType: 'minecraft:golden_apple', count: 5 }
    ])
  })

  it('evaluates silk_touch alternatives and fortune ore_drops accurately', () => {
    const diamondOreTable = {
      pools: [{
        rolls: 1,
        entries: [{
          type: 'minecraft:alternatives',
          children: [
            {
              type: 'minecraft:item',
              name: 'minecraft:diamond_ore',
              conditions: [{
                condition: 'minecraft:match_tool',
                predicate: {
                  predicates: {
                    'minecraft:enchantments': [{ enchantments: 'minecraft:silk_touch', levels: { min: 1 } }]
                  }
                }
              }]
            },
            {
              type: 'minecraft:item',
              name: 'minecraft:diamond',
              functions: [
                { function: 'minecraft:apply_bonus', enchantment: 'minecraft:fortune', formula: 'minecraft:ore_drops' },
                { function: 'minecraft:explosion_decay' }
              ]
            }
          ]
        }]
      }]
    }

    assert.deepStrictEqual(
      generateLoot(diamondOreTable, { silkTouch: true, fortune: 3, random: () => 0.99 }),
      [{ itemType: 'minecraft:diamond_ore', count: 1 }]
    )

    // Fortune III with rng = 0.99 selects max roll (bonus = 3 -> multiplier 4).
    assert.deepStrictEqual(
      generateLoot(diamondOreTable, { silkTouch: false, fortune: 3, random: () => 0.99 }),
      [{ itemType: 'minecraft:diamond', count: 4 }]
    )
  })

  it('handles killed_by_player, looting_enchant, additive set_count, and limit_count', () => {
    const mobTable = {
      pools: [
        {
          rolls: 1,
          entries: [{
            type: 'minecraft:item',
            name: 'minecraft:rotten_flesh',
            functions: [
              { function: 'minecraft:set_count', count: 2 },
              { function: 'minecraft:set_count', add: true, count: 1 },
              { function: 'minecraft:looting_enchant', count: 1, limit: 5 }
            ]
          }]
        },
        {
          rolls: 1,
          conditions: [
            { condition: 'minecraft:killed_by_player' },
            { condition: 'minecraft:random_chance_with_looting', chance: 0.025, looting_multiplier: 0.01 }
          ],
          entries: [{ type: 'minecraft:item', name: 'minecraft:iron_ingot' }]
        }
      ]
    }

    assert.deepStrictEqual(
      generateLoot(mobTable, { killedByPlayer: false, looting: 3, random: () => 0.01 }),
      [{ itemType: 'minecraft:rotten_flesh', count: 5 }]
    )

    assert.deepStrictEqual(
      generateLoot(mobTable, { killedByPlayer: true, looting: 3, random: () => 0.05 }),
      [
        { itemType: 'minecraft:rotten_flesh', count: 5 },
        { itemType: 'minecraft:iron_ingot', count: 1 }
      ]
    )
  })

  it('filters drops to zero on explosion_decay or negative counts and supports block_state_property and custom Item constructor', () => {
    const cropTable = {
      pools: [
        {
          rolls: 1,
          entries: [{
            type: 'minecraft:item',
            name: 'minecraft:wheat',
            conditions: [{
              condition: 'minecraft:block_state_property',
              block: 'minecraft:wheat',
              properties: { age: '7' }
            }]
          }]
        },
        {
          rolls: 1,
          entries: [{
            type: 'minecraft:item',
            name: 'minecraft:wheat_seeds',
            functions: [
              {
                function: 'minecraft:apply_bonus',
                enchantment: 'minecraft:fortune',
                formula: 'minecraft:binomial_with_bonus_count',
                parameters: { extra: 3, probability: 0.5714286 }
              },
              { function: 'minecraft:explosion_decay' }
            ]
          }]
        }
      ]
    }

    function FakeItem (id, count) {
      this.type = id
      this.count = count
    }
    const mcData = {
      itemsByName: {
        wheat: { id: 296 },
        wheat_seeds: { id: 295 }
      }
    }

    const unripeExploded = generateLoot(cropTable, {
      blockProperties: { age: '4' },
      explosionRadius: 4,
      random: () => 0.9,
      Item: FakeItem,
      mcData
    })
    assert.deepStrictEqual(unripeExploded, [])

    const ripeDrops = generateLoot(cropTable, {
      blockProperties: { age: 7 },
      fortune: 0,
      random: () => 0.1,
      Item: FakeItem,
      mcData
    })
    assert.strictEqual(ripeDrops.length, 2)
    assert.ok(ripeDrops[0] instanceof FakeItem)
    assert.strictEqual(ripeDrops[0].type, 296)
    assert.strictEqual(ripeDrops[0].count, 1)
    assert.strictEqual(ripeDrops[1].type, 295)
    assert.strictEqual(ripeDrops[1].count, 4)
  })

  it('supports sequence entries, empty entries, and nested loot_table references', () => {
    const subTable = {
      pools: [{
        rolls: 1,
        entries: [{ type: 'minecraft:item', name: 'minecraft:emerald' }]
      }]
    }
    const parentTable = {
      pools: [
        {
          rolls: 1,
          entries: [{ type: 'minecraft:empty', weight: 1 }]
        },
        {
          rolls: 1,
          entries: [{
            type: 'minecraft:sequence',
            children: [
              { type: 'minecraft:loot_table', name: 'minecraft:chests/sub' },
              {
                type: 'minecraft:item',
                name: 'minecraft:stick',
                conditions: [{ condition: 'minecraft:random_chance', chance: 0 }]
              },
              { type: 'minecraft:item', name: 'minecraft:diamond' }
            ]
          }]
        }
      ]
    }

    const drops = generateLoot(parentTable, {
      tables: { 'minecraft:chests/sub': subTable },
      random: () => 0
    })
    assert.deepStrictEqual(drops, [{ itemType: 'minecraft:emerald', count: 1 }])
  })
})
