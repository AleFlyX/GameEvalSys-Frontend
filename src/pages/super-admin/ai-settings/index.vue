<template>
  <div class="ai-settings-page" data-testid="ai-settings-page">
    <div class="ai-settings-shell">
      <!-- 页头 -->
      <section class="ai-hero" data-testid="ai-settings-hero">
        <div class="ai-hero-main">
          <div class="ai-hero-icon" aria-hidden="true">
            <el-icon :size="28"><Setting /></el-icon>
          </div>
          <div class="ai-hero-copy">
            <p class="ai-eyebrow">Super Admin · AI 配置</p>
            <h1 class="ai-title">AI 配置</h1>
            <p class="ai-subtitle">
              超级管理员在此统一配置 AI 模型接入、每日 Token 预算、限流参数、功能开关与后台任务；保存后立即生效，
              后台任务线程数（Worker 数量）需重启后端后完全生效。
            </p>
            <div v-if="saved" class="ai-hero-chips">
              <el-tag
                effect="light"
                size="small"
                :type="saved.enabled ? 'success' : 'info'"
                data-testid="ai-settings-enabled-tag"
              >
                总开关：{{ saved.enabled ? "已开启" : "已关闭" }}
              </el-tag>
              <el-tag
                effect="light"
                size="small"
                type="info"
                data-testid="ai-settings-source-tag"
              >
                {{ sourceLabel }}
              </el-tag>
              <span class="ai-chip">{{ revisionText }}</span>
              <span class="ai-chip">最近更新：{{ updatedAtText }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 首次加载 -->
      <div
        v-if="loading && !saved"
        class="ai-state-card ai-skeleton-card"
        data-testid="ai-settings-loading"
        aria-busy="true"
      >
        <el-skeleton :rows="6" animated />
        <p class="skeleton-hint">正在加载 AI 配置…</p>
      </div>

      <!-- 加载失败 / 无权限 -->
      <section
        v-else-if="!saved"
        class="ai-state-card"
        :class="{ 'ai-state-card--forbidden': forbidden }"
        :data-testid="forbidden ? 'ai-settings-forbidden' : 'ai-settings-load-error'"
        role="alert"
      >
        <div class="ai-state-icon">
          <el-icon :size="34">
            <Lock v-if="forbidden" />
            <WarningFilled v-else />
          </el-icon>
        </div>
        <h2 class="ai-state-title" data-testid="ai-settings-state-title">
          {{ forbidden ? "仅超级管理员可访问" : "加载 AI 配置失败" }}
        </h2>
        <p class="ai-state-desc" data-testid="ai-settings-state-desc">
          <template v-if="forbidden">
            当前账号无权查看或修改 AI 配置{{ forbiddenDetail }}，如需访问请联系超级管理员。
          </template>
          <template v-else>{{ loadError || "加载 AI 配置失败，请稍后重试。" }}</template>
        </p>
        <div class="ai-state-actions">
          <el-button
            type="primary"
            :icon="Refresh"
            :loading="loading"
            data-testid="ai-settings-retry"
            @click="handleReload"
          >
            重新加载
          </el-button>
        </div>
        <p v-if="!forbidden" class="ai-state-note">
          请检查网络或后端服务状态；如果问题持续出现，请联系管理员。
        </p>
      </section>

      <!-- 配置主体 -->
      <div
        v-else
        v-loading="loading"
        element-loading-text="正在刷新配置..."
        class="ai-loaded-body"
      >
        <!-- 状态概览 -->
        <section class="status-grid" aria-label="AI 配置状态概览">
          <article class="status-card" data-testid="ai-settings-source-card">
            <header class="status-card-head">
              <span class="status-kicker">配置来源与修订</span>
              <el-tag
                effect="light"
                size="small"
                type="info"
                data-testid="ai-settings-source"
              >
                {{ sourceLabel }}
              </el-tag>
            </header>
            <dl class="status-rows">
              <div class="status-row">
                <dt>配置修订</dt>
                <dd data-testid="ai-settings-revision">{{ revisionText }}</dd>
              </div>
              <div class="status-row">
                <dt>最近更新</dt>
                <dd data-testid="ai-settings-updated-at">{{ updatedAtText }}</dd>
              </div>
              <div class="status-row">
                <dt>更新人</dt>
                <dd data-testid="ai-settings-updated-by">{{ updatedByText }}</dd>
              </div>
              <div class="status-row">
                <dt>AI 总开关</dt>
                <dd data-testid="ai-settings-enabled-state">
                  {{ saved.enabled ? "已开启" : "已关闭" }}
                </dd>
              </div>
            </dl>
            <p class="status-desc">{{ sourceDescription }}</p>
          </article>

          <article class="status-card" data-testid="ai-settings-api-key-card">
            <header class="status-card-head">
              <span class="status-kicker">API Key 状态</span>
              <el-tag
                effect="light"
                size="small"
                :type="apiKeyStatus.configured ? 'success' : 'danger'"
                data-testid="ai-settings-api-key-configured"
              >
                {{ apiKeyStatus.configured ? "已配置" : "未配置" }}
              </el-tag>
            </header>
            <div class="status-tag-line">
              <el-tag
                effect="light"
                :type="apiKeyStatus.type"
                class="status-tag"
                data-testid="ai-settings-api-key-status"
              >
                {{ apiKeyStatus.label }}
              </el-tag>
            </div>
            <p class="status-desc">{{ apiKeyStatus.description }}</p>
            <p class="status-note">
              出于安全考虑，已保存的 API Key 不会通过接口回显，也不会显示在本页；留空保存表示保持当前 Key 不变。
            </p>
          </article>

          <article class="status-card" data-testid="ai-settings-readiness-card">
            <header class="status-card-head">
              <span class="status-kicker">运行就绪（最近保存）</span>
              <el-tag
                effect="light"
                size="small"
                :type="readiness.allReady ? 'success' : 'info'"
                data-testid="ai-settings-ready-summary"
              >
                {{ readiness.readyCount }} / {{ readiness.total }} 项已就绪
              </el-tag>
            </header>
            <ul class="ready-list">
              <li
                v-for="feature in readiness.features"
                :key="feature.key"
                class="ready-row"
              >
                <span class="ready-label">{{ feature.label }}</span>
                <el-tag
                  :type="feature.ready ? 'success' : 'info'"
                  effect="light"
                  size="small"
                  :data-testid="`ai-settings-runtime-${feature.key}`"
                >
                  {{ feature.ready ? "已就绪" : "未就绪" }}
                </el-tag>
              </li>
            </ul>
            <p class="status-note">
              就绪状态由后端按最近一次保存的配置计算；修改并保存后会自动刷新。
            </p>
          </article>
        </section>

        <!-- 就绪提示 -->
        <div class="readiness-alerts">
          <el-alert
            v-if="!saved.enabled"
            type="info"
            :closable="false"
            show-icon
            title="AI 总开关当前为关闭状态"
            description="所有 AI 能力均已停用；开启总开关、配置有效 API Key 并保存后，已开启且满足条件的功能才会运行。"
            data-testid="ai-settings-master-off-alert"
          />
          <div
            v-else-if="enabledNotReady.length > 0"
            class="notice-panel notice-panel--warning"
            role="status"
            data-testid="ai-settings-not-ready-alert"
          >
            <el-icon class="notice-icon" :size="18"><WarningFilled /></el-icon>
            <div class="notice-body">
              <p class="notice-title">部分已开启的 AI 功能当前尚未就绪</p>
              <ul class="notice-list">
                <li
                  v-for="feature in enabledNotReady"
                  :key="feature.key"
                  :data-testid="`ai-settings-not-ready-${feature.key}`"
                >
                  <strong>{{ feature.label }}</strong>：{{ feature.reasons.join("；") }}
                </li>
              </ul>
              <p class="notice-foot">
                就绪状态基于最近一次保存后的配置；修改并保存后会自动刷新。未开启的功能不会运行。
              </p>
            </div>
          </div>
          <el-alert
            v-else-if="enabledFeatures.length === 0"
            type="info"
            :closable="false"
            show-icon
            title="当前未开启任何 AI 功能"
            description="AI 总开关已开启，但四项功能开关均为关闭状态；AI 能力不会被调用。"
            data-testid="ai-settings-no-feature-alert"
          />
          <el-alert
            v-else
            type="success"
            :closable="false"
            show-icon
            title="已开启的 AI 功能均已就绪"
            description="运行就绪状态基于最近一次保存后的配置；修改并保存后会自动刷新。"
            data-testid="ai-settings-all-ready-alert"
          />
        </div>

        <el-form
          :model="form"
          label-position="top"
          class="ai-form"
          @submit.prevent
        >
          <!-- 保存/校验反馈 -->
          <div ref="formAlertRef" class="form-feedback" aria-live="polite">
            <el-alert
              v-if="actionError"
              type="error"
              :closable="false"
              show-icon
              :title="actionError"
              data-testid="ai-settings-error"
            />
            <el-alert
              v-else-if="validationMessages.length > 0"
              type="error"
              :closable="false"
              show-icon
              title="请修正以下配置后再保存"
              data-testid="ai-settings-validation"
            >
              <span class="feedback-list">
                <span
                  v-for="(item, index) in validationMessages"
                  :key="index"
                  class="feedback-item"
                >
                  {{ item }}
                </span>
              </span>
            </el-alert>
          </div>

          <!-- 01 总开关与功能 -->
          <el-card class="form-section" shadow="never" data-testid="ai-settings-section-switches">
            <template #header>
              <div class="section-head">
                <span class="section-index">01</span>
                <div class="section-heading">
                  <h2 class="section-title">总开关与功能</h2>
                  <p class="section-desc">
                    关闭 AI 总开关后全部 AI 能力立即停用；开启后，已开启的功能还必须具备有效 API Key、大于 0 的每日
                    Token 预算，并满足模型接入与后台任务条件才会实际运行。
                  </p>
                </div>
              </div>
            </template>

            <div class="switch-list">
              <div class="switch-row switch-row--master">
                <div class="switch-copy">
                  <div class="switch-title">
                    <span>AI 总开关</span>
                    <el-tag size="small" effect="plain" type="info">影响全部 AI 功能</el-tag>
                  </div>
                  <p class="field-hint">
                    关闭后打分标准 AI 草稿与调整、评审 AI 复核、AI 统计报告、作业 AI 参考评分全部停用；已保存的预算与参数会保留。
                  </p>
                </div>
                <el-switch
                  v-model="form.enabled"
                  inline-prompt
                  active-text="开启"
                  inactive-text="关闭"
                  aria-label="AI 总开关"
                  data-testid="ai-settings-enabled"
                />
              </div>

              <el-divider class="switch-divider" />

              <div
                v-for="item in featureSwitchItems"
                :key="item.field"
                class="switch-row"
              >
                <div class="switch-copy">
                  <div class="switch-title">
                    <span>{{ item.label }}</span>
                  </div>
                  <p class="field-hint">{{ item.hint }}</p>
                </div>
                <el-switch
                  v-model="form[item.field]"
                  inline-prompt
                  active-text="开启"
                  inactive-text="关闭"
                  :aria-label="item.label"
                  :data-testid="item.testId"
                />
              </div>
            </div>
          </el-card>

          <!-- 02 模型接入 -->
          <el-card class="form-section" shadow="never" data-testid="ai-settings-section-model">
            <template #header>
              <div class="section-head">
                <span class="section-index">02</span>
                <div class="section-heading">
                  <h2 class="section-title">模型接入</h2>
                  <p class="section-desc">
                    保存时，当前填写的接口地址与模型会写入后端允许列表；仅允许调用白名单内的地址与模型，且内置默认值仍保留在白名单中。
                    地址仅支持 http/https，不能包含凭据、查询参数或片段。
                  </p>
                </div>
              </div>
            </template>

            <div class="field-grid">
              <el-form-item
                class="field-span-2"
                label="接口地址（完整 Chat Completions URL）"
                prop="endpoint"
                :error="fieldErrors.endpoint"
                required
              >
                <el-input
                  v-model="form.endpoint"
                  placeholder="https://api.deepseek.com/chat/completions"
                  clearable
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="接口地址"
                  data-testid="ai-settings-endpoint"
                />
                <p class="field-hint">
                  填写完整的 OpenAI 兼容 Chat Completions 地址，例如
                  <code>https://api.deepseek.com/chat/completions</code>；仅支持 http/https，不能包含用户名密码、查询参数（?）或片段（#），
                  也不能包含空白字符。
                </p>
                <p class="field-hint field-hint--muted">
                  自定义地址在保存时被加入允许列表，仅作为本次保存的允许地址生效；内置默认地址保持可用。
                </p>
              </el-form-item>

              <el-form-item
                label="模型名称"
                prop="model"
                :error="fieldErrors.model"
                required
              >
                <el-input
                  v-model="form.model"
                  placeholder="例如 deepseek-flash 或 deepseek-v4-pro"
                  clearable
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="模型名称"
                  data-testid="ai-settings-model"
                />
                <p class="field-hint">
                  填写该接口可用的模型名，例如 <code>deepseek-flash</code>、<code>deepseek-v4-pro</code>，或你确认可用的自定义模型；
                  不能包含空白字符，保存后作为唯一允许调用的模型。
                </p>
              </el-form-item>

              <el-form-item
                label="API Key（不会回显）"
                prop="apiKey"
                :error="fieldErrors.apiKey"
              >
                <el-input
                  v-model="form.apiKey"
                  type="password"
                  show-password
                  autocomplete="new-password"
                  :placeholder="apiKeyPlaceholder"
                  clearable
                  spellcheck="false"
                  aria-label="API Key"
                  data-testid="ai-settings-api-key"
                />
                <p class="field-hint">
                  当前 Key：{{ apiKeyStatus.configured ? "已配置" : "未配置" }}（{{ apiKeyStatus.label }}）。
                  已保存的 Key 不会回显；留空保存表示保持当前 Key 不变。填写新 Key 并保存将加密覆盖旧 Key，保存后输入框会清空且无法再次查看。
                </p>
                <p class="field-hint field-hint--muted">
                  长度 8–512 位，仅允许可打印 ASCII 字符，不能包含空格或控制字符；首尾空白会被忽略。请勿在截图、日志或聊天中泄露 Key。
                </p>
              </el-form-item>
            </div>
          </el-card>

          <!-- 03 预算与限流 -->
          <el-card class="form-section" shadow="never" data-testid="ai-settings-section-budget">
            <template #header>
              <div class="section-head">
                <span class="section-index">03</span>
                <div class="section-heading">
                  <h2 class="section-title">预算与限流</h2>
                  <p class="section-desc">
                    每日 Token 预算按功能分别计算（0–2,000,000,000）；总开关与对应功能均开启时预算必须大于 0。
                    请求频率共用同一上限。输出上限设置过低时，生成结果可能被截断。
                  </p>
                </div>
              </div>
            </template>

            <div class="field-grid">
              <el-form-item
                v-for="item in budgetFields"
                :key="item.field"
                :label="item.label"
                :prop="item.field"
                :error="fieldErrors[item.field]"
              >
                <el-input-number
                  v-model="form[item.field]"
                  class="number-input"
                  :id="item.testId"
                  controls-position="right"
                  :min="AI_SETTINGS_LIMITS.tokenBudget.min"
                  :max="AI_SETTINGS_LIMITS.tokenBudget.max"
                  :step="1000"
                  :precision="0"
                  :aria-label="item.label"
                  :data-testid="item.testId"
                />
                <p class="field-hint">{{ item.hint }}</p>
              </el-form-item>

              <el-form-item
                label="每分钟请求上限"
                prop="requestsPerMinute"
                :error="fieldErrors.requestsPerMinute"
              >
                <el-input-number
                  v-model="form.requestsPerMinute"
                  class="number-input"
                  id="ai-settings-requests-per-minute"
                  controls-position="right"
                  :min="AI_SETTINGS_LIMITS.requestsPerMinute.min"
                  :max="AI_SETTINGS_LIMITS.requestsPerMinute.max"
                  :step="1"
                  :precision="0"
                  aria-label="每分钟请求上限"
                  data-testid="ai-settings-requests-per-minute"
                />
                <p class="field-hint">所有 AI 请求共享的每分钟上限（1–1,000）；超出后请求会被限流。</p>
              </el-form-item>

            </div>

            <div class="limits-toolbar">
              <div>
                <h3 class="worker-title">{{ legacy ? "通用请求限制" : "分业务请求限制" }}</h3>
                <p class="field-hint" v-if="legacy">当前后端版本仅支持共享输出上限和超时。</p>
                <p class="field-hint" v-else>
                  推荐值会填入输入和输出上限、超时及两项任务租约。预算和开关保持不变，保存后生效。
                </p>
              </div>
              <el-button v-if="!legacy" type="primary" plain :disabled="loading || saving"
                data-testid="ai-settings-use-recommended" @click="applyRecommendedLimits">
                填入推荐值
              </el-button>
            </div>
            <p v-if="previewingLimits" class="limits-preview" role="status">
              推荐值已填入，尚未保存。请核对下方各项设置和后台任务租约，确认后点击「保存配置」。
            </p>
            <div v-for="item in limitRows" :key="item.key" class="limit-row">
              <strong class="limit-label">{{ item.label }}</strong>
              <div class="field-grid">
                <el-form-item v-for="field in item.fields" :key="field.name"
                  :label="field.label" :prop="field.name" :error="fieldErrors[field.name]">
                  <el-input-number
                    v-model="form[field.name]"
                    class="number-input"
                    :id="field.testId"
                    controls-position="right"
                    :min="field.range.min"
                    :max="field.range.max"
                    :step="1"
                    :precision="0"
                    :aria-label="item.label + field.label"
                    :data-testid="field.testId"
                  />
                  <p class="field-hint">
                    {{ field.range.min.toLocaleString() }}–{{ field.range.max.toLocaleString() }}
                    <template v-if="!legacy && form[field.name] !== saved[field.name]">
                      · 已保存 {{ saved[field.name] }}
                    </template>
                  </p>
                </el-form-item>
              </div>
            </div>
          </el-card>

          <!-- 04 后台任务与租约 -->
          <el-card class="form-section" shadow="never" data-testid="ai-settings-section-workers">
            <template #header>
              <div class="section-head">
                <span class="section-index">04</span>
                <div class="section-heading">
                  <h2 class="section-title">后台任务与租约</h2>
                  <p class="section-desc">
                    后台任务线程数（Worker 数量）变更后需重启后端才能完全生效；任务开关、租约时长与队列上限保存后立即生效。
                    租约至少要比对应业务的超时长 5 秒，最多 600 秒。
                  </p>
                </div>
              </div>
            </template>

            <template v-for="(group, index) in workerGroups" :key="group.key">
              <el-divider v-if="index > 0" class="worker-divider" />
              <div class="worker-block">
                <div class="worker-block-head">
                  <h3 class="worker-title">{{ group.title }}</h3>
                  <p class="field-hint">{{ group.description }}</p>
                </div>

                <div class="switch-row worker-switch-row">
                  <div class="switch-copy">
                    <div class="switch-title"><span>{{ group.enabledLabel }}</span></div>
                    <p class="field-hint">{{ group.enabledHint }}</p>
                  </div>
                  <el-switch
                    v-model="form[group.enabledField]"
                    inline-prompt
                    active-text="开启"
                    inactive-text="关闭"
                    :aria-label="group.enabledLabel"
                    :data-testid="group.enabledTestId"
                  />
                </div>

                <div class="field-grid worker-grid">
                  <el-form-item
                    :label="group.workersLabel"
                    :prop="group.workersField"
                    :error="fieldErrors[group.workersField]"
                  >
                    <el-input-number
                      v-model="form[group.workersField]"
                      class="number-input"
                      :id="group.workersTestId"
                      controls-position="right"
                      :min="AI_SETTINGS_LIMITS.workers.min"
                      :max="AI_SETTINGS_LIMITS.workers.max"
                      :step="1"
                      :precision="0"
                      :aria-label="group.workersLabel"
                      :data-testid="group.workersTestId"
                    />
                    <p class="field-hint">
                      {{ group.workersHint }}
                    </p>
                  </el-form-item>

                  <el-form-item
                    :label="group.leaseLabel"
                    :prop="group.leaseField"
                    :error="fieldErrors[group.leaseField]"
                  >
                    <el-input-number
                      v-model="form[group.leaseField]"
                      class="number-input"
                      :id="group.leaseTestId"
                      controls-position="right"
                      :min="AI_SETTINGS_LIMITS.leaseSeconds.min"
                      :max="AI_SETTINGS_LIMITS.leaseSeconds.max"
                      :step="1"
                      :precision="0"
                      :aria-label="group.leaseLabel"
                      :data-testid="group.leaseTestId"
                    />
                    <p class="field-hint">
                      {{ group.leaseHint }}（当前至少 {{ leaseMinSeconds(group.key) }} 秒）。
                    </p>
                  </el-form-item>

                  <el-form-item
                    :label="group.queueLabel"
                    :prop="group.queueField"
                    :error="fieldErrors[group.queueField]"
                  >
                    <el-input-number
                      v-model="form[group.queueField]"
                      class="number-input"
                      :id="group.queueTestId"
                      controls-position="right"
                      :min="AI_SETTINGS_LIMITS.queueLimit.min"
                      :max="AI_SETTINGS_LIMITS.queueLimit.max"
                      :step="1"
                      :precision="0"
                      :aria-label="group.queueLabel"
                      :data-testid="group.queueTestId"
                    />
                    <p class="field-hint">{{ group.queueHint }}</p>
                  </el-form-item>
                </div>
              </div>
            </template>
          </el-card>

          <!-- 05 只读信息 -->
          <el-card class="form-section" shadow="never" data-testid="ai-settings-section-readonly">
            <template #header>
              <div class="section-head">
                <span class="section-index">05</span>
                <div class="section-heading">
                  <h2 class="section-title">只读信息与安全说明</h2>
                  <p class="section-desc">
                    以下信息由系统或部署环境管理，本页不可修改；页面与接口均不会展示 API Key 明文。
                  </p>
                </div>
              </div>
            </template>

            <dl class="readonly-grid">
              <div class="readonly-item">
                <dt class="readonly-label">AI 接入提供方（审计标签）</dt>
                <dd class="readonly-value">
                  <el-tag
                    size="small"
                    effect="plain"
                    data-testid="ai-settings-provider"
                  >
                    {{ saved.provider }}
                  </el-tag>
                  <span class="readonly-note">固定只读，不随接口地址变化</span>
                </dd>
              </div>
              <div class="readonly-item">
                <dt class="readonly-label">API Key 存储来源</dt>
                <dd class="readonly-value">
                  <el-tag
                    size="small"
                    effect="light"
                    :type="apiKeyStatus.type"
                    data-testid="ai-settings-readonly-key-source"
                  >
                    {{ apiKeyStatus.label }}
                  </el-tag>
                </dd>
              </div>
              <div class="readonly-item">
                <dt class="readonly-label">作业提交上传目录</dt>
                <dd class="readonly-value">
                  <code data-testid="ai-settings-upload-dir">{{
                    saved.submissionUploadDir || "未配置"
                  }}</code>
                  <span class="readonly-note">部署环境决定，只读</span>
                </dd>
              </div>
              <div class="readonly-item">
                <dt class="readonly-label">运行就绪（最近保存）</dt>
                <dd class="readonly-value">
                  <span data-testid="ai-settings-readonly-ready">
                    {{ saved.enabled ? "总开关已开启" : "总开关已关闭" }} ·
                    {{ readiness.readyCount }} / {{ readiness.total }} 项已就绪
                  </span>
                </dd>
              </div>
            </dl>

            <div class="notice-panel notice-panel--info" role="note">
              <el-icon class="notice-icon" :size="18"><InfoFilled /></el-icon>
              <div class="notice-body">
                <p class="notice-title">安全与运维说明</p>
                <ul class="notice-list">
                  <li>
                    接口地址与模型：保存时后端会将当前填写的接口地址与模型加入允许列表；内置默认地址与模型仍保留在白名单中，仅允许调用白名单内的地址与模型。
                  </li>
                  <li>
                    API Key：仅在保存时写入并由后端加密存储，不会通过任何查询接口回显；页面、日志与错误提示均不展示明文，留空保存不会修改已有 Key。
                  </li>
                  <li>
                    只读项：接入提供方只作为固定审计标签；作业提交上传目录与报告异常阈值仍由部署环境 / 环境变量管理，本页不提供修改。
                  </li>
                  <li>
                    生效范围：总开关、功能开关、预算、限流、租约与队列参数保存后立即生效；后台任务线程数（报告 / 作业评分 Worker 数量）需重启后端后完全生效。
                  </li>
                </ul>
              </div>
            </div>
          </el-card>
        </el-form>

        <!-- 底部操作栏（粘性） -->
        <div class="ai-action-bar" data-testid="ai-settings-action-bar">
          <div class="action-hint">
            <span class="action-dot" :class="{ 'is-saving': saving }" aria-hidden="true"></span>
            <span>
              {{
                saving
                  ? "正在保存配置，请稍候…"
                  : "保存后立即生效；后台任务线程数（Worker 数量）需重启后端后完全生效。"
              }}
            </span>
          </div>
          <div class="action-buttons">
            <el-button
              :icon="Refresh"
              :loading="loading"
              :disabled="saving"
              data-testid="ai-settings-reload"
              @click="handleReload"
            >
              重新加载
            </el-button>
            <el-button
              type="primary"
              :icon="Check"
              :loading="saving"
              :disabled="loading || saving"
              data-testid="ai-settings-save"
              @click="handleSave"
            >
              保存配置
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from "vue";
import {
  Check,
  InfoFilled,
  Lock,
  Refresh,
  Setting,
  WarningFilled,
} from "@element-plus/icons-vue";
import { AI_FEATURES, AI_SETTINGS_LIMITS } from "@/domain/aiSettings";
import { useAiSettings } from "./composables/useAiSettings";

defineOptions({
  name: "SuperAdminAiSettingsPage",
});

const {
  loading,
  saving,
  forbidden,
  loadError,
  saved,
  form,
  fieldErrors,
  validationMessages,
  actionError,
  sourceLabel,
  apiKeyStatus,
  readiness,
  apiKeyPlaceholder,
  legacy,
  previewingLimits,
  applyRecommendedLimits,
  leaseMinSeconds,
  loadSettings,
  saveSettings,
} = useAiSettings();

const formAlertRef = ref(null);

const featureSwitchItems = [
  {
    field: "rubricEnabled",
    label: "打分标准 AI 草稿与调整",
    testId: "ai-settings-rubric-enabled",
    hint: "用于打分标准编辑页的 AI 草稿生成与调整；需开启总开关并配置大于 0 的「标准草稿/调整」每日 Token 预算。",
  },
  {
    field: "reviewEnabled",
    label: "评审 AI 复核",
    testId: "ai-settings-review-enabled",
    hint: "用于评审提交后的 AI 复核；需开启总开关并配置大于 0 的「评审复核」每日 Token 预算。",
  },
  {
    field: "reportEnabled",
    label: "AI 统计报告",
    testId: "ai-settings-report-enabled",
    hint: "用于项目统计页按需生成 AI 统计报告；需开启总开关、配置大于 0 的报告预算，并保持报告后台任务开启且租约有效。",
  },
  {
    field: "submissionEnabled",
    label: "作业 AI 参考评分",
    testId: "ai-settings-submission-enabled",
    hint: "用于学生作业提交后的 AI 参考评分；需开启总开关、配置大于 0 的作业评分预算，并保持作业评分后台任务开启且租约有效。",
  },
];

const budgetFields = [
  {
    field: "dailyTokens",
    label: "标准草稿/调整每日 Token 预算",
    testId: "ai-settings-daily-tokens",
    hint: "用于打分标准 AI 草稿生成与调整；已开启「打分标准 AI 草稿与调整」时需大于 0。",
  },
  {
    field: "reviewDailyTokens",
    label: "评审复核每日 Token 预算",
    testId: "ai-settings-review-daily-tokens",
    hint: "用于评审 AI 复核；已开启「评审 AI 复核」时需大于 0。",
  },
  {
    field: "reportDailyTokens",
    label: "统计报告每日 Token 预算",
    testId: "ai-settings-report-daily-tokens",
    hint: "用于 AI 统计报告；已开启「AI 统计报告」时需大于 0。",
  },
  {
    field: "submissionDailyTokens",
    label: "作业评分每日 Token 预算",
    testId: "ai-settings-submission-daily-tokens",
    hint: "用于作业 AI 参考评分；已开启「作业 AI 参考评分」时需大于 0。",
  },
];

function limitField(name, label, range = AI_SETTINGS_LIMITS[name]) {
  const testId = "ai-settings-" + name.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase());
  return { name, label, range, testId };
}

