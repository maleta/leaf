<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { ViewMode } from '../composables/useSettings'

defineProps<{
  hasFile: boolean
  view: ViewMode
  typing: boolean
  canReplay: boolean
  settingsOpen: boolean
  treeOpen: boolean
}>()

const emit = defineEmits<{
  'toggle-tree': []
  'toggle-view': []
  'toggle-settings': []
  replay: []
}>()
</script>

<template>
  <div class="controls">
    <button
      class="icon-button"
      :data-active="treeOpen"
      data-tip="File tree  ⌘B"
      aria-label="Toggle file tree"
      @click="emit('toggle-tree')"
    >
      <AppIcon name="tree" />
    </button>
    <button
      v-if="hasFile && canReplay"
      class="icon-button"
      :data-active="typing"
      data-tip="Replay typing" aria-label="Replay typing animation"
      @click="emit('replay')"
    >
      <AppIcon name="play" />
    </button>
    <button
      class="icon-button"
      :data-active="view === 'split'"
      data-tip="Split editor  ⌘E" aria-label="Toggle split editor"
      @click="emit('toggle-view')"
    >
      <AppIcon :name="view === 'split' ? 'columns' : 'eye'" />
    </button>
    <button
      class="icon-button"
      :data-active="settingsOpen"
      data-tip="Settings  ⌘," aria-label="Settings"
      @click="emit('toggle-settings')"
    >
      <AppIcon name="gear" />
    </button>
  </div>
</template>

<style scoped>
.controls {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  padding: 0 6px;
  user-select: none;
}
</style>
