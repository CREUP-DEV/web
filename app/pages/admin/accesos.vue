<script setup lang="ts">
import { getApiErrorMessage } from '~~/shared/utils/apiError'
import { createAdminAccessSchema } from '~~/shared/utils/adminSchemas'
import { getInitials } from '@/utils/initials'

definePageMeta({
  layout: 'admin',
})

const { t } = useI18n()
const localeApiHeaders = useLocaleApiHeaders()
const toast = useAdminToast()
const { clearErrors, formErrors, getFieldError, validate } = useFormValidation()
const adminIsEnvAdmin = useState<boolean>('admin-is-env-admin', () => false)

interface AdminAccessItem {
  id: string
  databaseId: string | null
  email: string
  name: string | null
  image: string | null
  active: boolean
  protectedByEnv: boolean
  linked: boolean
  source: 'env' | 'database' | 'both'
  lastAccessAt: string | null
  createdAt: string | null
}

interface AdminAccessResponse {
  data: AdminAccessItem[]
  meta: {
    total: number
    active: number
    env: number
  }
}

interface CreateAdminAccessResponse {
  data: {
    id: string
    email: string
    active: boolean
    createdAt: string
  }
}

const {
  data,
  error: fetchError,
  refresh,
  pending,
} = await useFetch<AdminAccessResponse>('/api/admin/access', {
  headers: localeApiHeaders,
  deep: true,
})

const items = computed(() => data.value?.data ?? [])
const summary = computed(() => data.value?.meta ?? { total: 0, active: 0, env: 0 })
const isInitialLoading = computed(() => pending.value && !data.value && !fetchError.value)

const isSubmitting = ref(false)
const isTogglingId = ref<string | null>(null)
const isDeleting = ref(false)
const isRelinking = ref(false)
const itemToRelink = ref<AdminAccessItem | null>(null)
const accessImageFailures = reactive<Record<string, boolean>>({})
const accessImageLoaded = reactive<Record<string, boolean>>({})

const form = reactive({
  email: '',
})

const buildCreatePayload = () => ({
  active: true,
  email: form.email.trim(),
})

const normalizeAccessEmail = (value: string) => value.trim().toLowerCase()

const sortAccessItems = (left: AdminAccessItem, right: AdminAccessItem) => {
  if (left.protectedByEnv !== right.protectedByEnv) {
    return left.protectedByEnv ? -1 : 1
  }

  const rightLastAccess = right.lastAccessAt ? new Date(right.lastAccessAt).getTime() || 0 : 0
  const leftLastAccess = left.lastAccessAt ? new Date(left.lastAccessAt).getTime() || 0 : 0

  if (leftLastAccess !== rightLastAccess) {
    return rightLastAccess - leftLastAccess
  }

  return left.email.localeCompare(right.email, 'es')
}

const setSummaryActive = (nextActive: number) => {
  if (!data.value) {
    return
  }

  data.value.meta.active = Math.max(0, Math.min(data.value.meta.total, nextActive))
}

const buildCreatePayloadSnapshot = () => JSON.stringify(buildCreatePayload())

const { hasFormChanges, resetFormSnapshot } = useFormSnapshot(buildCreatePayloadSnapshot)

const {
  closeDeleteModal,
  closeModal,
  confirmDelete,
  itemToDelete,
  openCreate,
  showDeleteModal,
  showModal,
} = useAdminCollectionState<AdminAccessItem>({
  items,
  prepareCreate: () => {
    clearErrors()
    form.email = ''
    resetFormSnapshot()
  },
  prepareEdit: () => {},
})

const isCreateFormValid = computed(
  () => createAdminAccessSchema.safeParse(buildCreatePayload()).success
)

const dateFormatter = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const formatLastAccess = (value: string | null) => {
  if (!value) {
    return t('admin.access.neverLoggedIn')
  }

  return dateFormatter.format(new Date(value))
}

const getSourceLabel = (source: AdminAccessItem['source']) => {
  switch (source) {
    case 'both':
      return t('admin.access.sourceBoth')
    case 'env':
      return t('admin.access.sourceEnv')
    default:
      return t('admin.access.sourcePanel')
  }
}

const getAccessInitials = (item: AdminAccessItem) => {
  return getInitials(item.name?.trim() || item.email.trim())
}

const markAccessImageFailed = (id: string) => {
  accessImageFailures[id] = true
}

const markAccessImageLoaded = (id: string) => {
  accessImageLoaded[id] = true
}

