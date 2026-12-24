import { describe, it, expect, afterEach } from 'vitest';
import { farmLink, farmQrLink, openPlainFarmLink } from '../useFarmLink';

const open = (url: string) => {
  window.history.replaceState(null, '', url);
  openPlainFarmLink();
  return window.location.pathname + window.location.search + window.location.hash;
};

describe('farm links', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('links to the live site without a "#" or the owner name', () => {
    expect(farmLink({ name: 'The Rose Feather Coop (Dave & Amanda)' }))
      .toBe('https://ctchickens.com/directory/the-rose-feather-coop');
  });

  it('opens a shared link on the farm page, keeping tracking parameters', () => {
    expect(open('/directory/casita-farms')).toBe('/#/directory/casita-farms');
    expect(open('/directory/casita-farms/?fbclid=abc')).toBe('/?fbclid=abc#/directory/casita-farms');
  });

  it('tags QR code links, and keeps the tags when they open', () => {
    const link = farmQrLink({ name: 'Casita Farms' }, 'flyer');
    expect(link).toBe('https://ctchickens.com/directory/casita-farms?utm_source=flyer&utm_medium=qr');
    expect(open(link.replace('https://ctchickens.com', '')))
      .toBe('/?utm_source=flyer&utm_medium=qr#/directory/casita-farms');
  });

  it('leaves every other address alone', () => {
    for (const url of ['/', '/#/directory/casita-farms', '/directory/a#/directory/b', '/other/page', '/directory']) {
      expect(open(url)).toBe(url);
    }
  });
});
