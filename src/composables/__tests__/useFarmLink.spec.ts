import { describe, it, expect } from 'vitest';
import { farmLink, farmQrLink } from '../useFarmLink';

describe('farm links', () => {
  it('links to the live site without a "#" or the owner name', () => {
    expect(farmLink({ name: 'The Rose Feather Coop (Dave & Amanda)' }))
      .toBe('https://ctchickens.com/directory/the-rose-feather-coop');
  });

  it('tags QR code links', () => {
    expect(farmQrLink({ name: 'Casita Farms' }, 'flyer'))
      .toBe('https://ctchickens.com/directory/casita-farms?utm_source=flyer&utm_medium=qr');
  });
});