const handleCreate = async () => {
  const payload = buildCreatePayload()

  if (!hasFormChanges.value) {
    closeModal()
    clearErrors()
    return
  }

  if (!validate(createAdminAccessSchema, payload)) {
    return
  }

  isSubmitting.value = true

  try {
    const response = await $fetch<CreateAdminAccessResponse>('/api/admin/access', {
      method: 'POST',
      body: payload,
    })

    if (data.value) {
      const normalizedEmail = normalizeAccessEmail(response.data.email)
      const existingItem = data.value.data.find(
        (item) => normalizeAccessEmail(item.email) === normalizedEmail
      )

      if (existingItem) {
        existingItem.id = response.data.id
        existingItem.databaseId = response.data.id
        existingItem.source = existingItem.protectedByEnv ? 'both' : existingItem.source
        existingItem.active = true
        existingItem.createdAt = response.data.createdAt
      } else {
        data.value.data.push({
          id: response.data.id,
          databaseId: response.data.id,
          email: response.data.email,
          name: null,
          image: null,
          active: response.data.active,
          protectedByEnv: false,
          linked: false,
          source: 'database',
          lastAccessAt: null,
          createdAt: response.data.createdAt,
        })
        data.value.meta.total += 1
        if (response.data.active) {
          setSummaryActive(data.value.meta.active + 1)
        }
      }

      data.value.data.sort(sortAccessItems)
    }

    closeModal()
    toast.add({ title: t('admin.access.addedToast'), color: 'success' })
  } catch (error) {
    toast.add({
      title: getApiErrorMessage(error, t('admin.access.addErrorToast')),
      color: 'error',
    })
  } finally {
    isSubmitting.value = false
  }
}

const toggleAccess = async (item: AdminAccessItem) => {
  if (!item.databaseId) {
    return
  }

  const previousActive = item.active
  const nextActive = !previousActive

  item.active = nextActive
  if (data.value) {
    setSummaryActive(data.value.meta.active + (nextActive ? 1 : -1))
  }

  isTogglingId.value = item.id

  try {
    await $fetch(`/api/admin/access/${item.databaseId}`, {
      method: 'PUT',
      body: {
        active: nextActive,
      },
    })

    toast.add({
      title: nextActive ? t('admin.access.activatedToast') : t('admin.access.deactivatedToast'),
      color: 'success',
    })
  } catch (error) {
    item.active = previousActive
    if (data.value) {
      setSummaryActive(data.value.meta.active + (previousActive ? 1 : -1))
    }

    toast.add({
      title: getApiErrorMessage(error, t('admin.access.updateErrorToast')),
      color: 'error',
    })
  } finally {
    isTogglingId.value = null
  }
}

