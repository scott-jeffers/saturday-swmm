import { describe, expect, it } from 'vitest'
import { requestGraph, subscribeGraphRequests } from './graphRequest'

describe('graph requests', () => {
  it('keeps a request made before the map page listens', () => {
    requestGraph('node:J1')
    const got: string[][] = []
    const off = subscribeGraphRequests((k) => got.push(k))
    expect(got).toEqual([['node:J1']])
    requestGraph('link:C1')
    expect(got).toEqual([['node:J1'], ['link:C1']])
    off()
  })
})
