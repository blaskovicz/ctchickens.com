import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import HenTip from '../HenTip.vue';

describe('HenTip', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('leaves no timer behind when it goes away', async () => {
    vi.useFakeTimers();
    const stops = vi.spyOn(globalThis, 'clearTimeout');
    const starts = vi.spyOn(globalThis, 'setTimeout');
    const tip = mount(HenTip, { props: { text: 'Hello' }, attachTo: document.body });
    await tip.find('button').trigger('click');
    const mine = starts.mock.results[starts.mock.calls.findIndex(([, ms]) => ms === 4_000)]!.value;
    tip.unmount();
    expect(stops.mock.calls.some(([timer]) => timer === mine)).toBe(true);
  });
});
