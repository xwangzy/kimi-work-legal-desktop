<script setup lang="ts">
/**
 * 原厂 Composer.vue 外面的一层薄壳：把 React 侧属性翻译成原厂 props，把原厂事件翻译成一份提交。
 * defer-submit-reset：提交后正文先留着，宿主确认交出去了再 clear()——中间还要选事项、看确认单，取消时不丢字。
 */
import { computed, ref, watch } from 'vue';
import Composer, { type ComposerCommandPayload, type ComposerSubmitPayload } from '@kwl-vendor/Composer.vue';
import { useRunningSendMode } from '@moonshot-ai/app-client/composables';
import { plainText, toSubmission } from './submission';
import type { ComposerHost } from './host';

// 原版第一次在运行中发送会提示“可在设置中修改”；这里没有那项设置，当作看过
useRunningSendMode().dismissRunningSendTip();

const props = defineProps<{ host: ComposerHost; footerEl: HTMLElement }>();
const p = computed(() => props.host.props);
const inner = ref<InstanceType<typeof Composer> | null>(null);
const footerHost = ref<HTMLElement | null>(null);

watch(footerHost, (el) => el?.append(props.footerEl), { flush: 'post' });
watch(
  () => (inner.value as unknown as { text?: string } | null)?.text,
  (t) => p.value.onTextChange?.(plainText(t ?? '')),
);
watch(
  () => ((inner.value as unknown as { attached?: { fileId?: string }[] } | null)?.attached ?? []).map((a) => a.fileId ?? '').join('\n'),
  (ids) => p.value.onAttachments?.(ids.split('\n').filter(Boolean)),
);

function submit(payload: ComposerSubmitPayload | ComposerCommandPayload): void {
  p.value.onSubmit(toSubmission(payload, p.value.skills ?? []));
}

defineExpose({ inner });
</script>

<template>
  <Composer
    ref="inner"
    :placeholder-text="p.placeholder"
    :submit-disabled="p.submitDisabled"
    :defer-submit-reset="true"
    :status-note="p.statusNote"
    :hide-context="p.context === undefined"
    @submit="submit"
    @steer="submit"
    @command="submit"
    @interrupt="p.onStop?.()"
  >
    <template #footer><div ref="footerHost" class="kwl-composer-footer" /></template>
  </Composer>
</template>