const limitRows = computed(() => {
  const rows = (legacy.value ? AI_FEATURES.slice(0, 1) : AI_FEATURES).map((feature) => ({
    key: feature.key,
    label: legacy.value ? "全部业务" : feature.shortLabel,
    fields: [
      limitField(feature.outputField, "单次最大输出 Token", AI_SETTINGS_LIMITS.maxOutputTokens),
      limitField(feature.timeoutField, "请求超时（秒）",
        legacy.value ? AI_SETTINGS_LIMITS.legacyTimeoutSeconds : AI_SETTINGS_LIMITS[feature.timeoutField]),
    ],
  }));
  if (!legacy.value) {
    rows.push({
      key: "input",
      label: "输入材料",
      fields: [
        limitField("rubricBriefMaxChars", "课程简述字数上限"),
        limitField("submissionMaterialMaxChars", "作业材料字符上限"),
      ],
    });
  }
  return rows;
});

const workerGroups = [
  {
    key: "report",
    title: "报告后台任务",
    description:
      "负责生成 AI 统计报告等后台任务；关闭后报告功能即使功能开关开启也可能无法生成。",
    enabledField: "reportWorkerEnabled",
    enabledLabel: "启用报告后台任务",
    enabledHint: "保存后立即生效；关闭后报告任务不会运行，已入队任务不会被处理。",
    enabledTestId: "ai-settings-report-worker-enabled",
    workersField: "reportWorkers",
    workersLabel: "报告任务 Worker 数量",
    workersHint: "1–16；修改后需重启后端才能完全生效。",
    workersTestId: "ai-settings-report-workers",
    leaseField: "reportLeaseSeconds",
    leaseLabel: "报告任务租约时长（秒）",
    leaseHint: "6–600 秒，需不小于请求超时时间 + 5 秒；保存后生效",
    leaseTestId: "ai-settings-report-lease-seconds",
    queueField: "reportQueueLimit",
    queueLabel: "报告任务队列上限",
    queueHint: "1–10,000；队列满后新的报告任务会被拒绝或排队失败。",
    queueTestId: "ai-settings-report-queue-limit",
  },
  {
    key: "submission",
    title: "作业评分后台任务",
    description:
      "负责生成作业 AI 参考评分等后台任务；关闭后作业评分功能即使功能开关开启也可能无法生成参考评分。",
    enabledField: "submissionWorkerEnabled",
    enabledLabel: "启动作业评分后台任务",
    enabledHint: "保存后立即生效；关闭后作业评分任务不会运行，已入队任务不会被处理。",
    enabledTestId: "ai-settings-submission-worker-enabled",
    workersField: "submissionWorkers",
    workersLabel: "作业评分任务 Worker 数量",
    workersHint: "1–16；修改后需重启后端才能完全生效。",
    workersTestId: "ai-settings-submission-workers",
    leaseField: "submissionLeaseSeconds",
    leaseLabel: "作业评分任务租约时长（秒）",
    leaseHint: "6–600 秒，需不小于请求超时时间 + 5 秒；保存后生效",
    leaseTestId: "ai-settings-submission-lease-seconds",
    queueField: "submissionQueueLimit",
    queueLabel: "作业评分任务队列上限",
    queueHint: "1–10,000；队列满后新的作业评分任务会被拒绝或排队失败。",
    queueTestId: "ai-settings-submission-queue-limit",
  },
];

