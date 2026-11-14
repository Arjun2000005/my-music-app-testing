#!/usr/bin/env npx tsx
import { readFileSync } from 'node:fs';
import { parseEnhancedLrc, parseAnyLrc } from '../src/main/backend/services/lyrics-v2/parsers/lrc.parser';

const fixture = readFileSync('__tests__/fixtures/enhanced.lrc', 'utf-8');
console.log('Fixture:');
console.log(fixture);
console.log('---');

const result = parseEnhancedLrc(fixture);
console.log('Result:');
console.log(JSON.stringify(result, null, 2));