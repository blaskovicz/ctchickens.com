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

  it('shows for a few seconds after a tap, even as the finger lifts, unless tapping does something else', async () => {
    vi.useFakeTimers();
    for (const hoverOnly of [false, true]) {
      const clicked = vi.fn();
      const tip = mount(HenTip, { props: { text: 'Hello', hoverOnly }, attrs: { onClick: clicked, 'aria-label': 'Hello. Open it' }, attachTo: document.body });
      const shown = () => tip.findComponent({ name: 'BTooltip' }).props('modelValue');
      const button = tip.find('button');
      await button.trigger('click');
      button.element.dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'touch' }));
      await tip.vm.$nextTick();
      expect([shown(), clicked.mock.calls.length, button.attributes('aria-label')]).toEqual([!hoverOnly, 1, 'Hello. Open it']);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(shown()).toBe(false);
      tip.unmount();
    }
  });
});
