<script setup lang="ts">
import { POLICY_ARCHIVE_ENTRIES, POLICY_ARCHIVE_PATH } from '~~/shared/constants/policyArchive'

const { t } = useI18n()
const localePath = useLocalePath()
const { formatDate } = useLocaleFormatting()

usePageSeo('policyArchive.seoTitle', 'policyArchive.description', {
  webPageType: 'CollectionPage',
  breadcrumbs: () => [
    { name: t('nav.home'), path: localePath('/') },
    { name: t('nav.policy.label'), path: localePath('/politica-universitaria') },
    { name: t('policyArchive.title'), path: localePath(POLICY_ARCHIVE_PATH) },
  ],
})

const entries = computed(() =>
  POLICY_ARCHIVE_ENTRIES.map((entry) => ({
    key: entry.key,
    to: localePath(entry.path),
    icon: entry.icon,
    date: entry.date,
    formattedDate: formatDate(entry.date, { dateStyle: 'long' }),
    title: t(`policyArchive.entries.${entry.key}.title`),
    description: t(`policyArchive.entries.${entry.key}.description`),
  }))
)
</script>

<template>
  <UContainer class="py-8 sm:py-12">
    <article class="mx-auto max-w-5xl space-y-10">
      <header class="mx-auto max-w-3xl text-center">
        <p class="text-primary text-sm font-semibold tracking-wide uppercase">
          {{ t('nav.policy.label') }}
        </p>
        <h1 class="mt-3 text-3xl font-bold sm:text-4xl">
          {{ t('policyArchive.title') }}
        </h1>
        <p class="text-muted mt-4 text-lg">
          {{ t('policyArchive.description') }}
        </p>
      </header>

      <ul class="mx-auto max-w-3xl space-y-4">
        <li v-for="entry in entries" :key="entry.key">
          <NuxtLink
            :to="entry.to"
            class="group focus-visible:ring-primary block rounded-xl focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            <UCard class="motion-card-subtle">
              <div class="flex gap-4">
                <div
                  class="bg-primary/10 text-primary flex size-12 shrink-0 items-center justify-center rounded-full"
                  aria-hidden="true"
                >
                  <UIcon :name="entry.icon" class="size-6" />
                </div>
                <div class="min-w-0 space-y-2">
                  <p class="text-muted text-sm">
                    <time :datetime="entry.date">{{ entry.formattedDate }}</time>
                  </p>
                  <h2 class="text-lg font-semibold text-balance group-hover:underline">
                    {{ entry.title }}
                  </h2>
                  <p class="text-muted text-sm leading-relaxed">
                    {{ entry.description }}
                  </p>
                  <span class="text-primary inline-flex items-center gap-1 text-sm font-medium">
                    {{ t('policyArchive.viewDocument') }}
                    <UIcon name="i-tabler-arrow-right" class="size-4" aria-hidden="true" />
                  </span>
                </div>
              </div>
            </UCard>
          </NuxtLink>
        </li>
      </ul>
    </article>
  </UContainer>
</template>