const revisionText = computed(() => {
  const value = saved.value;
  if (!value || value.revision <= 0) return "尚未通过界面保存";
  return `修订 #${value.revision}`;
});

const updatedAtText = computed(() => saved.value?.updatedAt || "—");

const updatedByText = computed(() => {
  const value = saved.value;
  if (!value) return "—";
  if (value.updatedByName) return value.updatedByName;
  return value.updatedBy !== null ? `用户 #${value.updatedBy}` : "—";
});

const sourceDescription = computed(() => {
  if (!saved.value) return "";
  return saved.value.source === "environment"
    ? "当前配置来自启动环境变量，尚未被界面保存覆盖；保存后会写入数据库并立即生效。"
    : "当前配置来自数据库中的界面保存结果；保存后会立即覆盖并生效。";
});

const forbiddenDetail = computed(() => {
  if (!forbidden.value) return "";
  const text = loadError.value;
  return text && text !== "仅超级管理员可访问" ? `（${text}）` : "";
});

const enabledFeatures = computed(() =>
  readiness.value ? readiness.value.features.filter((feature) => feature.enabled) : [],
);
const enabledNotReady = computed(() =>
  enabledFeatures.value.filter((feature) => !feature.ready),
);

function handleReload() {
  if (saving.value) return;
  void loadSettings();
}

