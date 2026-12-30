import { describe, it, expect, afterEach } from 'vitest';
import { openOldLink, translateOldLink } from '../useOldLink';

describe('translateOldLink', () => {
  it('moves the page out of the "#"', () => {
    for (const [from, to] of [
      ['/#/', '/'],
      ['/#/directory/casita-farms', '/directory/casita-farms'],
      ['/#/directory/casita-farms/edit', '/directory/casita-farms/edit'],
      ['/index.html#/classified/abc', '/classified/abc'],
      ['/directory/a#/directory/b', '/directory/b'],
      ['/#/legal#privacy', '/legal#privacy'],
      ['/#/directory?tag=Silkies#directory-results', '/directory?tag=Silkies#directory-results'],
    ]) {
      expect(translateOldLink(from!)).toBe(to);
    }
  });

  it('leaves every other address alone', () => {
    for (const url of ['/', '/directory/a?tag=b', '/directory#directory-results', '/directory/a#', '/#_=_', '/legal#a#/b']) {
      expect(translateOldLink(url)).toBeNull();
    }
  });

  it('merges both queries, without turning a value into a list', () => {
    expect(translateOldLink('/?utm_source=flyer&utm_medium=qr#/directory/a')).toBe('/directory/a?utm_source=flyer&utm_medium=qr');
    expect(translateOldLink('/?tag=x&fbclid=1#/directory?tag=y&tag=Rhode%20Island%20%26%20more'))
      .toBe('/directory?tag=Rhode+Island+%26+more&fbclid=1');
  });

  it('never leads off the site', () => {
    for (const hash of ['//evil.example', '/\\evil.example', '/\\/evil.example/a', '/\t/evil.example', '/.//evil.example', '//', '///']) {
      expect(translateOldLink(`/#${hash}`)).toBe('/');
    }
  });

  it('keeps verification details out of the query', () => {
    expect(translateOldLink('/?fbclid=1#/verify-email?uid=u1&email=jo%2Btest%40example.com&ts=5&token=abc'))
      .toBe('/verify-email#fbclid=1&uid=u1&email=jo%2Btest%40example.com&ts=5&token=abc');
  });
});

describe('openOldLink', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('replaces the address, and survives an unsafe one', () => {
    const open = (url: string) => {
      window.history.replaceState(null, '', url);
      openOldLink();
      return window.location.href.replace(window.location.origin, '');
    };
    expect(open('/#/directory/casita-farms')).toBe('/directory/casita-farms');
    expect(open('/directory/casita-farms?fbclid=abc')).toBe('/directory/casita-farms?fbclid=abc');
    expect(open('/#//evil.example')).toBe('/');
  });
});
