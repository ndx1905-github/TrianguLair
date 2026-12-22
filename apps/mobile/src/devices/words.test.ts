import { describe, expect, it } from 'vitest';

import { cleanWordText, looksPasted, wordsFromText } from './words';

const six = 'abandon ability able about above absent';

describe('pasted word codes', () => {
  it('drops list numbers in any form', () => {
    expect(cleanWordText('1. abandon\n2. ability\n3. able\n4. about\n5. above\n6. absent')).toBe(six);
    expect(cleanWordText('1) abandon 2) ability 3) able 4) about 5) above 6) absent')).toBe(six);
    expect(cleanWordText('1- abandon 2-ability 3.able (4) about 05. above 6:absent')).toBe(six);
    expect(cleanWordText('1\nabandon\n2\nability\n3\nable\n4\nabout\n5\nabove\n6\nabsent')).toBe(six);
  });
  it('drops bullets, commas and extra spaces', () => {
    expect(cleanWordText('• abandon\n- ability\n* able\n· about\n– above\n— absent')).toBe(six);
    expect(cleanWordText('  abandon,ability ;  able,\tabout\r\n\n above   absent  ')).toBe(six);
  });
  it('lowercases and keeps hyphen-separated 4-letter prefixes as words', () => {
    expect(cleanWordText('ABANDON Ability ABLE about Above ABSENT')).toBe(six);
    expect(wordsFromText('aban-abil-able-abou-abov-abse')).toEqual(['aban', 'abil', 'able', 'abou', 'abov', 'abse']);
  });
  it('keeps a plain phrase as is', () => {
    expect(cleanWordText(six)).toBe(six);
    expect(cleanWordText('')).toBe('');
  });
  it('tells a paste from typing', () => {
    expect(looksPasted('', six)).toBe(true);
    expect(looksPasted('aban', 'aband')).toBe(false);
    expect(looksPasted('abandon', 'abandon ')).toBe(false);
    expect(looksPasted('abandon', 'abandon\n')).toBe(true);
  });
});
