import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import FeaturedBadge from '../FeaturedBadge.vue';

const mountBadge = (featuredBreeder: { id: string } | null, variant?: string) =>
  mount(FeaturedBadge, {
    props: { breederId: 'farm-a', variant },
    global: { plugins: [createStore({ getters: { featuredBreeder: () => featuredBreeder } })] },
  });

describe('FeaturedBadge', () => {
  it('renders for the featured farm', () => {
    expect(mountBadge({ id: 'farm-a' }).text()).toContain('Featured');
  });

  it('does not render for other farms', () => {
    expect(mountBadge({ id: 'farm-b' }).find('.badge').exists()).toBe(false);
  });

  it('does not render before the directory has loaded', () => {
    expect(mountBadge(null).find('.badge').exists()).toBe(false);
  });

  it('applies the variant class', () => {
    expect(mountBadge({ id: 'farm-a' }, 'white text-primary').find('.badge').classes()).toContain('bg-white');
  });
});
