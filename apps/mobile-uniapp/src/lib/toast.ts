import { reactive } from "vue";

/**
 * App 端自制 toast 状态（对齐桌面 Toast：短时自动消失 + 可选动作按钮）。
 * 模块级单例：任意页面调用 showAppToast，挂载了 <Toast /> 的页面即渲染。
 * 关键成功路径使用（配对成功 / 创建成功 / 裁决结果）；无害系统提示仍可用 uni.showToast。
 */
export interface AppToastAction {
  label: string;
  onAction: () => void;
}

export interface AppToastState {
  /** 递增 id：Toast 组件 watch 该值重置 2.6s 自动消失计时。 */
  id: number;
  message: string;
  action?: AppToastAction;
}

let seq = 0;

export const appToastState = reactive<{ current: AppToastState | null }>({
  current: null,
});

export function showAppToast(message: string, action?: AppToastAction): void {
  appToastState.current = { id: ++seq, message, action };
}

export function dismissAppToast(): void {
  appToastState.current = null;
}
