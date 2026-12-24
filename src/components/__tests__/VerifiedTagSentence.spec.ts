import { describe, it, expect } from 'vitest';
import { mount, RouterLinkStub } from '@vue/test-utils';
import { createStore } from 'vuex';
import VerifiedTagSentence from '../VerifiedTagSentence.vue';

const mountSentence = (members: { verified: boolean; tags?: string[] }[]) => mount(VerifiedTagSentence, {
  global: {
    plugins: [createStore({ getters: { allBreeders: () => members } })],
    stubs: { RouterLink: RouterLinkStub }
  }
});
const text = (wrapper: ReturnType<typeof mountSentence>) => wrapper.text().replace(/\s+/g, ' ');

describe('VerifiedTagSentence', () => {
  it('reads as a sentence, counting verified members only', () => {
    const wrapper = mountSentence([
      { verified: true, tags: ['Feed', 'Duck'] },
      { verified: true, tags: ['duck'] },
      { verified: false, tags: ['Goats'] }
    ]);
    expect(text(wrapper)).toBe('Find things like duck, feed and more.');
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toEqual({ path: '/directory', query: { tag: 'duck' } });
  });

  it('stops at six tags', () => {
    const wrapper = mountSentence([{ verified: true, tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }]);
    expect(text(wrapper)).toBe('Find things like a, b, c, d, e, f and more.');
  });

  it('shows nothing when no verified member has tags', () => {
    expect(mountSentence([{ verified: true }, { verified: false, tags: ['Duck'] }]).text()).toBe('');
  });
});