async function handleSave() {
  if (saving.value || loading.value) return;
  const ok = await saveSettings();
  if (ok && !actionError.value) return;
  if (!ok || actionError.value || validationMessages.value.length > 0) {
    await nextTick();
    const target = formAlertRef.value;
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

onMounted(() => {
  void loadSettings();
});
</script>

<style scoped>
.ai-settings-page {
  min-height: 100vh;
  padding: 32px 0 28px;
  box-sizing: border-box;
  color: var(--text);
  background:
    radial-gradient(circle at top left, rgba(255, 255, 255, 0.72), transparent 28%),
    radial-gradient(circle at 82% 12%, rgba(37, 99, 235, 0.08), transparent 22%),
    linear-gradient(180deg, #eef3fb 0%, #f7f9fd 100%);
}

html[data-theme="dark"] .ai-settings-page {
  background:
    radial-gradient(circle at top left, rgba(255, 255, 255, 0.05), transparent 30%),
    radial-gradient(circle at 82% 12%, rgba(37, 99, 235, 0.18), transparent 24%),
    linear-gradient(180deg, #1b1b1e 0%, #1d1d1f 100%);
}

.ai-settings-shell {
  width: min(1280px, 92%);
  margin: 0 auto;
  min-width: 0;
}

/* ---------- 页头 ---------- */

.ai-hero {
  position: relative;
  overflow: hidden;
  margin-bottom: 18px;
  padding: 28px 30px;
  border-radius: 24px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  box-shadow: var(--card-shadow);
  backdrop-filter: var(--card-backdrop);
}

.ai-hero::after {
  content: "";
  position: absolute;
  right: -70px;
  top: -90px;
  width: 260px;
  height: 260px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(37, 99, 235, 0.16), transparent 68%);
  pointer-events: none;
}

.ai-hero-main {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  gap: 18px;
  min-width: 0;
}

.ai-hero-icon {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  color: #fff;
  background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
  box-shadow: 0 12px 26px rgba(37, 99, 235, 0.28);
}

.ai-hero-copy {
  min-width: 0;
  flex: 1;
}

.ai-eyebrow {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--link-primary);
}

.ai-title {
  margin: 6px 0 0;
  font-size: clamp(28px, 3.4vw, 40px);
  line-height: 1.14;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--text);
}

.ai-subtitle {
  margin: 12px 0 0;
  max-width: 900px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--text-secondary);
}

