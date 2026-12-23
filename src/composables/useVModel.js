import { computed } from "vue"
/**
 * 用于子组件接收的props，避免打破双向绑定,安全的读取props内容并且提供一个可修改的ref对象
 * @param {}
 * @param {String} propName - 要对props操作的属性以及emit到父组件的变量名
 */
export function useVModel(props, propName, emit, devMode = false) {
  return computed({
    set(val) { // 直接进行赋值
      if (devMode) console.log(`VModel set ${props} directly`, val);
      emit('update:' + propName, val)
    },
    get() { // 对props的某个prop的属性赋值
      return new Proxy(props[propName], {
        set(target, key, val) {
          if (devMode) console.log(`VModel set ${props}.${propName}.${key}`, val);
          emit('update:' + propName, {
            ...target, // 展开原对象内容
            [key]: val // 对目标属性进行赋值
          })
        },
        get(target, key) {
          return Reflect.get(target, key);
        }
      })
    }
  })
}
