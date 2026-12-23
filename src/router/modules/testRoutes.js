import { isPageAgentAvailable } from '@/domain/pageAgent/config';

const testDialog = () => import('@/test/pages/testDialog.vue')
const testAgent = () => import('@/test/pages/agent.vue')
const loginTest = () => import("@/test/pages/LoginTest.vue")

// 实验性 Page Agent 默认关闭：关闭时不暴露测试入口
const pageAgentRoutes = isPageAgentAvailable()
  ? [{
    path: 'agent',
    name: 'testAgent',
    component: testAgent,
    meta: { title: "agent", roles: ["super_admin", "admin"], test: true },
  }]
  : []

export const test = [
  {
    path: 'test',
    name: 'testDialog',
    component: testDialog,
    meta: { title: "首页", roles: ["super_admin", "admin"], test: true },
  },
  ...pageAgentRoutes,
  {
    path: "login-test",
    name: "loginTest",
    component: loginTest,
    meta: { title: "登陆测试", roles: ["super_admin", "admin"], test: true }, // 可访问角色
  },
  {
    path: "upload-file",
    name: "uploadFile",
    component: () => import("@/test/pages/uploadFile.vue"),
    meta: { title: "文件上传测试", roles: ["super_admin", "admin"], test: true }
  },
  {
    path: "chunked-uploader",
    name: "chunkedUploader",
    component: () => import("@/test/pages/testChunkedUploader.vue"),
    meta: { title: "分片上传测试", roles: ["super_admin", "admin"], test: true }
  }
]
