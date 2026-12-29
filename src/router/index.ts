import { createRouter, createWebHashHistory } from 'vue-router';
import HomeView from '../views/HomeView.vue';
import DirectoryView from '../views/DirectoryView.vue';
import ResourcesView from '../views/ResourcesView.vue';
import VerifyEmailView from '../views/VerifyEmailView.vue';
import { trackEvent } from '../firebase';

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView
    },
    {
      path: '/about',
      redirect: '/resources'
    },
    {
      path: '/directory',
      name: 'directory',
      component: DirectoryView
    },
    {
      path: '/products',
      redirect: '/resources'
    },
    {
      path: '/resources',
      name: 'resources',
      component: ResourcesView
    },
    {
      path: '/get-listed/:slug?',
      name: 'get-listed',
      component: () => import('../views/BreederSignupView.vue')
    },
    {
      path: '/legal',
      name: 'legal',
      component: () => import('../views/LegalView.vue')
    },
    {
      path: '/directory/:slug',
      name: 'breeder-profile',
      component: () => import('../views/BreederProfileView.vue')
    },
    {
      path: '/directory/:slug/flyer',
      name: 'farm-flyer',
      component: () => import('../views/FarmFlyerView.vue')
    },
    {
      path: '/directory/:slug/edit',
      name: 'breeder-edit',
      component: () => import('../views/BreederEditView.vue')
    },
    {
      path: '/classified',
      name: 'classifieds',
      component: () => import('../views/ClassifiedsView.vue')
    },
    {
      path: '/classified/new',
      name: 'classified-new',
      component: () => import('../views/NewClassifiedView.vue')
    },
    {
      path: '/classified/:docId',
      name: 'classified-detail',
      component: () => import('../views/ClassifiedDetailView.vue')
    },
    {
      path: '/inbox/:threadId?',
      name: 'inbox',
      component: () => import('../views/InboxView.vue')
    },
    {
      path: '/admin/inbox',
      name: 'admin-inbox',
      component: () => import('../views/AdminInboxView.vue')
    },
    {
      path: '/admin/email',
      name: 'admin-email',
      component: () => import('../views/AdminEmailView.vue')
    },
    {
      path: '/admin/memberships',
      name: 'admin-memberships',
      component: () => import('../views/AdminMembershipsView.vue')
    },
    {
      path: '/profile',
      name: 'user-profile',
      component: () => import('../views/UserProfileView.vue')
    },
    {
      path: '/verify-email',
      name: 'verify-email',
      // Not loaded separately: the address has to be cleared before Analytics starts, and
      // reloading after a failed download would lose the token.
      component: VerifyEmailView
    }
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) {
      return savedPosition;
    }
    // Picking a tag jumps to the results; clearing it leaves the page where it is.
    if (to.name === 'directory' && to.query.tag) {
      return { el: '#directory-results', top: 16 };
    }
    if (to.name === 'directory' && from.name === 'directory' && from.query.tag) {
      return false;
    }
        if (to.hash) {
      return { el: to.hash, behavior: 'smooth' };
    }
    const sections = ['/resources'];
    if (sections.includes(to.path)) {
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve({ el: `#${to.path.substring(1)}`, behavior: 'smooth' });
        }, 100);
      });
    }
    return { top: 0 };
  }
});

// Verification links carry an email address and a token. Take them out of the address before
// anything can record it. VerifyEmailView reads them from the history state.
router.beforeEach((to) => {
  if (to.name === 'verify-email' && /[?#]/.test(to.fullPath)) {
    // Not to.hash, which is already decoded and so loses a "+" in the email address.
    const params = new URLSearchParams(to.fullPath.replace(/^[^?#]*[?#]/, '').replace('#', '&'));
    return { name: 'verify-email', replace: true, state: { verify: Object.fromEntries(params) } };
  }
});

router.onError((error, to) => {
  const isChunkLoadError =
    error.message.includes('Failed to fetch dynamically imported module') ||
    error.message.includes('Importing a module script failed') ||
    error.message.includes('Unable to preload CSS');
  if (isChunkLoadError) {
    try { trackEvent('chunk_load_error_reload', { path: to.fullPath }); } catch (_) {}
    window.location.href = '/#' + to.fullPath;
  }
});

router.afterEach((to, from) => {
  // Filtering the directory by tag only changes the query, so it isn't a new page view.
  if (to.name === 'directory' && from.name === 'directory') {
    if (to.query.tag) trackEvent('filter_by_tag', { tag: to.query.tag });
    return;
  }
  trackEvent('page_view', {
    page_path: to.fullPath,
    page_title: to.name?.toString() ?? to.path,
  });
});

export default router;