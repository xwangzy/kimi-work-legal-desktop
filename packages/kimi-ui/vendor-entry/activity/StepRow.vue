<script setup lang="ts">
/**
 * 顶替原厂活动组里的 ToolCall.vue（按工具名分发到二十多种编程工具卡）：一律用原厂的折叠行 ToolDisclosure，
 * 前面是原厂图标，名字与细节由宿主给（中文步骤名、文件名、条文），有说明的可以展开。
 */
import { computed, ref } from 'vue';
import { Icon } from '@moonshot-ai/app-ui';
import type { IconName } from '@moonshot-ai/app-ui/icons';
import ToolDisclosure from '@kwl-vendor/ToolDisclosure.vue';
import type { ActivityTool } from '../types';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ tool: ActivityTool }>();
const open = ref(props.tool.open === true);
const lines = computed(() => (props.tool.detail ?? '').split('\n').filter(Boolean));
</script>

<template>
  <ToolDisclosure :status="tool.status" :open="open" :expandable="lines.length > 0" @toggle="open = !open">
    <template #leading><Icon :name="(tool.icon ?? 'tool') as IconName" size="sm" /></template>
    <span class="tl-name">{{ tool.name }}</span>
    <span v-if="tool.arg" class="tl-dim" :title="tool.arg">{{ tool.arg }}</span>
    <template v-if="tool.note" #trailing><span class="tl-chip">{{ tool.note }}</span></template>
    <template #body><p v-for="(l, i) in lines" :key="i" class="kwl-step-line">{{ l }}</p></template>
  </ToolDisclosure>
</template>

<style scoped>
.kwl-step-line {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--text-base) / var(--leading-normal) var(--font-ui);
  overflow-wrap: anywhere;
}
</style>
