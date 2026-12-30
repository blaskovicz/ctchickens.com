import { watch } from 'vue';
import { useRoute } from 'vue-router';

const HOME_TITLE = 'Connecticut Backyard Chickens | Local Breeders, Classifieds & Resources';

/** The function that builds link previews uses the same format (functions/src/sharePreview.ts). */
export const setPageTitle = (page?: string): void => {
  document.title = page ? `${page} | CT Backyard Chickens` : HOME_TITLE;
};

/** Titles the page after the item it shows. Until there is one, it keeps the route's title. */
export const usePageTitle = (item: () => string | null | undefined): void => {
  const { title } = useRoute().meta;
  watch(item, (name) => setPageTitle(name || title), { immediate: true });
};
