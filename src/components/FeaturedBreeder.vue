<script setup lang="ts">
import { ref, computed } from 'vue';
import { useStore } from 'vuex';
import { useRouter } from 'vue-router';
import type { Breeder } from '../types';
import BreederGallery from './BreederGallery.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import FoundingBreederBadge from './FoundingBreederBadge.vue';
import TagList from './TagList.vue';
import ContactButton from './ContactButton.vue';
import ViewProfileButton from './ViewProfileButton.vue';
import VerifiedMemberLink from './VerifiedMemberLink.vue';
import { useBreederUtils } from '../composables/useBreederUtils';
import { useSupport } from '../composables/useSupport';

const store = useStore();
const router = useRouter();
const { splitBreederName, generateSlug } = useBreederUtils();
const { contactSupport } = useSupport();
const featured = computed(() => store.getters.featuredBreeder as Breeder | null);
const showReviews = ref(false);

const positiveCount = computed(() => 
  featured.value?.reviews?.filter(r => r.type === 'positive').length ?? 0
);

const negativeCount = computed(() => 
  featured.value?.reviews?.filter(r => r.type === 'negative').length ?? 0
);

const formatDate = (dateString: string) => {
  return new Date(dateString).toLocaleDateString('en-US', { 
    year: 'numeric', month: 'short', day: 'numeric' 
  });
};

const goToProfile = () => {
  if (featured.value) {
    router.push({ 
      name: 'breeder-profile', 
      params: { slug: generateSlug(featured.value.name) } 
    });
  }
};

</script>