.ai-hero-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.ai-chip {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: rgba(148, 163, 184, 0.1);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

/* ---------- 加载 / 错误状态 ---------- */

.ai-state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 300px;
  padding: 36px 28px;
  border-radius: 22px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  box-shadow: 0 8px 26px rgba(15, 23, 42, 0.05);
  backdrop-filter: var(--card-backdrop);
  text-align: center;
}

.ai-skeleton-card {
  align-items: stretch;
  justify-content: flex-start;
  text-align: left;
}

.skeleton-hint {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.ai-state-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 72px;
  border-radius: 22px;
  color: var(--warning);
  background: rgba(217, 119, 6, 0.12);
}

.ai-state-card--forbidden .ai-state-icon {
  color: var(--danger);
  background: rgba(239, 68, 68, 0.12);
}

.ai-state-title {
  margin: 6px 0 0;
  font-size: 22px;
  font-weight: 700;
  color: var(--text);
}

.ai-state-desc {
  margin: 0;
  max-width: 620px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.ai-state-actions {
  margin-top: 8px;
}

.ai-state-note {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}

/* ---------- 状态概览 ---------- */

.ai-loaded-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.status-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(270px, 1fr));
  gap: 16px;
  min-width: 0;
}

.status-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 18px 20px;
  border-radius: 18px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.05);
  backdrop-filter: var(--card-backdrop);
}

