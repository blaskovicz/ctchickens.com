import { describe, it, expect } from 'vitest';
import { dedupeTags, hasTag, normalizeTag, suggestTags, summarizeTags } from '../useTags';
import type { Breeder } from '../../types';

const member = (id: string, tags?: string[]) => ({ id, name: id, tags } as Breeder);

describe('useTags', () => {
  it('treats different spellings of a tag as the same', () => {
    expect(normalizeTag('  #Hatching   Eggs ')).toBe('hatching eggs');
    expect(normalizeTag(undefined)).toBe('');
  });

  it('drops blank, repeated and non-string tags', () => {
    expect(dedupeTags(['Duck', 'duck ', '', '  ', 'Feed', null])).toEqual(['Duck', 'Feed']);
    expect(dedupeTags(undefined)).toEqual([]);
  });

  it('matches whole tags only', () => {
    expect(hasTag(member('a', ['Duck']), 'duck')).toBe(true);
    expect(hasTag(member('a', ['Duck Feed']), 'duck')).toBe(false);
    expect(hasTag(member('a'), 'duck')).toBe(false);
  });

  it('ranks tags by member count and shows the most used spelling', () => {
    const all = summarizeTags([
      member('a', ['duck', 'Feed']),
      member('b', ['Duck', 'Duck']),
      member('c', ['Duck'])
    ]);
    expect(all).toEqual([
      { key: 'duck', label: 'Duck', count: 3 },
      { key: 'feed', label: 'Feed', count: 1 }
    ]);
  });

  it('suggests unused tags, with matches at the start first', () => {
    const all = summarizeTags([member('a', ['chick feed', 'feed', 'feeders', 'duck'])]);
    expect(suggestTags(all, 'FEED', []).map(t => t.key)).toEqual(['feed', 'feeders', 'chick feed']);
    expect(suggestTags(all, 'feed', ['Feed']).map(t => t.key)).toEqual(['feeders', 'chick feed']);
    expect(suggestTags(all, '', [], 2)).toHaveLength(2);
  });
});
