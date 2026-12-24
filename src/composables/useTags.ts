import type { Breeder } from '../types';

export interface TagSummary {
  key: string;   // normalized form, used for matching and in the URL
  label: string; // spelling most members use
  count: number; // number of members with this tag
}

export const MAX_TAG_LENGTH = 40;

// Tags are free-form, so "Duck", " duck " and "#duck" must all count as the same tag.
export const normalizeTag = (tag: unknown): string =>
  typeof tag === 'string' ? tag.trim().replace(/^#+\s*/, '').replace(/\s+/g, ' ').toLowerCase() : '';

// Drops blanks and repeats, keeping each tag's first spelling.
export const dedupeTags = (tags: unknown): string[] => {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  return tags.filter((tag): tag is string => {
    const key = normalizeTag(tag);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(tag => tag.trim());
};

export const hasTag = (breeder: Breeder, tag: string): boolean => {
  const key = normalizeTag(tag);
  return (breeder.tags ?? []).some(t => normalizeTag(t) === key);
};

// Every tag in use, most common first.
export const summarizeTags = (breeders: Breeder[]): TagSummary[] => {
  const spellings = new Map<string, Map<string, number>>();
  for (const breeder of breeders) {
    for (const tag of dedupeTags(breeder.tags)) {
      const key = normalizeTag(tag);
      const counts = spellings.get(key) ?? new Map<string, number>();
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
      spellings.set(key, counts);
    }
  }
  return [...spellings].map(([key, counts]) => ({
    key,
    label: [...counts].sort((a, b) => b[1] - a[1])[0]![0],
    count: [...counts.values()].reduce((sum, n) => sum + n, 0)
  })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
};

// Existing tags to offer while typing. Matches at the start of the tag come first.
export const suggestTags = (all: TagSummary[], input: string, selected: string[], limit = 8): TagSummary[] => {
  const term = normalizeTag(input);
  const taken = new Set(selected.map(normalizeTag));
  const matches = all.filter(t => !taken.has(t.key) && t.key.includes(term));
  return [
    ...matches.filter(t => t.key.startsWith(term)),
    ...matches.filter(t => !t.key.startsWith(term))
  ].slice(0, limit);
};