.status-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.status-kicker {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
}

.status-tag-line {
  min-width: 0;
}

.status-tag {
  height: auto;
  max-width: 100%;
  padding: 5px 10px;
  line-height: 1.55;
  white-space: normal;
  text-align: left;
}

.status-rows {
  display: grid;
  gap: 7px;
  margin: 0;
}

.status-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  font-size: 13px;
  line-height: 1.55;
}

.status-row dt {
  flex: 0 0 auto;
  color: var(--text-secondary);
}

.status-row dd {
  margin: 0;
  min-width: 0;
  font-weight: 600;
  color: var(--text);
  text-align: right;
  word-break: break-word;
}

.status-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.status-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-secondary);
  opacity: 0.88;
}

.ready-list {
  list-style: none;
  display: grid;
  gap: 8px;
  margin: 2px 0 0;
  padding: 0;
}

.ready-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: var(--text);
}

.ready-label {
  min-width: 0;
}

/* ---------- 就绪提示 ---------- */

.readiness-alerts {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.readiness-alerts :deep(.el-alert) {
  border-radius: 14px;
}

.notice-panel {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 13px 16px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  color: var(--text);
}

.notice-panel--warning {
  border-color: rgba(217, 119, 6, 0.42);
  background: rgba(217, 119, 6, 0.09);
}

.notice-panel--info {
  border-color: rgba(37, 99, 235, 0.28);
  background: rgba(37, 99, 235, 0.07);
}

.notice-icon {
  flex: 0 0 auto;
  margin-top: 2px;
}

.notice-panel--warning .notice-icon {
  color: #d97706;
}

.notice-panel--info .notice-icon {
  color: var(--link-primary);
}

.notice-body {
  min-width: 0;
  flex: 1;
}

.notice-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.6;
  color: var(--text);
}