<template>
  <div class="row g-4 mb-5">
    
    <div class="col-md-6">
      <div 
        v-if="featured" 
        class="card h-100 border-primary shadow-sm position-relative overflow-hidden featured-card" 
        style="border-width: 3px;"
        @click="goToProfile"
      >
        
        <div class="card-body bg-light bg-opacity-10 d-flex flex-column">
          
          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="badge bg-primary text-white d-flex align-items-center px-2 py-1">
              <i class="bi bi-star-fill me-1"></i> Featured
            </span>
            <span class="text-muted small">
              <i class="bi bi-geo-alt-fill me-1"></i>{{ featured.location }}
            </span>
          </div>

          <h5 class="card-title fw-bold text-dark mb-1">
            <VerifiedMemberLink 
              :name="featured.name" 
              :display-name="splitBreederName(featured.name).main"
              :verified="featured.verified" 
              icon-style="font-size: 1.5rem; line-height: 1;"
              @click.stop
            />
          </h5>
          <div v-if="splitBreederName(featured.name).person" class="text-muted fst-italic font-serif mb-2" style="font-size: 0.95rem; font-weight: normal;">
            by {{ splitBreederName(featured.name).person }}
          </div>
          <div v-else class="mb-2"></div>

          <div class="d-flex flex-wrap gap-1 mb-3">
            <VerifiedBadge :verified="featured.verified" />
            <FoundingBreederBadge :count="featured.founding_breeder" />
          </div>

          <hr class="text-muted opacity-25 my-2">

          <div class="mb-4">
            <p class="card-text text-secondary clamped-text mb-0">
              <i class="bi bi-tag-fill me-2 text-warning"></i>
              <span class="fw-medium text-dark">Selling:</span> 
              <span v-if="featured.selling">&nbsp;{{ featured.selling }}</span>
              <span v-else class="text-muted fst-italic">&nbsp;Inquire for more info</span>
            </p>
            <TagList :tags="featured.tags" :max="5" class="mt-3" />
          </div>

          <div class="mb-4">
            <BreederGallery 
              :logo="featured.logo" 
              :images="featured.images" 
              @click.stop
            />
          </div>

          <div class="d-flex gap-2 mt-auto align-items-center flex-wrap" @click.stop>
            <!-- Featured Breeder shows Message & Profile -->
            <ContactButton 
              :link="featured.contact_link" 
              :breeder="featured"
              :show-label-on-mobile="true" 
              :force-secure-only="true"
            />
            <ViewProfileButton :breeder-name="featured.name" :show-label-on-mobile="true" />
            
            <div v-if="featured.reviews && featured.reviews.length > 0" class="ms-auto d-flex align-items-center gap-1">
                <span 
                  v-if="positiveCount > 0" 
                  title="positive reviews"
                  class="badge bg-light text-secondary border">
                  <i class="bi bi-hand-thumbs-up-fill"></i> {{ positiveCount }}
                </span>
                <span 
                  v-if="negativeCount > 0" 
                  title="negative reviews"
                  class="badge bg-light text-secondary border">
                  <i class="bi bi-hand-thumbs-down-fill"></i> {{ negativeCount }}
                </span>
            </div>
          </div>

          <div v-if="featured.reviews && featured.reviews.length > 0" class="mt-3 pt-2 border-top">
            <button @click.stop="showReviews = !showReviews" class="btn btn-sm btn-link text-decoration-none px-0 w-100 text-start">
               <i :class="showReviews ? 'bi-chevron-up' : 'bi-chevron-down'" class="bi me-1"></i>
               <span v-if="!showReviews">Read Reviews</span>
               <span v-else>Hide Reviews</span>
            </button>
            
            <div v-if="showReviews" class="mt-2 reviews-container" @click.stop>
              <div 
                v-for="(review, index) in featured.reviews" 
                :key="index"
                class="review-item p-2 mb-2 rounded bg-light border"
              >
                <div class="d-flex justify-content-between align-items-start">
                    <div class="d-flex align-items-center">
                      <i 
                        :class="review.type === 'positive' ? 'bi-hand-thumbs-up-fill' : 'bi-hand-thumbs-down-fill'"
                        class="bi me-2 fs-6 text-secondary"
                        :title="review.type"
                      ></i>
                      <strong class="small">{{ review.from }}</strong>
                    </div>
                    <small class="text-muted">{{ formatDate(review.date) }}</small>
                </div>
                <p class="mb-0 small text-muted mt-1 ms-4">{{ review.comment }}</p>
              </div>
            </div>
          </div>

        </div>
      </div>
      
      <div v-else class="card h-100 border-primary shadow-sm" style="border-width: 3px; background-color: rgba(30, 58, 138, 0.05);">
        <div class="card-body d-flex flex-column justify-content-center align-items-center text-center">
          <h5 class="mb-2 fw-bold text-primary">
            <i class="bi bi-star-fill me-1"></i>
            This Spot Available!
          </h5>
          <p class="small text-muted mb-3">
            Want to feature your farm or coop services here?
          </p>
          <button @click="contactSupport" class="btn btn-sm btn-dark fw-bold">
            Become a Partner
          </button>
        </div>
      </div>
    </div>
    
    <div class="col-md-6">
      <div class="card h-100 border-dashed bg-light text-center py-3 d-flex flex-column justify-content-center" style="border: 2px dashed #ccc;">
        <div class="card-body">
          <div class="mb-3">
             <i class="bi bi-shop fs-2 text-muted opacity-50"></i>
          </div>
          <h5 class="fw-bold">Are you a local breeder or supplier?</h5>
          <p class="small text-muted px-4">
            Get listed to show up in our directory of thousands of local keepers.
            Get verified to build trust with our community.
          </p>
          <div class="d-flex flex-wrap justify-content-center gap-2 mt-2">
            <router-link to="/get-listed" class="btn btn-primary fw-bold shadow-sm px-4">
              <i class="bi bi-plus-lg me-1"></i> Start Your Listing
            </router-link>
            <button @click="contactSupport" class="btn btn-outline-primary fw-bold shadow-sm px-4">
              <i class="bi bi-megaphone me-1"></i> Get Featured
            </button>
          </div>
        </div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.featured-card {
  cursor: pointer;
  transition: all 0.25s ease-in-out;
}

.featured-card:hover {
  transform: translateY(-4px);
  box-shadow: 0 0.5rem 1.5rem rgba(0, 0, 0, 0.15) !important;
}

.clamped-text {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.5;
}

.reviews-container {
  max-height: 200px;
  overflow-y: auto;
}

/* Make sure the dashed border looks nice */
.border-dashed {
  border-style: dashed !important;
}
</style>
