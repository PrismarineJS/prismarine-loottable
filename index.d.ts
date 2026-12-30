export interface LootNumberProvider {
  type?: string
  min?: number
  max?: number
  value?: number
  n?: number
  p?: number
}

export interface LootEnchantedChance {
  type?: string
  base?: number
  per_level_above_first?: number
  [key: string]: any
}

export interface RawLootFunction {
  function: string
  conditions?: RawLootCondition[]
  [key: string]: any
}

export interface RawLootCondition {
  condition: string
  terms?: RawLootCondition[]
  term?: RawLootCondition
  [key: string]: any
}

export interface LootTableEntry {
  type: string
  name?: string
  weight?: number
  quality?: number
  children?: LootTableEntry[]
  functions?: RawLootFunction[]
  conditions?: RawLootCondition[]
  [key: string]: any
}

export interface LootTablePool {
  rolls: number | LootNumberProvider
  entries?: LootTableEntry[]
  functions?: RawLootFunction[]
  conditions?: RawLootCondition[]
  [key: string]: any
}

export interface LootTable {
  type?: string
  pools?: LootTablePool[]
  [key: string]: any
}

export class LootFunction {
  type: string
  onPool: boolean
  [key: string]: any

  constructor (type: string, onPool?: boolean)
}

export class LootCondition {
  type: string
  onPool: boolean
  terms?: LootCondition[]
  term?: LootCondition
  inverse?: boolean
  predicate?: Record<string, any>
  chance?: number
  looting_multiplier?: number
  unenchanted_chance?: number
  enchanted_chance?: LootEnchantedChance
  properties?: Record<string, string>
  [key: string]: any

  constructor (type: string, onPool?: boolean)

  isSilkTouch (): boolean
}

export class LootItemDrop {
  itemType: string
  minCount: number
  maxCount: number
  functions: LootFunction[]
  conditions: LootCondition[]
  weight: number
  quality: number
  poolIndex: number
  entryType: string
  siblings: LootItemDrop[]

  constructor (itemType: string)

  requiresSilkTouch (): boolean
  requiresNoSilkTouch (): boolean
  requiresPlayerKill (): boolean
  estimateDropChance (looting?: number, luck?: number): number
  getRequiredBlockAge (): number
  getStackSizeRange (fortune?: number, looting?: number): [number, number]
}

export function getPotentialDrops (lootTable: LootTable, mcVersion?: string): LootItemDrop[]

export function generateLoot (lootTable: LootTable, options?: Record<string, any>): any[]