.notice-list {
  list-style: disc;
  display: grid;
  gap: 5px;
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.notice-list strong {
  color: var(--text);
  font-weight: 600;
}

.notice-foot {
  margin: 7px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-secondary);
}

/* ---------- 表单反馈 ---------- */

.form-feedback {
  display: flex;
  flex-direction: column;
  gap: 10px;
  scroll-margin-top: 90px;
}

.form-feedback:empty {
  display: none;
}

.form-feedback :deep(.el-alert) {
  border-radius: 14px;
}

.feedback-list {
  display: block;
  margin-top: 2px;
}

.feedback-item {
  display: block;
  line-height: 1.7;
}

/* ---------- 表单卡片 ---------- */

.form-section {
  border-radius: 20px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  box-shadow: 0 8px 26px rgba(15, 23, 42, 0.05);
  backdrop-filter: var(--card-backdrop);
  color: var(--text);
}

.form-section :deep(.el-card__header) {
  padding: 20px 24px 14px;
  border-bottom: 1px solid var(--border);
}

.form-section :deep(.el-card__body) {
  padding: 20px 24px 22px;
}

.section-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}

.section-index {
  flex: 0 0 auto;
  margin-top: 2px;
  padding: 3px 8px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--link-primary);
  background: rgba(37, 99, 235, 0.1);
}

