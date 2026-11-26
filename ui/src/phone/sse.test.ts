import { describe, expect, it } from 'vitest'
import { sseParser } from './sse'

function read(chunks: string[]): string[] {
  const events: string[] = []
  const parse = sseParser((data) => events.push(data))
  for (const chunk of chunks) parse(chunk)
  return events
}

describe('sseParser', () => {
  it('reads one event per blank line', () => {
    expect(read(['data: {"type":"game","running":true}\n\ndata: {"type":"units","mph":false}\n\n'])).toEqual([
      '{"type":"game","running":true}',
      '{"type":"units","mph":false}',
    ])
  })

  it('joins an event cut across chunks, anywhere', () => {
    const text = 'data: {"a":1}\n\ndata: {"b":2}\n\n'
    for (let cut = 1; cut < text.length; cut++) {
      expect(read([text.slice(0, cut), text.slice(cut)])).toEqual(['{"a":1}', '{"b":2}'])
    }
  })

  it('skips comments, and reads CRLF streams cut between CR and LF', () => {
    expect(read([': keep-alive\r\n\r\ndata: x\r', '\n\r\n'])).toEqual(['x'])
  })

  it('joins several data lines with a newline, and takes data without its space', () => {
    expect(read(['data:one\ndata: two\n\n'])).toEqual(['one\ntwo'])
  })

  it('waits for the end of an event', () => {
    expect(read(['data: half'])).toEqual([])
  })
})
