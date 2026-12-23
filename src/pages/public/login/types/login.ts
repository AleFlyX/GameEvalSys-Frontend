/**
 * 登录相关的 TypeScript 类型定义
 */

/**
 * 登录表单数据
 */
export interface LoginForm {
  username: string;
  password: string;
}

/**
 * 账号历史记录
 */
export interface AccountHistory {
  username: string;
  lastLogin: number;
}

/**
 * 登录页面状态
 */
export interface LoginState {
  isLoading: boolean;
  rememberMe: boolean;
  theme: "light" | "dark" | "auto";
  showSlideBlock: boolean;
  showClearConfirm: boolean;
}

/**
 * 登录验证规则
 */
export interface LoginValidationRule {
  required?: boolean;
  min?: number;
  max?: number;
  message: string;
  trigger: "blur" | "change";
  validator?: (rule: any, value: any, callback: (error?: Error) => void) => void;
}

/**
 * 登录验证规则集合
 */
export interface LoginValidationRules {
  username: LoginValidationRule[];
  password: LoginValidationRule[];
}

/**
 * 滑块验证成功回调
 */
export type OnSlideBlockSuccess = (isPass: boolean) => void;

/**
 * 登录响应
 */
export interface LoginResponse {
  token: string;
  userInfo: {
    id: string;
    username: string;
    role: string;
    email?: string;
    avatar?: string;
  };
}

/**
 * 主题类型
 */
export type Theme = "light" | "dark" | "auto";

/**
 * 主题变量集合
 */
export interface ThemeVariables {
  bgPrimary: string;
  cardBg: string;
  text: string;
  textSecondary: string;
  border: string;
  inputBg: string;
  inputBorder: string;
}

/**
 * 登录表单引用
 */
export interface LoginFormRef {
  validate: () => Promise<boolean>;
  resetFields: () => void;
  formRef: HTMLFormElement;
}