.section-heading {
  min-width: 0;
}

.section-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--text);
}

.section-desc {
  margin: 6px 0 0;
  max-width: 980px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-secondary);
}

/* ---------- 开关行 ---------- */

.switch-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.switch-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 22px;
  padding: 10px 2px;
}

.switch-row--master {
  padding-top: 2px;
  padding-bottom: 12px;
}

.switch-copy {
  flex: 1;
  min-width: 0;
}

.switch-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text);
}

.switch-copy .field-hint {
  margin-top: 4px;
}

.switch-row :deep(.el-switch) {
  flex: 0 0 auto;
  margin-top: 2px;
}

.switch-divider {
  margin: 4px 0 8px;
  border-top-color: var(--border);
}

.worker-divider {
  margin: 18px 0;
  border-top-color: var(--border);
}

/* ---------- 字段网格 ---------- */

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
  min-width: 0;
}

.field-span-2 {
  grid-column: 1 / -1;
}

.field-grid :deep(.el-form-item) {
  margin-bottom: 20px;
  min-width: 0;
}

.field-grid :deep(.el-form-item__label) {
  height: auto;
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text);
}

.field-grid :deep(.el-form-item__content) {
  display: block;
  min-width: 0;
}

.field-grid :deep(.el-form-item__error) {
  position: static;
  padding-top: 4px;
  font-size: 12px;
  line-height: 1.5;
}

.field-hint {
  display: block;
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-secondary);
  word-break: break-word;
}

.field-hint--muted {
  margin-top: 3px;
  opacity: 0.86;
}

.field-hint code,
.readonly-value code {
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.16);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--text);
  word-break: break-all;
}

.number-input {
  width: 100%;
}

.number-input :deep(.el-input__inner) {
  text-align: left;
}

.limits-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 4px 0 16px;
}

.limits-preview {
  color: var(--link-primary);
  margin: 8px 0 14px;
  font-size: 13px;
}

.limit-row {
  display: grid;
  grid-template-columns: minmax(100px, 18%) minmax(0, 1fr);
  gap: 12px;
  border-top: 1px solid var(--border);
  padding-top: 16px;
}

.limit-label {
  color: var(--text);
  font-size: 13px;
}

/* ---------- 后台任务 ---------- */

.worker-block {
  min-width: 0;
}

.worker-block-head {
  margin-bottom: 2px;
}

.worker-title {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}

.worker-block-head .field-hint {
  margin-top: 3px;
}

.worker-switch-row {
  margin: 4px 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: rgba(148, 163, 184, 0.07);
}

.worker-grid {
  padding: 0 2px;
}

/* ---------- 只读信息 ---------- */

.readonly-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 20px;
  margin: 0 0 16px;
}

.readonly-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: rgba(148, 163, 184, 0.07);
}

.readonly-label {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.readonly-value {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.6;
  color: var(--text);
  word-break: break-word;
}

.readonly-note {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-secondary);
}

/* ---------- 底部操作栏 ---------- */

.ai-action-bar {
  position: sticky;
  bottom: 14px;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 16px;
  border-radius: 16px;
  border: 1px solid var(--border);
  background: var(--card-bg);
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(14px);
}

.action-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.action-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.18);
}

.action-dot.is-saving {
  background: var(--warning);
  box-shadow: 0 0 0 3px rgba(251, 191, 36, 0.2);
  animation: ai-pulse 1.1s ease-in-out infinite;
}

@keyframes ai-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.55;
    transform: scale(0.85);
  }
}

.action-buttons {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
}

.action-buttons :deep(.el-button) {
  min-width: 104px;
  height: 38px;
  border-radius: 10px;
}

@media (prefers-reduced-motion: reduce) {
  .action-dot.is-saving {
    animation: none;
  }
}

/* ---------- 响应式 ---------- */

@media (max-width: 860px) {
  .limit-row,
  .field-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .readonly-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 768px) {
  .ai-settings-page {
    padding: 20px 0 24px;
  }

  .ai-settings-shell {
    width: calc(100% - 24px);
  }

  .ai-hero {
    padding: 20px 18px;
    border-radius: 20px;
  }

  .ai-hero-main {
    gap: 12px;
  }

  .ai-hero-icon {
    width: 44px;
    height: 44px;
    border-radius: 13px;
  }

  .ai-subtitle {
    font-size: 13px;
  }

  .form-section :deep(.el-card__header) {
    padding: 16px 16px 12px;
  }

  .form-section :deep(.el-card__body) {
    padding: 16px;
  }

  .form-section {
    border-radius: 16px;
  }

  .switch-row {
    gap: 14px;
  }

  .ai-action-bar {
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 12px;
    bottom: 10px;
  }

  .action-buttons {
    width: 100%;
  }

  .action-buttons :deep(.el-button) {
    flex: 1;
  }
}

@media (max-width: 480px) {
  .ai-hero-icon {
    display: none;
  }

  .status-card {
    padding: 15px 15px;
  }
}
</style>
