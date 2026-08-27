<template>
  <div class="modal-mask" @click="closeModal" v-if="visible">
    <!-- 用JS钩子控制动画 -->
    <Transition @before-enter="beforeEnter" @enter="enter" @leave="leave">
      <div class="confirm-delete" @click.stop v-if="visible" ref="dialogRef">
        <!-- 内容不变 -->
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { ref } from 'vue'

const dialogRef = ref(null) // 绑定内容层ref
defineProps({ visible: { type: Boolean, required: true } })
const emits = defineEmits(['update:visible', 'clickMaskToClose'])

const closeModal = () => emits('update:visible', false)

// JS钩子：进入前
const beforeEnter = (el) => {
  el.style.opacity = 0
  el.style.transform = 'translateY(20px)'
  el.style.transition = 'all 0.3s ease'
}
// JS钩子：进入中
const enter = (el, done) => {
  el.offsetHeight // 强制重绘
  el.style.opacity = 1
  el.style.transform = 'translateY(0)'
  setTimeout(done, 300) // 动画时长和transition一致
}
// JS钩子：离开中
const leave = (el, done) => {
  el.style.opacity = 0
  el.style.transform = 'translateY(20px)'
  setTimeout(done, 300)
}
</script>

<style scoped>
/* 移除原有动画样式，只保留基础样式 */
.modal-mask {
  position: fixed;
  left: 0;
  top: 0;
  width: 100vw;
  height: 100vh;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 999;
}

.confirm-delete {
  width: 400px;
  min-height: 200px;
  padding: 20px;
  padding-top: 40px;
  position: relative;
  background: white;
  border-radius: 15px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.1);
}

.default-close {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 30px;
  height: 30px;
  font-size: 20px;
  border: none;
  background: transparent;
  cursor: pointer;
}
</style>