const handleRelink = async () => {
  const item = itemToRelink.value
  if (!item?.databaseId) {
    return
  }

  isRelinking.value = true

  try {
    await $fetch(`/api/admin/access/${item.databaseId}/relink`, { method: 'POST' })
    itemToRelink.value = null
    toast.add({ title: t('admin.access.relinkedToast'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({
      title: getApiErrorMessage(error, t('admin.access.relinkErrorToast')),
      color: 'error',
    })
  } finally {
    isRelinking.value = false
  }
}

const handleDelete = async () => {
  if (!itemToDelete.value?.databaseId) {
    return
  }

  const targetId = itemToDelete.value.id

  isDeleting.value = true

  try {
    await $fetch(`/api/admin/access/${itemToDelete.value.databaseId}`, {
      method: 'DELETE',
    })

    if (data.value) {
      const index = data.value.data.findIndex((item) => item.id === targetId)
      if (index >= 0) {
        const [removed] = data.value.data.splice(index, 1)
        data.value.meta.total = Math.max(0, data.value.meta.total - 1)

        if (removed?.active) {
          setSummaryActive(data.value.meta.active - 1)
        }

        accessImageFailures[targetId] = false
        accessImageLoaded[targetId] = false
      }
    }

    closeDeleteModal()
    toast.add({ title: t('admin.access.deletedToast'), color: 'success' })
  } catch (error) {
    toast.add({
      title: getApiErrorMessage(error, t('admin.access.deleteErrorToast')),
      color: 'error',
    })
  } finally {
    isDeleting.value = false
  }
}
</script>

<template>
  <AdminPage :title="t('admin.access.title')">
    <template #description>
      <i18n-t keypath="admin.access.intro">
        <template #env>
          <code>.env</code>
        </template>
      </i18n-t>
    </template>

    <template v-if="adminIsEnvAdmin" #actions>
      <UButton icon="i-tabler-plus" @click="openCreate">
        <span class="hidden sm:inline">{{ t('admin.access.addEmail') }}</span>
        <span class="sr-only sm:hidden">{{ t('admin.access.addEmail') }}</span>
      </UButton>
    </template>

    <div class="grid gap-4 sm:grid-cols-3">
      <div class="bg-default rounded-2xl p-4">
        <p class="text-muted text-sm">{{ t('admin.access.totalAccesses') }}</p>
        <p class="mt-2 text-2xl font-semibold">{{ summary.total }}</p>
      </div>
      <div class="bg-default rounded-2xl p-4">
        <p class="text-muted text-sm">{{ t('admin.access.activeAccesses') }}</p>
        <p class="mt-2 text-2xl font-semibold">{{ summary.active }}</p>
      </div>
      <div class="bg-default rounded-2xl p-4">
        <p class="text-muted text-sm">{{ t('admin.access.envProtected') }}</p>
        <p class="mt-2 text-2xl font-semibold">{{ summary.env }}</p>
      </div>
    </div>

    <div v-if="isInitialLoading" aria-hidden="true" class="space-y-6">
      <div class="grid gap-4 sm:grid-cols-3">
        <div v-for="n in 3" :key="n" class="bg-default rounded-2xl p-4">
          <USkeleton class="h-4 w-24" />
          <USkeleton class="mt-3 h-8 w-16" />
        </div>
      </div>

      <div class="space-y-4">
        <div v-for="n in 4" :key="n" class="bg-default rounded-2xl p-5 shadow-sm">
          <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex items-start gap-4">
              <USkeleton class="size-14 shrink-0 rounded-full" />
              <div class="min-w-0 space-y-2">
                <div class="flex flex-wrap items-center gap-2">
                  <USkeleton class="h-5 w-48" />
                  <USkeleton class="h-5 w-16 rounded-full" />
                  <USkeleton class="h-5 w-28 rounded-full" />
                </div>
                <USkeleton class="h-4 w-56" />
                <USkeleton class="h-4 w-44" />
              </div>
            </div>

            <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
              <USkeleton class="h-4 w-40" />
              <div class="flex gap-2">
                <USkeleton class="h-9 w-24 rounded-md" />
                <USkeleton class="h-9 w-20 rounded-md" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <UAlert
      v-else-if="fetchError"
      color="error"
      variant="soft"
      :title="t('admin.access.loadErrorTitle')"
      :description="t('admin.common.loadErrorDescription')"
      :actions="[
        {
          label: t('admin.common.retry'),
          icon: 'i-tabler-refresh',
          color: 'neutral',
          variant: 'outline',
          onClick: () => refresh(),
        },
      ]"
    />

    <div v-else class="space-y-4">
      <TransitionGroup
        v-if="items.length"
        name="access-list"
        tag="div"
        class="relative flex flex-col gap-4"
      >
        <div
          v-for="item in items"
          :key="item.id"
          class="bg-default rounded-2xl p-5 shadow-sm transition-opacity"
        >
          <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex items-start gap-4">
              <div
                class="bg-muted text-muted relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full"
              >
                <span class="text-sm font-semibold">
                  {{ getAccessInitials(item) }}
                </span>
                <img
                  v-if="item.image && !accessImageFailures[item.id]"
                  :src="item.image"
                  alt=""
                  aria-hidden="true"
                  class="absolute inset-0 size-full object-cover transition-opacity"
                  :class="accessImageLoaded[item.id] ? 'opacity-100' : 'opacity-0'"
                  loading="lazy"
                  decoding="async"
                  @load="markAccessImageLoaded(item.id)"
                  @error="markAccessImageFailed(item.id)"
                />
              </div>

              <div class="min-w-0 space-y-2">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-lg font-semibold">
                    {{ item.name || t('admin.access.pendingFirstLogin') }}
                  </h2>
                  <UBadge :color="item.active ? 'success' : 'neutral'" variant="soft">
                    {{ item.active ? t('admin.common.active') : t('admin.common.inactive') }}
                  </UBadge>
                  <UBadge color="info" variant="soft">
                    {{ getSourceLabel(item.source) }}
                  </UBadge>
                </div>

                <p class="text-sm font-medium break-all">{{ item.email }}</p>
                <p class="text-muted text-sm">
                  {{ t('admin.access.lastAccess', { date: formatLastAccess(item.lastAccessAt) }) }}
                </p>
              </div>
            </div>

            <div class="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
              <i18n-t
                v-if="item.protectedByEnv"
                keypath="admin.access.managedByEnv"
                tag="p"
                class="text-muted text-sm"
              >
                <template #env>
                  <code>.env</code>
                </template>
              </i18n-t>

              <template v-else-if="item.databaseId && adminIsEnvAdmin">
                <UButton
                  v-if="item.linked"
                  icon="i-tabler-link"
                  color="neutral"
                  variant="outline"
                  @click="itemToRelink = item"
                >
                  {{ t('admin.access.relink') }}
                </UButton>
                <UButton
                  variant="outline"
                  :loading="isTogglingId === item.id"
                  @click="toggleAccess(item)"
                >
                  {{ item.active ? t('admin.access.deactivate') : t('admin.access.activate') }}
                </UButton>
                <UButton color="error" variant="ghost" @click="confirmDelete(item)">
                  {{ t('admin.common.delete') }}
                </UButton>
              </template>
            </div>
          </div>
        </div>
      </TransitionGroup>

      <UEmpty
        v-if="!items.length"
        variant="naked"
        icon="i-tabler-shield-lock"
        :description="t('admin.access.empty')"
        :actions="
          adminIsEnvAdmin
            ? [{ label: t('admin.access.addItem'), icon: 'i-tabler-plus', onClick: openCreate }]
            : []
        "
      />
    </div>

    <UModal
      v-if="adminIsEnvAdmin"
      v-model:open="showModal"
      :title="t('admin.access.addItem')"
      :description="t('admin.access.modalDescription')"
      :ui="{ content: 'sm:max-w-md' }"
    >
      <template #content>
        <div class="p-6">
          <h2 class="text-lg font-bold">{{ t('admin.access.addItem') }}</h2>
          <p class="text-muted mt-2 text-sm">
            {{ t('admin.access.modalDescription') }}
          </p>

          <form id="admin-access-form" class="mt-6 space-y-4" @submit.prevent="handleCreate">
            <AdminFormErrorSummary :errors="formErrors" />
            <UFormField :label="t('admin.access.emailLabel')" :error="getFieldError('email')">
              <UInput
                v-model="form.email"
                type="email"
                class="w-full"
                :placeholder="t('admin.access.emailPlaceholder')"
                @update:model-value="clearErrors"
              />
            </UFormField>
          </form>

          <div class="mt-6 flex justify-end gap-2">
            <UButton variant="ghost" @click="closeModal">{{ t('admin.common.cancel') }}</UButton>
            <UButton
              type="submit"
              form="admin-access-form"
              :loading="isSubmitting"
              :disabled="!hasFormChanges || !isCreateFormValid || isSubmitting"
            >
              {{ t('admin.common.save') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      v-if="adminIsEnvAdmin"
      :open="itemToRelink !== null"
      :title="t('admin.access.relinkTitle')"
      @update:open="(open: boolean) => !open && (itemToRelink = null)"
    >
      <template #content>
        <div class="p-6">
          <h2 class="text-lg font-bold">{{ t('admin.access.relinkTitle') }}</h2>

          <i18n-t
            keypath="admin.access.relinkDescription"
            tag="p"
            class="text-muted mt-2 mb-6 text-sm"
          >
            <template #email>
              <strong>{{ itemToRelink?.email }}</strong>
            </template>
          </i18n-t>

          <div class="flex justify-end gap-2">
            <UButton variant="ghost" @click="itemToRelink = null">{{
              t('admin.common.cancel')
            }}</UButton>
            <UButton icon="i-tabler-link" :loading="isRelinking" @click="handleRelink">{{
              t('admin.access.relink')
            }}</UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      v-if="adminIsEnvAdmin"
      v-model:open="showDeleteModal"
      :title="t('admin.access.deleteTitle')"
    >
      <template #content>
        <div class="p-6">
          <div class="mb-4 flex items-center gap-3">
            <div class="bg-error/10 flex size-10 shrink-0 items-center justify-center rounded-full">
              <UIcon name="i-tabler-alert-triangle" class="text-error size-6" />
            </div>
            <h2 class="text-lg font-bold">{{ t('admin.access.deleteTitle') }}</h2>
          </div>

          <i18n-t keypath="admin.access.deleteDescription" tag="p" class="text-muted mb-6 text-sm">
            <template #email>
              <strong>{{ itemToDelete?.email }}</strong>
            </template>
          </i18n-t>

          <div class="flex justify-end gap-2">
            <UButton variant="ghost" @click="closeDeleteModal">{{
              t('admin.common.cancel')
            }}</UButton>
            <UButton color="error" :loading="isDeleting" @click="handleDelete">{{
              t('admin.common.delete')
            }}</UButton>
          </div>
        </div>
      </template>
    </UModal>
  </AdminPage>
</template>

<style scoped>
.access-list-enter-active,
.access-list-leave-active,
.access-list-move {
  transition:
    transform 180ms ease,
    opacity 180ms ease;
}

.access-list-enter-from,
.access-list-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

.access-list-leave-active {
  pointer-events: none;
  position: absolute;
  inset-inline: 0;
}
</style>
