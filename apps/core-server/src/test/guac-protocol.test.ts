// Guacamole instruction encoding/parsing: code-point lengths (Korean, emoji),
// streaming across arbitrary chunk boundaries, multiple instructions per chunk,
// and format errors.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeInstruction, GuacParser, GuacFormatError } from '../desktop/guac-protocol.js';

describe('encodeInstruction', () => {
  it('encodes plain ASCII opcode and args', () => {
    assert.equal(encodeInstruction('ready', 'abc'), '5.ready,3.abc;');
    assert.equal(encodeInstruction('size', '1024', '768', '96'), '4.size,4.1024,3.768,2.96;');
  });

  it('counts KOREAN characters as ONE code point, not two UTF-16 units', () => {
    // '한글' is 2 code points but 4 UTF-16 code units.
    assert.equal(encodeInstruction('error', '한글'), '5.error,2.한글;');
  });

  it('counts an emoji (surrogate pair) as ONE code point', () => {
    // '🙂' is U+1F642: 1 code point, 2 UTF-16 code units.
    assert.equal(encodeInstruction('ping', '🙂'), '4.ping,1.🙂;');
  });

  it('encodes an argumentless instruction', () => {
    assert.equal(encodeInstruction('audio'), '5.audio;');
  });

  it('encodes empty-string args', () => {
    assert.equal(encodeInstruction('connect', '', ''), '7.connect,0.,0.;');
  });
});

describe('GuacParser', () => {
  it('parses a single complete instruction', () => {
    const parser = new GuacParser();
    const out = parser.push('4.size,4.1024,3.768;');
    assert.equal(out.length, 1);
    assert.equal(out[0].opcode, 'size');
    assert.deepEqual(out[0].args, ['1024', '768']);
    assert.equal(out[0].raw, '4.size,4.1024,3.768;');
  });

  it('parses several instructions arriving in one chunk', () => {
    const parser = new GuacParser();
    const out = parser.push('4.size,3.800;5.audio;4.blob,3.xyz;');
    assert.equal(out.length, 3);
    assert.deepEqual(out.map((i) => i.opcode), ['size', 'audio', 'blob']);
  });

  it('assembles an instruction split across two chunks mid-value', () => {
    const parser = new GuacParser();
    assert.deepEqual(parser.push('4.si'), []);
    assert.deepEqual(parser.push('ze,3.8'), []);
    const out = parser.push('00;');
    assert.equal(out.length, 1);
    assert.equal(out[0].opcode, 'size');
    assert.deepEqual(out[0].args, ['800']);
  });

  it('assembles an instruction split inside the LENGTH digits', () => {
    const parser = new GuacParser();
    assert.deepEqual(parser.push('5'), []); // length digit not terminated yet
    const out = parser.push('.ready;');
    assert.equal(out.length, 1);
    assert.equal(out[0].opcode, 'ready');
  });

  it('reassembles a value split inside a surrogate pair', () => {
    // '🙂' = U+1F642 = high surrogate D83D + low surrogate DE42; a TCP chunk may
    // split between them even though the length counts code points.
    const parser = new GuacParser();
    assert.deepEqual(parser.push('4.ping,1.\uD83D'), []);
    const out = parser.push('\uDE42;');
    assert.equal(out.length, 1);
    assert.equal(out[0].args[0], '🙂');
  });

  it('reassembles a value split inside a multi-byte Korean character', () => {
    const parser = new GuacParser();
    assert.deepEqual(parser.push('5.error,2.한'), []);
    const out = parser.push('글;');
    assert.equal(out.length, 1);
    assert.equal(out[0].opcode, 'error');
    assert.equal(out[0].args[0], '한글');
  });

  it('keeps a trailing partial instruction buffered between pushes', () => {
    const parser = new GuacParser();
    assert.deepEqual(parser.push('4.blob,3.xy'), []); // value incomplete (2 of 3)
    const out = parser.push('z;3.end;');
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((i) => i.opcode), ['blob', 'end']);
    assert.deepEqual(parser.push(''), []);
  });

  it('throws on a missing dot after the length', () => {
    const parser = new GuacParser();
    assert.throws(() => parser.push('4size,3.800;'), GuacFormatError);
  });

  it('throws when a chunk starts with a non-digit', () => {
    const parser = new GuacParser();
    assert.throws(() => parser.push('x.4.size;'), GuacFormatError);
  });

  it('throws on a wrong separator inside the instruction', () => {
    const parser = new GuacParser();
    assert.throws(() => parser.push('4.size|3.800;'), GuacFormatError);
  });

  it('round-trips Korean and emoji through encode + parse', () => {
    const raw = encodeInstruction('error', '연결 실패 🙂', '513');
    const out = new GuacParser().push(raw);
    assert.equal(out.length, 1);
    assert.equal(out[0].opcode, 'error');
    assert.deepEqual(out[0].args, ['연결 실패 🙂', '513']);
    assert.equal(out[0].raw, raw);
  });
});
